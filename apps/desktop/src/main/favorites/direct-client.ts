/**
 * 个人 Access Secret 本机直连知乎开放平台（与官方 Zhihu CLI 同源、同边界）。
 *
 * - 只请求官方公开文档里的只读接口：/api/v1/user/collections（近期收藏）、/api/v1/user/favlists（收藏夹）、
 *   /api/v1/user/favlist_contents（收藏夹内容）、/api/v1/content/zhihu_search（知乎内容搜索，相似延伸用）；
 * - 鉴权头只有 Authorization: Bearer <用户自己的 Access Secret> + X-Request-Timestamp（秒）+ Content-Type；
 *   不传 X-OAuth-Token —— 读取的就是这把密钥所属用户本人的公开收藏；
 * - UrlToken / NextOffset 是 64 位整数，解析前改写成字符串（与后端 upstream.ts 的 parseLossless 一致）；
 * - 错误码翻译：20001 鉴权失败、30001 频率限制、30002 配额用完；异常文本是固定中文说明，不含密钥、不回显上游原文。
 */
import type { ZhihuContentType, ZhihuFavItem, ZhihuFavlist } from '../../shared/api/types';
import type { DiscoverItem } from '../../shared/companion/types';
import { clip } from '../../shared/companion/favorites';
import { isZhihuUrl } from '../../shared/zhihu/url';

export const ZHIHU_OPEN_BASE = 'https://developer.zhihu.com';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export type DirectErrorCode = 'NOT_CONFIGURED' | 'AUTH' | 'RATE_LIMITED' | 'QUOTA' | 'BAD_REQUEST' | 'NETWORK' | 'TIMEOUT' | 'INVALID' | 'UPSTREAM';

const MESSAGES: Record<DirectErrorCode, string> = {
  NOT_CONFIGURED: '还没有填写个人 Access Secret',
  AUTH: '个人 Access Secret 无效或已失效，请到知乎开放平台重新复制后再保存',
  RATE_LIMITED: '知乎开放平台请求太频繁，稍后再试',
  QUOTA: '这把 Access Secret 今天的开放平台额度用完了',
  BAD_REQUEST: '知乎开放平台不接受这次请求',
  NETWORK: '连不上知乎开放平台，请检查网络',
  TIMEOUT: '知乎开放平台响应超时',
  INVALID: '知乎开放平台返回了无法识别的数据',
  UPSTREAM: '知乎开放平台暂时不可用',
};

/** 直连失败。message 是固定中文说明，绝不包含密钥或上游返回的原文。 */
export class DirectError extends Error {
  constructor(
    readonly code: DirectErrorCode,
    readonly zhihuCode: number | null = null,
  ) {
    super(MESSAGES[code]);
    this.name = 'DirectError';
  }
}

export function zhihuCodeToError(n: number): DirectErrorCode {
  if (n === 20001) return 'AUTH';
  if (n === 30001) return 'RATE_LIMITED';
  if (n === 30002) return 'QUOTA';
  if (n === 10001) return 'BAD_REQUEST';
  return 'UPSTREAM';
}

/** 把指定字段的大整数改写成字符串后再 JSON.parse，避免 64 位标识丢精度。 */
export function parseLossless(text: string, keys: readonly string[]): unknown {
  let t = text;
  for (const k of keys) t = t.replace(new RegExp(`("${k}"\\s*:\\s*)(-?\\d+)(?=\\s*[,}\\]])`, 'g'), '$1"$2"');
  return JSON.parse(t);
}

const optStr = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const optCount = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : typeof v === 'string' && /^\d{1,12}$/.test(v) ? Number(v) : null;
const optTime = (v: unknown): string | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{9,13}$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n < 1e12 ? n * 1000 : n).toISOString().replace(/\.\d{3}Z$/, 'Z');
};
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
const plain = (s: string | null): string | null => {
  if (!s) return null;
  const t = s.replace(/<[^>]{0,200}>/g, '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[e] ?? '').replace(/\s+/g, ' ').trim();
  return t || null;
};

export function parseFavlist(raw: unknown): ZhihuFavlist | null {
  if (!isObj(raw)) return null;
  const favlistId = idStr(raw.UrlToken);
  const title = optStr(raw.Title);
  const url = httpsUrl(raw.Url);
  if (!favlistId || !title || !url) return null;
  return { favlistId, title, description: optStr(raw.Description), isPublic: raw.IsPublic === true, url };
}

export function parseFavItem(raw: unknown): ZhihuFavItem | null {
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
    contentType: (CONTENT_TYPES.has(type) ? type : 'unknown') as ZhihuContentType,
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

/** 搜索结果 → 延伸内容：只留知乎 https 链接，去掉 utm、标题后缀和 HTML 标签；摘录截短到 120 字。 */
export function parseSearchItem(raw: unknown): DiscoverItem | null {
  if (!isObj(raw)) return null;
  const rawUrl = optStr(raw.Url);
  const title = plain(optStr(raw.Title))?.replace(/\s*-\s*知乎\s*$/, '') ?? null;
  if (!rawUrl || !title || !isZhihuUrl(rawUrl)) return null;
  const u = new URL(rawUrl);
  for (const k of [...u.searchParams.keys()]) if (/^utm_|^search_source$|^hybrid_search/.test(k)) u.searchParams.delete(k);
  const excerpt = plain(optStr(raw.ContentText));
  return { title: clip(title, 80), url: u.toString(), authorName: optStr(raw.AuthorName), voteUpCount: optCount(raw.VoteUpCount), excerpt: excerpt ? clip(excerpt, 120) : null };
}

export interface FavPage {
  items: ZhihuFavItem[];
  isEnd: boolean;
  nextOffset: string | null;
  total: number | null;
}

function toPage(data: unknown, paged: boolean): FavPage {
  if (!isObj(data)) throw new DirectError('INVALID');
  const items = data.Items == null ? [] : Array.isArray(data.Items) ? data.Items.map(parseFavItem).filter((x): x is ZhihuFavItem => x !== null) : null;
  if (items === null) throw new DirectError('INVALID');
  if (!paged) return { items, isEnd: true, nextOffset: null, total: null };
  const p = isObj(data.Paging) ? data.Paging : null;
  const isEnd = p ? p.IsEnd !== false : true;
  const next = p && typeof p.NextOffset === 'string' && /^\d{1,19}$/.test(p.NextOffset) ? p.NextOffset : null;
  // 还有下一页却给不出合法的 NextOffset：协议错误，不猜偏移量
  if (!isEnd && next === null) throw new DirectError('INVALID');
  return { items, isEnd, nextOffset: isEnd ? null : next, total: p ? optCount(p.Totals) : null };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.floor(n)));

export interface DirectClientOptions {
  /** 每次请求时才取密钥（清除后立即失效）。 */
  secret: () => string | null;
  fetch: FetchLike;
  now?: () => number;
  baseUrl?: string;
  timeoutMs?: number;
}

export class PersonalZhihuDirectClient {
  private readonly now: () => number;
  private readonly base: string;
  private readonly timeoutMs: number;

  constructor(private readonly opts: DirectClientOptions) {
    this.now = opts.now ?? Date.now;
    this.base = (opts.baseUrl ?? ZHIHU_OPEN_BASE).replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  configured(): boolean {
    return !!this.opts.secret();
  }

  private async getData(path: string, query: Record<string, string>, secretOverride?: string): Promise<unknown> {
    const secret = secretOverride ?? this.opts.secret();
    if (!secret) throw new DirectError('NOT_CONFIGURED');
    const url = `${this.base}${path}?${new URLSearchParams(query).toString()}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${secret}`,
      'X-Request-Timestamp': String(Math.floor(this.now() / 1000)),
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    let res: Response;
    try {
      res = await this.opts.fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      throw new DirectError(err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError') ? 'TIMEOUT' : 'NETWORK');
    }
    let body: unknown;
    try {
      body = parseLossless(await res.text(), ['UrlToken', 'NextOffset']);
    } catch {
      throw new DirectError(res.status === 401 || res.status === 403 ? 'AUTH' : res.status === 429 ? 'RATE_LIMITED' : res.ok ? 'INVALID' : 'UPSTREAM');
    }
    const code = isObj(body) ? body.Code : undefined;
    const n = typeof code === 'string' && /^\d+$/.test(code) ? Number(code) : code;
    if (typeof n === 'number' && n !== 0) throw new DirectError(zhihuCodeToError(n), n);
    if (res.status === 401 || res.status === 403) throw new DirectError('AUTH');
    if (res.status === 429) throw new DirectError('RATE_LIMITED');
    if (!res.ok) throw new DirectError('UPSTREAM');
    if (!isObj(body) || n !== 0) throw new DirectError('INVALID');
    return body.Data;
  }

  /** 保存前的最小只读验证：近期收藏取 1 条，空列表也算通过（与 Zhihu CLI 文档一致）。 */
  async verify(secret: string): Promise<void> {
    const data = await this.getData('/api/v1/user/collections', { Limit: '1' }, secret);
    toPage(data, false);
  }

  async recent(limit = 30): Promise<FavPage> {
    return toPage(await this.getData('/api/v1/user/collections', { Limit: String(clamp(limit, 1, 50)) }), false);
  }

  async favlists(limit = 50): Promise<ZhihuFavlist[]> {
    const data = await this.getData('/api/v1/user/favlists', { Limit: String(clamp(limit, 1, 50)) });
    if (!isObj(data)) throw new DirectError('INVALID');
    if (data.Items == null) return [];
    if (!Array.isArray(data.Items)) throw new DirectError('INVALID');
    return data.Items.map(parseFavlist).filter((x): x is ZhihuFavlist => x !== null);
  }

  async favlistItems(favlistId: string, offset: string | null, limit = 20): Promise<FavPage> {
    if (!ID_RE.test(favlistId) || (offset !== null && !/^\d{1,19}$/.test(offset))) throw new DirectError('BAD_REQUEST');
    return toPage(await this.getData('/api/v1/user/favlist_contents', { FavlistUrlToken: favlistId, Offset: offset ?? '0', Limit: String(clamp(limit, 1, 50)) }), true);
  }

  async search(query: string, count = 6): Promise<DiscoverItem[]> {
    const q = query.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!q) throw new DirectError('BAD_REQUEST');
    const data = await this.getData('/api/v1/content/zhihu_search', { Query: q, Count: String(clamp(count, 1, 10)) });
    if (!isObj(data)) throw new DirectError('INVALID');
    if (data.Items == null) return [];
    if (!Array.isArray(data.Items)) throw new DirectError('INVALID');
    return data.Items.map(parseSearchItem).filter((x): x is DiscoverItem => x !== null);
  }
}
