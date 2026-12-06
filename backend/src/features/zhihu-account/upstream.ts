/**
 * 知乎 OAuth 与用户数据接口（依据官方 Skill 包 0.7.5：oauth.md、hackathon-oauth.md、hackathon-user-profile-api.md、user-api.md）。
 *
 * - 授权页：GET {oauthBase}/authorize?redirect_uri&app_id&response_type=code（另带 state；知乎会原样回传，2026-12-06 实测）。
 * - 换 token：POST {oauthBase}/access_token（表单 app_id / app_key / grant_type / redirect_uri / code），
 *   成功看 access_token 是否存在，不把业务字段 code=20000 当错误。
 * - 基础信息：GET {oauthBase}/user，Authorization: Bearer <用户 token>。uid 可能超过 JS 安全整数，这里不读 uid。
 * - 收藏：GET {zhihuBase}/api/v1/user/...，同时带 Access Secret、X-OAuth-Token、X-Request-Timestamp。
 *   没有用户 token 时直接抛错，不发请求——不传 X-OAuth-Token 会返回 Access Secret 所属账号（开发者本人）的数据。
 * - UrlToken / NextOffset 是 64 位整数：解析前把它们改写成字符串，避免精度丢失。
 * 密钥、token、授权码都不写进异常消息或日志。
 */
import type { Secret } from '../../core/config.js';
import { UpstreamError, zhihuErrorKind } from '../../core/errors.js';
import { httpStatusKind, upstreamFetch, type FetchLike } from '../../core/upstream.js';
import { optCount, optStr, optTime } from '../../core/zhihu/http.js';
import type { StoredAccount } from './store.js';

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface OAuthClientOptions {
  baseUrl: string;
  appId: string;
  appKey: Secret;
  redirectUri: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export class ZhihuOAuthClient {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(private readonly opts: OAuthClientOptions) {
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  authorizeUrl(state: string): string {
    const q = new URLSearchParams({ redirect_uri: this.opts.redirectUri, app_id: this.opts.appId, response_type: 'code', state });
    return `${this.opts.baseUrl}/authorize?${q.toString()}`;
  }

  async exchange(code: string): Promise<{ accessToken: string; expiresInSec: number }> {
    const body = new URLSearchParams({
      app_id: this.opts.appId,
      app_key: this.opts.appKey.reveal(),
      grant_type: 'authorization_code',
      redirect_uri: this.opts.redirectUri,
      code,
    });
    const { res, done } = await upstreamFetch(
      'zhihu',
      this.fetchImpl,
      `${this.opts.baseUrl}/access_token`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString() },
      { timeoutMs: this.timeoutMs },
    );
    try {
      const json = await res.json().catch(() => null);
      // 环境差异：access_token / expires_in 可能在顶层，也可能包在 data / Data 里（与活动方参考实现的三种形态保持一致）
      const body = isObj(json) ? (isObj(json.data) ? json.data : isObj(json.Data) ? json.Data : json) : null;
      const token = body ? optStr(body.access_token) : null;
      if (!token) throw new UpstreamError('zhihu', res.ok ? 'auth' : httpStatusKind(res.status), res.ok ? null : res.status, '换取知乎 token 失败');
      const raw = body ? body.expires_in : undefined;
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,10}$/.test(raw) ? Number(raw) : NaN;
      // 文档写 expires_in=3600（秒）；2026-12-06 线上实测返回值远大于此（落库时都触到了 30 天上限），
      // 且绑定 6.7 小时后 token 仍能调用 /user——所以不是毫秒，按秒处理。
      // 缺失时按文档值 3600 处理；限制在 1 分钟到 30 天之间（超过 30 天也只用 30 天，到时请用户重新授权）。
      const expiresInSec = Number.isFinite(n) ? Math.min(30 * 86400, Math.max(60, Math.floor(n))) : 3600;
      return { accessToken: token, expiresInSec };
    } finally {
      done();
    }
  }

  async profile(token: string): Promise<StoredAccount> {
    const { res, done } = await upstreamFetch(
      'zhihu',
      this.fetchImpl,
      `${this.opts.baseUrl}/user`,
      { method: 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
      { timeoutMs: this.timeoutMs },
    );
    try {
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new UpstreamError('zhihu', httpStatusKind(res.status), res.status, '读取知乎账号信息失败');
      // 失败示例：HTTP 200 + { code: 404, data: "User don't exist" }；成功时是用户对象本身。
      // 环境差异：用户对象可能在顶层、data 或 Data 里，字段有 snake_case / PascalCase 两种拼写（与活动方参考实现保持一致）。
      const body = isObj(json) ? (isObj(json.data) ? json.data : isObj(json.Data) ? json.Data : json) : null;
      const name = body ? (optStr(body.fullname) ?? optStr(body.Fullname) ?? optStr(body.name)) : null;
      const hashId = body ? (optStr(body.hash_id) ?? optStr(body.HashId)) : null;
      if (!isObj(body) || (!name && !hashId)) throw new UpstreamError('zhihu', 'invalid_response', null, '知乎账号信息缺少用户标识');
      const avatar = optStr(body.avatar_path) ?? optStr(body.AvatarUrl) ?? optStr(body.avatar_url);
      return {
        hashId,
        name: (name ?? '知乎用户').slice(0, 100),
        headline: (optStr(body.headline) ?? optStr(body.Headline))?.slice(0, 200) ?? null,
        avatarUrl: avatar && /^https:\/\/[a-z0-9.-]+\.zhimg\.com\//i.test(avatar) ? avatar : null,
      };
    } finally {
      done();
    }
  }
}

// ---------- 用户数据 ----------

export interface Favlist {
  favlistId: string;
  title: string;
  description: string | null;
  isPublic: boolean;
  url: string;
}

export type ContentType = 'answer' | 'article' | 'zvideo' | 'pin' | 'question' | 'unknown';

export interface FavItem {
  title: string;
  url: string;
  contentType: ContentType;
  summary: string | null;
  createdAt: string | null;
  favTime: string | null;
  likeCount: number | null;
  commentCount: number | null;
  favoriteCount: number | null;
  author: { name: string; url: string | null } | null;
  favlists: { favlistId: string | null; title: string }[];
}

export interface FavPage {
  items: FavItem[];
  isEnd: boolean;
  nextOffset: string | null;
  total: number | null;
}

/** 把指定字段的大整数改写成字符串后再 JSON.parse，避免 64 位标识丢精度。 */
export function parseLossless(text: string, keys: readonly string[]): unknown {
  let t = text;
  for (const k of keys) t = t.replace(new RegExp(`("${k}"\\s*:\\s*)(-?\\d+)(?=\\s*[,}\\]])`, 'g'), '$1"$2"');
  return JSON.parse(t);
}

const ID_RE = /^\d{1,20}$/;
const idStr = (v: unknown): string | null => (typeof v === 'string' && ID_RE.test(v) && v !== '0' ? v : null);
const httpsUrl = (v: unknown): string | null => {
  const s = optStr(v);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
};
const CONTENT_TYPES = new Set(['answer', 'article', 'zvideo', 'pin', 'question']);

export function parseFavlist(raw: unknown): Favlist | null {
  if (!isObj(raw)) return null;
  const favlistId = idStr(raw.UrlToken);
  const title = optStr(raw.Title);
  const url = httpsUrl(raw.Url);
  if (!favlistId || !title || !url) return null;
  return { favlistId, title, description: optStr(raw.Description), isPublic: raw.IsPublic === true, url };
}

export function parseFavItem(raw: unknown): FavItem | null {
  if (!isObj(raw)) return null;
  const title = optStr(raw.Title);
  const url = httpsUrl(raw.Url);
  if (!title || !url) return null;
  const type = optStr(raw.ContentType)?.toLowerCase() ?? '';
  const author = isObj(raw.Author) && optStr(raw.Author.Name) ? { name: optStr(raw.Author.Name)!, url: httpsUrl(raw.Author.Url) } : null;
  const favlists = Array.isArray(raw.Favlists)
    ? raw.Favlists.filter(isObj)
        .map((f) => ({ favlistId: idStr(f.UrlToken), title: optStr(f.Title) ?? '' }))
        .filter((f) => f.title)
    : [];
  return {
    title,
    url,
    contentType: (CONTENT_TYPES.has(type) ? type : 'unknown') as ContentType,
    summary: optStr(raw.Summary),
    createdAt: optTime(raw.CreatedAt),
    favTime: optTime(raw.FavTime),
    likeCount: optCount(raw.LikeCount),
    commentCount: optCount(raw.CommentCount),
    favoriteCount: optCount(raw.FavoriteCount),
    author,
    favlists,
  };
}

export interface UserDataOptions {
  baseUrl: string;
  accessSecret: Secret;
  fetch?: FetchLike;
  timeoutMs?: number;
  now?: () => number;
}

export class ZhihuUserData {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(private readonly opts: UserDataOptions) {
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.now = opts.now ?? Date.now;
  }

  private async getData(path: string, query: Record<string, string>, oauthToken: string): Promise<unknown> {
    if (!oauthToken) throw new UpstreamError('zhihu', 'auth', null, '缺少用户授权');
    const url = `${this.opts.baseUrl}${path}?${new URLSearchParams(query).toString()}`;
    const headers = {
      Authorization: `Bearer ${this.opts.accessSecret.reveal()}`,
      'X-OAuth-Token': oauthToken,
      'X-Request-Timestamp': String(Math.floor(this.now() / 1000)),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    const { res, done, timedOut } = await upstreamFetch('zhihu', this.fetchImpl, url, { method: 'GET', headers }, { timeoutMs: this.timeoutMs });
    try {
      let body: unknown;
      try {
        body = parseLossless(await res.text(), ['UrlToken', 'NextOffset']);
      } catch {
        if (timedOut()) throw new UpstreamError('zhihu', 'timeout', null, '知乎请求超时');
        throw new UpstreamError('zhihu', res.ok ? 'invalid_response' : httpStatusKind(res.status), res.ok ? null : res.status, '知乎响应无法解析');
      }
      const code = isObj(body) ? body.Code : undefined;
      const n = typeof code === 'string' && /^\d+$/.test(code) ? Number(code) : code;
      if (typeof n === 'number' && n !== 0) {
        // 30002 = 配额限制（user-api.md），与 30001 频率限制一样按限流处理
        throw new UpstreamError('zhihu', n === 30002 ? 'rate_limit' : zhihuErrorKind(n), n, `知乎接口返回错误码 ${n}`);
      }
      if (!res.ok) throw new UpstreamError('zhihu', httpStatusKind(res.status), res.status, `知乎接口 HTTP ${res.status}`);
      if (!isObj(body) || n !== 0) throw new UpstreamError('zhihu', 'invalid_response', null, '知乎响应缺少 Code');
      return body.Data;
    } finally {
      done();
    }
  }

  async favlists(token: string, limit: number): Promise<Favlist[]> {
    const data = await this.getData('/api/v1/user/favlists', { Limit: String(clamp(limit, 1, 50)) }, token);
    if (!isObj(data)) throw new UpstreamError('zhihu', 'invalid_response', null, '收藏夹响应缺少 Data');
    if (data.Items == null) return [];
    if (!Array.isArray(data.Items)) throw new UpstreamError('zhihu', 'invalid_response', null, '收藏夹 Items 不是数组');
    return data.Items.map(parseFavlist).filter((x): x is Favlist => x !== null);
  }

  async favlistItems(token: string, favlistId: string, offset: string, limit: number): Promise<FavPage> {
    const data = await this.getData('/api/v1/user/favlist_contents', { FavlistUrlToken: favlistId, Offset: offset, Limit: String(clamp(limit, 1, 50)) }, token);
    return toPage(data, true);
  }

  async recent(token: string, limit: number): Promise<FavPage> {
    const data = await this.getData('/api/v1/user/collections', { Limit: String(clamp(limit, 1, 50)) }, token);
    return toPage(data, false);
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.floor(n)));

function toPage(data: unknown, paged: boolean): FavPage {
  if (!isObj(data)) throw new UpstreamError('zhihu', 'invalid_response', null, '收藏内容响应缺少 Data');
  const items = data.Items == null ? [] : Array.isArray(data.Items) ? data.Items.map(parseFavItem).filter((x): x is FavItem => x !== null) : null;
  if (items === null) throw new UpstreamError('zhihu', 'invalid_response', null, '收藏内容 Items 不是数组');
  if (!paged) return { items, isEnd: true, nextOffset: null, total: null };
  const p = isObj(data.Paging) ? data.Paging : null;
  const isEnd = p ? p.IsEnd !== false : true;
  const next = p && typeof p.NextOffset === 'string' && /^\d{1,19}$/.test(p.NextOffset) ? p.NextOffset : null;
  // 还有下一页却给不出合法的 NextOffset：协议错误，不猜偏移量（user-api.md：严格 Int64 解析）。
  if (!isEnd && next === null) throw new UpstreamError('zhihu', 'invalid_response', null, '收藏内容分页偏移量不合法');
  return { items, isEnd, nextOffset: isEnd ? null : next, total: p ? optCount(p.Totals) : null };
}
