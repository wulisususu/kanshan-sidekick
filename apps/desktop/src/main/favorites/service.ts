/**
 * 三轨合一收藏服务（主进程）：知乎 OAuth（后端代读，token 只在服务端）> 个人 Access Secret 本机直连 > 看山本地收藏。
 *
 * - 远程源优先级：OAuth 已绑定用 OAuth；否则配置了个人密钥用直连；都没有就只用本地收藏（不再整页堵死）；
 * - OAuth 读取失败且是未绑定 / 授权过期时，若有个人密钥就退到直连；绝不改用开发者账号；
 * - 每次拉到收藏都并入快照（只留必要元数据，加密落盘），供主动陪伴检测真实的评论 / 赞同增长；
 * - 巡检最多 3 次请求：近期收藏 30 条 + 用户勾选的至多 2 个收藏夹首页，绝不遍历全部收藏夹。
 */
import { join } from 'node:path';
import type { ApiResult, ZhihuFavItem,ZhihuFavItemsData, ZhihuFavlist, ZhihuFavlistsData } from '../../shared/api/types';
import { mergeFavItems } from '../../shared/companion/favorites';
import { absorb, sanitizeSnapshot, type Snapshot } from '../../shared/companion/snapshot';
import { WATCHED_FAVLISTS_MAX, type FavError, type FavItemsResult, type FavlistsResult, type FavOverview, type FavSource, type PersonalKeyStatus, type UnifiedFavItem } from '../../shared/companion/types';
import type { ApiClient } from '../api/client';
import type { Cipher } from '../store/memory';
import { SealedJson } from '../store/sealed-json';
import { DirectError, type FavPage, type PersonalZhihuDirectClient } from './direct-client';
import type { LocalFavoritesStore } from './local-store';
import type { PersonalZhihuKeyStore } from './personal-key-store';

const OAUTH_CACHE_MS = 2 * 60_000;
/** 随手问里聊收藏时，快照为空才顺手拉一次近期收藏；最多等这么久，超时就按现有数据回答。 */
export const CHAT_FETCH_TIMEOUT_MS = 4000;

const within = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(fallback);
      },
    );
  });

const fromSnapshot = (s: Snapshot): UnifiedFavItem[] =>
  Object.values(s).map((e) => ({
    title: e.title,
    url: e.url,
    contentType: 'unknown',
    summary: e.summary,
    createdAt: null,
    favTime: e.favTime,
    likeCount: e.likeCount,
    commentCount: e.commentCount,
    favoriteCount: e.favoriteCount,
    author: null,
    favlists: e.favlists.map((title) => ({ favlistId: null, title })),
    source: e.source,
  }));
const FALLBACK_CODES = new Set(['ZHIHU_NOT_BOUND', 'ZHIHU_AUTH_EXPIRED', 'FEATURE_DISABLED']);

export interface FavoritesDeps {
  userData: string;
  cipher: Cipher;
  client: () => ApiClient;
  direct: PersonalZhihuDirectClient;
  keys: PersonalZhihuKeyStore;
  local: LocalFavoritesStore;
  now?: () => number;
}

const tag = (items: ZhihuFavItem[], source: FavSource): UnifiedFavItem[] => items.map((i) => ({ ...i, source }));
const apiError = (r: ApiResult<unknown>): FavError => (r.ok ? { code: 'OK', message: '' } : { code: r.error.code, message: r.error.message });
const directError = (e: unknown): FavError => (e instanceof DirectError ? { code: `DIRECT_${e.code}`, message: e.message } : { code: 'DIRECT_UPSTREAM', message: '知乎开放平台暂时不可用' });

export class FavoritesService {
  private readonly snap: SealedJson<Snapshot>;
  private oauth: { status: FavOverview['oauth']; at: number } | null = null;
  private readonly now: () => number;

  constructor(private readonly d: FavoritesDeps) {
    this.now = d.now ?? Date.now;
    this.snap = new SealedJson(join(d.userData, 'fav-snapshot.bin'), d.cipher, sanitizeSnapshot, () => ({}));
  }

  // ---------- 来源 ----------

  async oauthStatus(force = false): Promise<FavOverview['oauth']> {
    if (!force && this.oauth && this.now() - this.oauth.at < OAUTH_CACHE_MS) return this.oauth.status;
    const r = await this.d.client().zhihuAccount();
    const status: FavOverview['oauth'] = r.ok ? r.data.status : r.error.code === 'FEATURE_DISABLED' ? 'disabled' : 'unknown';
    this.oauth = { status, at: this.now() };
    return status;
  }

  /** OAuth 状态变了（绑定 / 解绑 / 过期）时调用，下次重新确认。 */
  invalidateOauth(): void {
    this.oauth = null;
  }

  async remote(): Promise<FavOverview['remote']> {
    if ((await this.oauthStatus()) === 'bound') return 'oauth';
    return this.d.direct.configured() ? 'personal_key' : null;
  }

  async overview(): Promise<FavOverview> {
    const oauth = await this.oauthStatus();
    return {
      remote: oauth === 'bound' ? 'oauth' : this.d.direct.configured() ? 'personal_key' : null,
      oauth,
      personal: this.personalStatus(),
      localCount: this.d.local.list().length,
      localPersistent: this.d.local.persistent(),
      snapshotCount: Object.keys(this.snapshot()).length,
    };
  }

  personalStatus(): PersonalKeyStatus {
    return this.d.keys.status();
  }

  // ---------- 读取 ----------

  /** 远程近期收藏（OAuth 或直连），失败如实返回错误；没有远程源返回 null。 */
  private async remoteRecent(): Promise<{ source: FavSource; page: FavPage } | { source: FavSource | null; error: FavError } | null> {
    const remote = await this.remote();
    if (remote === 'oauth') {
      const r = await this.d.client().zhihuRecent();
      if (r.ok) return { source: 'oauth', page: r.data };
      if (FALLBACK_CODES.has(r.error.code)) this.invalidateOauth();
      if (!FALLBACK_CODES.has(r.error.code) || !this.d.direct.configured()) return { source: 'oauth', error: apiError(r) };
    }
    if (this.d.direct.configured()) {
      try {
        const page = await this.d.direct.recent(30);
        this.d.keys.setError(null);
        return { source: 'personal_key', page };
      } catch (e) {
        if (e instanceof DirectError) this.d.keys.setError(e.message);
        return { source: 'personal_key', error: directError(e) };
      }
    }
    return null;
  }

  /** 「全部 / 近期收藏」：远程近期收藏 + 本地收藏，合并去重。打开收藏页也算一次巡检（并入快照）。 */
  async recent(): Promise<FavItemsResult> {
    const local = this.d.local.list();
    const r = await this.remoteRecent();
    const remoteItems = r && 'page' in r ? tag(r.page.items, r.source) : [];
    const items = mergeFavItems(remoteItems, local);
    this.absorb(items);
    return {
      items,
      remote: r && 'page' in r ? (r.source === 'local' ? null : r.source) : await this.remote(),
      remoteError: r && 'error' in r ? r.error : null,
      capturedAt: new Date(this.now()).toISOString(),
      isEnd: true,
      nextOffset: null,
      total: null,
    };
  }

  async favlists(): Promise<FavlistsResult> {
    const remote = await this.remote();
    const capturedAt = new Date(this.now()).toISOString();
    if (remote === 'oauth') {
      const r: ApiResult<ZhihuFavlistsData> = await this.d.client().zhihuFavlists();
      if (r.ok) return { items: r.data.items.map((f) => ({ ...f, source: 'oauth' })), remote, remoteError: null, capturedAt };
      if (FALLBACK_CODES.has(r.error.code)) this.invalidateOauth();
      if (!FALLBACK_CODES.has(r.error.code) || !this.d.direct.configured()) return { items: [], remote, remoteError: apiError(r), capturedAt };
    }
    if (this.d.direct.configured()) {
      try {
        const lists: ZhihuFavlist[] = await this.d.direct.favlists(50);
        return { items: lists.map((f) => ({ ...f, source: 'personal_key' })), remote: 'personal_key', remoteError: null, capturedAt };
      } catch (e) {
        if (e instanceof DirectError) this.d.keys.setError(e.message);
        return { items: [], remote: 'personal_key', remoteError: directError(e), capturedAt };
      }
    }
    return { items: [], remote: null, remoteError: null, capturedAt };
  }

  async favlistItems(favlistId: string, offset: string | null): Promise<FavItemsResult> {
    const remote = await this.remote();
    const capturedAt = new Date(this.now()).toISOString();
    const empty = { items: [], isEnd: true, nextOffset: null, total: null, capturedAt };
    if (remote === 'oauth') {
      const r: ApiResult<ZhihuFavItemsData> = await this.d.client().zhihuFavlistItems(favlistId, offset);
      if (r.ok) {
        const items = tag(r.data.items, 'oauth');
        this.absorb(items);
        return { ...r.data, items, remote, remoteError: null, capturedAt };
      }
      return { ...empty, remote, remoteError: apiError(r) };
    }
    if (remote === 'personal_key') {
      try {
        const page = await this.d.direct.favlistItems(favlistId, offset, 20);
        const items = tag(page.items, 'personal_key');
        this.absorb(items);
        return { ...page, items, remote, remoteError: null, capturedAt };
      } catch (e) {
        return { ...empty, remote, remoteError: directError(e) };
      }
    }
    return { ...empty, remote: null, remoteError: { code: 'ZHIHU_NOT_BOUND', message: '还没有连接知乎收藏' } };
  }

  /**
   * 后台巡检：近期收藏 30 条 + 至多 2 个勾选收藏夹的首页（单次最多 3 次请求），并入快照。
   * 失败不抛错（巡检是陪伴层，不能打扰用户），只返回本次是否拿到了远程数据。
   */
  async patrol(watchedFavlistIds: string[]): Promise<{ remoteOk: boolean }> {
    const r = await this.remoteRecent().catch(() => null);
    const batches: UnifiedFavItem[][] = [];
    let remoteOk = false;
    if (r && 'page' in r) {
      batches.push(tag(r.page.items, r.source));
      remoteOk = true;
      for (const id of watchedFavlistIds.slice(0, WATCHED_FAVLISTS_MAX)) {
        const page = await this.favlistItems(id, null).catch(() => null);
        if (page && !page.remoteError) batches.push(page.items);
      }
    }
    batches.push(this.d.local.list());
    this.absorb(mergeFavItems(...batches));
    return { remoteOk };
  }

  /**
   * 随手问「直接聊收藏」用的数据：优先读本机快照（含本地收藏，不发请求）；快照为空但连着知乎（OAuth / 个人密钥）时，
   * 顺手拉一次近期收藏（最多 1 次请求，4 秒兜底）。只返回标题、摘要、收藏夹名等，不含任何凭证。
   */
  async chatItems(timeoutMs = CHAT_FETCH_TIMEOUT_MS): Promise<{ items: UnifiedFavItem[]; remote: FavOverview['remote'] }> {
    let items = fromSnapshot(this.snapshot());
    const cachedRemote: FavOverview['remote'] = this.oauth?.status === 'bound' ? 'oauth' : this.d.direct.configured() ? 'personal_key' : null;
    if (items.length) return { items, remote: cachedRemote };
    const deadline = Date.now() + timeoutMs;
    const remote = await within(this.remote(), timeoutMs, cachedRemote);
    if (remote) {
      await within(this.recent(), Math.max(0, deadline - Date.now()), null);
      items = fromSnapshot(this.snapshot());
    }
    return { items, remote };
  }

  // ---------- 快照 ----------

  snapshot(): Snapshot {
    return this.snap.load();
  }

  saveSnapshot(s: Snapshot): void {
    this.snap.save(s);
  }

  absorb(items: UnifiedFavItem[]): void {
    if (!items.length) return;
    this.snap.save(absorb(this.snap.load(), items, this.now()));
  }

  /** 删掉某个来源在快照里的全部条目（清除个人密钥时）。 */
  dropSource(source: FavSource): void {
    const s = this.snap.load();
    this.snap.save(Object.fromEntries(Object.entries(s).filter(([, e]) => e.source !== source)));
  }

  /** 本地收藏被删时，快照里只来自本地的那条也一起删。 */
  dropLocalKey(key: string): void {
    const s = this.snap.load();
    if (s[key]?.source !== 'local') return;
    const { [key]: _gone, ...rest } = s;
    this.snap.save(rest);
  }

  clearSnapshot(): void {
    this.snap.clear();
  }

  // ---------- 个人密钥 ----------

  /** 验证通过才保存（最小只读请求）；失败返回翻译后的中文说明，不含密钥。 */
  async savePersonalKey(secret: string): Promise<{ ok: boolean; status: PersonalKeyStatus; message?: string }> {
    try {
      await this.d.direct.verify(secret);
    } catch (e) {
      const message = e instanceof DirectError ? e.message : '验证失败，请稍后再试';
      return { ok: false, status: this.d.keys.status(), message };
    }
    const storage = this.d.keys.save(secret, new Date(this.now()).toISOString());
    return { ok: true, status: this.d.keys.status(), message: storage === 'session' ? '系统安全存储不可用：密钥只在本次运行有效，关闭看山后需要重新填写' : undefined };
  }

  clearPersonalKey(): PersonalKeyStatus {
    this.d.keys.clear();
    this.dropSource('personal_key');
    return this.d.keys.status();
  }
}
