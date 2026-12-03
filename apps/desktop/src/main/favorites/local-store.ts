/**
 * 看山本地收藏（零门槛兜底）：加密存 userData/local-favorites.bin，最多 200 条，按规范化 URL（主题收藏按标题）去重。
 * 安全存储不可用时只留在本次运行的内存里（与看山记得、随手问历史同规范），界面会如实提示。
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { ZhihuContentType } from '../../shared/api/types';
import { clip, favKey, inferContentType, normalizeFavUrl } from '../../shared/companion/favorites';
import { LOCAL_FAVORITES_MAX, type LocalAddResult, type LocalFavDraft, type UnifiedFavItem } from '../../shared/companion/types';
import type { Cipher } from '../store/memory';
import { SealedJson } from '../store/sealed-json';

interface FileShape {
  v: 1;
  items: UnifiedFavItem[];
}

const TYPES = new Set<ZhihuContentType>(['answer', 'article', 'zvideo', 'pin', 'question', 'unknown']);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? clip(v, max) : null);

function sanitizeItem(raw: unknown): UnifiedFavItem | null {
  const r = raw as Partial<UnifiedFavItem> | null;
  if (!r || typeof r !== 'object' || typeof r.title !== 'string' || !r.title.trim() || typeof r.localId !== 'string') return null;
  const url = typeof r.url === 'string' && normalizeFavUrl(r.url) ? r.url : '';
  return {
    title: clip(r.title, 200),
    url,
    contentType: r.contentType && TYPES.has(r.contentType) ? r.contentType : 'unknown',
    summary: str(r.summary, 400),
    createdAt: null,
    favTime: str(r.savedAt, 40),
    likeCount: count(r.likeCount),
    commentCount: count(r.commentCount),
    favoriteCount: null,
    author: r.author && typeof r.author.name === 'string' ? { name: clip(r.author.name, 60), url: null } : null,
    favlists: [{ favlistId: null, title: '看山本地收藏' }],
    source: 'local',
    localId: r.localId.slice(0, 60),
    savedAt: str(r.savedAt, 40) ?? new Date(0).toISOString(),
    ...(str(r.note, 200) ? { note: str(r.note, 200)! } : {}),
    ...(Array.isArray(r.tags) ? { tags: r.tags.filter((t): t is string => typeof t === 'string').map((t) => clip(t, 20)).slice(0, 8) } : {}),
  };
}

function sanitize(raw: unknown): FileShape {
  const items = Array.isArray((raw as FileShape | null)?.items) ? (raw as FileShape).items.map(sanitizeItem).filter((x): x is UnifiedFavItem => x !== null) : [];
  const seen = new Set<string>();
  return { v: 1, items: items.filter((i) => !seen.has(favKey(i)) && seen.add(favKey(i))).slice(0, LOCAL_FAVORITES_MAX) };
}

export class LocalFavoritesStore {
  private readonly data: SealedJson<FileShape>;
  private readonly listeners = new Set<() => void>();

  constructor(userData: string, cipher: Cipher, private readonly now: () => number = Date.now) {
    this.data = new SealedJson(join(userData, 'local-favorites.bin'), cipher, sanitize, () => ({ v: 1, items: [] }));
  }

  persistent(): boolean {
    return this.data.persistent();
  }

  onChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** 最新收进来的在前。 */
  list(): UnifiedFavItem[] {
    return this.data.load().items;
  }

  keys(): string[] {
    return this.list().map(favKey);
  }

  has(key: string): boolean {
    return this.keys().includes(key);
  }

  /** 新增（已存在则把它挪到最前并补全字段）；超过 200 条裁掉最旧的。 */
  add(d: LocalFavDraft): LocalAddResult {
    const title = (d.title ?? '').replace(/\s+/g, ' ').trim();
    const url = (d.url ?? '').trim();
    if (!title || Array.from(title).length > 200) return { ok: false, message: '标题需要 1–200 个字' };
    if (url && !normalizeFavUrl(url)) return { ok: false, message: '只能收藏知乎官方 https 链接' };
    const key = favKey({ url, title });
    const items = this.list();
    const prev = items.find((i) => favKey(i) === key);
    const savedAt = new Date(this.now()).toISOString();
    const item: UnifiedFavItem = {
      title: clip(title, 200),
      url,
      contentType: d.contentType && TYPES.has(d.contentType) ? d.contentType : prev?.contentType && prev.contentType !== 'unknown' ? prev.contentType : inferContentType(url),
      summary: str(d.summary, 400) ?? prev?.summary ?? null,
      createdAt: null,
      favTime: savedAt,
      likeCount: count(d.likeCount) ?? prev?.likeCount ?? null,
      commentCount: count(d.commentCount) ?? prev?.commentCount ?? null,
      favoriteCount: null,
      author: str(d.authorName, 60) ? { name: str(d.authorName, 60)!, url: null } : prev?.author ?? null,
      favlists: [{ favlistId: null, title: '看山本地收藏' }],
      source: 'local',
      localId: prev?.localId ?? `lf_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      savedAt: prev?.savedAt ?? savedAt,
      ...(str(d.note, 200) ? { note: str(d.note, 200)! } : prev?.note ? { note: prev.note } : {}),
      ...(d.tags?.length ? { tags: d.tags.map((t) => clip(t, 20)).slice(0, 8) } : prev?.tags ? { tags: prev.tags } : {}),
    };
    const next = [item, ...items.filter((i) => favKey(i) !== key)].slice(0, LOCAL_FAVORITES_MAX);
    const persistent = this.data.save({ v: 1, items: next });
    this.emit();
    return { ok: true, item, persistent };
  }

  /** 按 localId 或去重键删除。 */
  remove(idOrKey: string): boolean {
    const items = this.list();
    const next = items.filter((i) => i.localId !== idOrKey && favKey(i) !== idOrKey);
    if (next.length === items.length) return false;
    this.data.save({ v: 1, items: next });
    this.emit();
    return true;
  }

  /** 把「稍后看」里的知乎链接迁进来（不删原记录）；返回新增条数。 */
  importLater(cards: { title: string; url: string; savedAt?: string }[]): number {
    const before = new Set(this.keys());
    let added = 0;
    for (const c of [...cards].reverse()) {
      if (!c || typeof c.title !== 'string' || !normalizeFavUrl(c.url)) continue;
      if (before.has(favKey(c))) continue;
      const r = this.add({ title: c.title, url: c.url, note: '来自「稍后看」' });
      if (r.ok) added++;
    }
    return added;
  }

  clear(): void {
    this.data.clear();
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
