/**
 * 收藏快照与真实动态检测（纯函数）。
 *
 * - 快照只留必要元数据（标题、≤180 字摘要、收藏夹名、三个计数、时间），最多 200 条；
 * - 「新动态」= 同一条收藏的评论数 / 赞同数，与看山上次记下的基线相比真实增长：评论 +3 或赞同 +20；
 *   基线在第一次见到时记下，提醒过后重置为当时的计数——慢慢涨的讨论也能累计到阈值，提醒过的不会重复算；
 * - 72 小时内提醒过的不再提醒；计数缺失（null）的条目不参与比较，绝不猜。
 * 知乎收藏接口只给计数和摘要，不给新评论正文：文案只能说“多了 N 条评论”，不能编造评论内容。
 */
import type { FavSource, UnifiedFavItem } from './types';
import { clip, favKey } from './favorites';
import { UPDATE_COOLDOWN_MS } from './schedule';

export const SNAPSHOT_MAX = 200;
export const SUMMARY_MAX = 180;
export const COMMENT_DELTA = 3;
export const LIKE_DELTA = 20;

export interface SnapshotEntry {
  key: string;
  url: string;
  title: string;
  summary: string | null;
  favlists: string[];
  source: FavSource;
  likeCount: number | null;
  commentCount: number | null;
  favoriteCount: number | null;
  /** 比较基线：第一次见到 / 上次提醒时的计数。 */
  baseLikeCount: number | null;
  baseCommentCount: number | null;
  favTime: string | null;
  lastSeenAt: number;
  lastNotifiedAt: number | null;
}

export type Snapshot = Record<string, SnapshotEntry>;

export interface UpdateCandidate {
  key: string;
  url: string;
  title: string;
  summary: string | null;
  favlistTitle: string | null;
  source: FavSource;
  deltaComments: number;
  deltaLikes: number;
}

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);

/** 合并本次拉到的收藏：更新计数与元数据，新条目记下基线；返回新快照。 */
export function absorb(prev: Snapshot, items: UnifiedFavItem[], now: number): Snapshot {
  const next: Snapshot = { ...prev };
  for (const it of items) {
    const key = favKey(it);
    const old = prev[key];
    const likeCount = count(it.likeCount);
    const commentCount = count(it.commentCount);
    // 计数变小（评论被删等）时基线跟着降，避免之后的增长被吞掉
    const baseLike = old?.baseLikeCount ?? likeCount;
    const baseComment = old?.baseCommentCount ?? commentCount;
    next[key] = {
      key,
      url: it.url,
      title: clip(it.title, 120),
      summary: it.summary ? clip(it.summary, SUMMARY_MAX) : (old?.summary ?? null),
      favlists: it.favlists.length ? it.favlists.map((f) => f.title).slice(0, 5) : (old?.favlists ?? []),
      source: it.source,
      likeCount: likeCount ?? old?.likeCount ?? null,
      commentCount: commentCount ?? old?.commentCount ?? null,
      favoriteCount: count(it.favoriteCount) ?? old?.favoriteCount ?? null,
      baseLikeCount: likeCount !== null && baseLike !== null && likeCount < baseLike ? likeCount : baseLike,
      baseCommentCount: commentCount !== null && baseComment !== null && commentCount < baseComment ? commentCount : baseComment,
      favTime: it.favTime ?? old?.favTime ?? null,
      lastSeenAt: now,
      lastNotifiedAt: old?.lastNotifiedAt ?? null,
    };
  }
  return prune(next);
}

/** 只保留最近见过的 SNAPSHOT_MAX 条。 */
export function prune(s: Snapshot, max = SNAPSHOT_MAX): Snapshot {
  const entries = Object.values(s);
  if (entries.length <= max) return s;
  return Object.fromEntries(entries.sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, max).map((e) => [e.key, e]));
}

export function deltaOf(e: SnapshotEntry): { comments: number; likes: number } {
  const comments = e.commentCount !== null && e.baseCommentCount !== null ? e.commentCount - e.baseCommentCount : 0;
  const likes = e.likeCount !== null && e.baseLikeCount !== null ? e.likeCount - e.baseLikeCount : 0;
  return { comments: Math.max(0, comments), likes: Math.max(0, likes) };
}

export const hasNews = (d: { comments: number; likes: number }) => d.comments >= COMMENT_DELTA || d.likes >= LIKE_DELTA;

/** 新动态候选：达到阈值且 72 小时内没提醒过；评论增长优先，其次赞同。 */
export function updateCandidates(s: Snapshot, now: number, cooldownMs = UPDATE_COOLDOWN_MS): UpdateCandidate[] {
  const out: UpdateCandidate[] = [];
  for (const e of Object.values(s)) {
    if (!e.url) continue;
    if (e.lastNotifiedAt !== null && now - e.lastNotifiedAt < cooldownMs) continue;
    const d = deltaOf(e);
    if (!hasNews(d)) continue;
    out.push({ key: e.key, url: e.url, title: e.title, summary: e.summary, favlistTitle: e.favlists[0] ?? null, source: e.source, deltaComments: d.comments, deltaLikes: d.likes });
  }
  return out.sort((a, b) => b.deltaComments - a.deltaComments || b.deltaLikes - a.deltaLikes);
}

/** 提醒过：记下时间，并把基线重置成当前计数（之后从这里重新累计）。 */
export function markNotified(s: Snapshot, key: string, now: number): Snapshot {
  const e = s[key];
  if (!e) return s;
  return { ...s, [key]: { ...e, lastNotifiedAt: now, baseCommentCount: e.commentCount, baseLikeCount: e.likeCount } };
}

/** 读回的持久化快照做形状校验，丢掉坏条目。 */
export function sanitizeSnapshot(v: unknown): Snapshot {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Snapshot = {};
  const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : null);
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  for (const [key, raw] of Object.entries(v as Record<string, unknown>).slice(0, SNAPSHOT_MAX * 2)) {
    const e = raw as Partial<SnapshotEntry> | null;
    if (!e || typeof e !== 'object' || typeof e.title !== 'string') continue;
    const source = e.source === 'oauth' || e.source === 'personal_key' || e.source === 'local' ? e.source : 'local';
    out[key] = {
      key,
      url: str(e.url, 2000) ?? '',
      title: e.title.slice(0, 200),
      summary: str(e.summary, SUMMARY_MAX + 1),
      favlists: Array.isArray(e.favlists) ? e.favlists.filter((f): f is string => typeof f === 'string').slice(0, 5) : [],
      source,
      likeCount: count(e.likeCount),
      commentCount: count(e.commentCount),
      favoriteCount: count(e.favoriteCount),
      baseLikeCount: count(e.baseLikeCount),
      baseCommentCount: count(e.baseCommentCount),
      favTime: str(e.favTime, 40),
      lastSeenAt: num(e.lastSeenAt) ?? 0,
      lastNotifiedAt: num(e.lastNotifiedAt),
    };
  }
  return prune(out);
}
