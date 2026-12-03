/**
 * 选材与文案（纯函数）：主动冒泡挑哪一条、「随手问」空态展示哪几条、怎么说话。
 * 文案只基于收藏本身和真实计数，不编造评论内容或作者观点。
 */
import { clip, shortTitle } from './favorites';
import { SEED_COOLDOWN_MS } from './schedule';
import { deltaOf, hasNews, type Snapshot, type SnapshotEntry, type UpdateCandidate } from './snapshot';
import type { CompanionPrefs, DiscoverItem, RecallCard } from './types';

export type NudgePlan =
  | { kind: 'update'; candidate: UpdateCandidate }
  | { kind: 'similar' | 'recall'; entry: SnapshotEntry; keyword: string | null };

/** 命中的兴趣词（标题 / 摘要 / 收藏夹名里出现，忽略大小写）。 */
export function matchKeyword(e: Pick<SnapshotEntry, 'title' | 'summary' | 'favlists'>, keywords: string[]): string | null {
  const hay = `${e.title} ${e.summary ?? ''} ${e.favlists.join(' ')}`.toLowerCase();
  return keywords.find((k) => k.trim() && hay.includes(k.trim().toLowerCase())) ?? null;
}

const DAY = 86400_000;

/**
 * 回顾种子的排序分：命中兴趣词 > 收藏了一阵子（3 天以上，正是“翻到你之前存的”）> 很新的；
 * 7 天内聊过的直接排除。同分时用随机数打散，避免每次都提同一篇。
 */
function seedScore(e: SnapshotEntry, keywords: string[], now: number): number {
  let s = 0;
  if (matchKeyword(e, keywords)) s += 4;
  const fav = e.favTime ? Date.parse(e.favTime) : NaN;
  if (Number.isFinite(fav)) {
    const age = now - fav;
    if (age >= 3 * DAY && age <= 180 * DAY) s += 2;
    else if (age > 180 * DAY) s += 1;
  } else s += 1;
  if (e.summary) s += 1;
  return s;
}

export function rankSeeds(entries: SnapshotEntry[], opts: { keywords: string[]; now: number; recommended: Record<string, number>; rng: () => number }): SnapshotEntry[] {
  return entries
    .filter((e) => {
      const at = opts.recommended[e.key];
      return at === undefined || opts.now - at >= SEED_COOLDOWN_MS;
    })
    .map((e) => ({ e, s: seedScore(e, opts.keywords, opts.now) + opts.rng() * 0.9 }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.e);
}

/** 主动冒泡选材：新动态优先（开启监控时），其次挑一篇老收藏做相似延伸（关闭推荐时只做回顾）。 */
export function planNudge(opts: { snapshot: Snapshot; updates: UpdateCandidate[]; prefs: CompanionPrefs; now: number; recommended: Record<string, number>; rng: () => number }): NudgePlan | null {
  const { prefs } = opts;
  if (prefs.monitorUpdates) {
    const fresh = opts.updates.find((u) => {
      const at = opts.recommended[u.key];
      return at === undefined || opts.now - at >= 24 * 3600_000;
    });
    if (fresh) return { kind: 'update', candidate: fresh };
  }
  const [entry] = rankSeeds(Object.values(opts.snapshot), { keywords: prefs.focusKeywords, now: opts.now, recommended: opts.recommended, rng: opts.rng });
  if (!entry) return null;
  return { kind: prefs.recommendSimilar && entry.url ? 'similar' : 'recall', entry, keyword: matchKeyword(entry, prefs.focusKeywords) };
}

/**
 * 「看山翻了翻你的收藏」：有真实增长的排前面，其次命中兴趣词，再按收藏时间轮换；offset 用于「换一批」。
 */
export function pickRecallCards(snapshot: Snapshot, opts: { keywords: string[]; offset: number; limit?: number }): RecallCard[] {
  const limit = opts.limit ?? 2;
  const ranked = Object.values(snapshot)
    .map((e) => {
      const d = deltaOf(e);
      const kw = matchKeyword(e, opts.keywords);
      const score = (hasNews(d) ? 10 : 0) + (kw ? 5 : 0);
      return { e, d, kw, score, fav: e.favTime ? Date.parse(e.favTime) || 0 : 0 };
    })
    .sort((a, b) => b.score - a.score || b.fav - a.fav || a.e.key.localeCompare(b.e.key));
  if (!ranked.length) return [];
  const start = ((opts.offset * limit) % ranked.length + ranked.length) % ranked.length;
  const out: RecallCard[] = [];
  for (let i = 0; i < Math.min(limit, ranked.length); i++) {
    const { e, d, kw } = ranked[(start + i) % ranked.length];
    out.push({
      key: e.key,
      title: e.title,
      url: e.url,
      summary: e.summary,
      source: e.source,
      favlistTitle: e.favlists[0] ?? null,
      delta: hasNews(d) ? d : null,
      keyword: kw,
      prompt: recallPrompt(e.title, hasNews(d) ? d : null),
    });
  }
  return out;
}

/** 从种子提炼 1–2 条知乎检索词：兴趣词在前，标题去掉问句尾巴和标点后截短。 */
export function seedQueries(seed: { title: string; favlistTitle?: string | null }, keywords: string[]): string[] {
  const core = seed.title
    .replace(/\s*-\s*知乎\s*$/, '')
    .replace(/^(如何|怎么样?|怎样|为什么|有哪些|有什么|是否)/, '')
    .replace(/[？?！!。，,、：:；;「」“”"《》()（）【】[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const kw = keywords.find((k) => k.trim() && !core.includes(k.trim()));
  const q1 = clip(kw ? `${kw.trim()} ${core}` : core, 30).replace(/…$/, '');
  const out = q1 ? [q1] : [];
  if (seed.favlistTitle && !core.includes(seed.favlistTitle)) out.push(clip(`${seed.favlistTitle} ${core}`, 30).replace(/…$/, ''));
  return out.slice(0, 2);
}

// ---------- 文案 ----------

const pickOne = <T,>(list: T[], rng: () => number): T => list[Math.floor(rng() * list.length) % list.length];

export function recallPrompt(title: string, delta: { comments: number; likes: number } | null): string {
  const t = clip(title, 40);
  if (delta && delta.comments >= 3) return `我收藏的《${t}》最近多了 ${delta.comments} 条评论，帮我看看大家现在对这个话题怎么看？`;
  return `聊聊我之前收藏的《${t}》：它的核心观点是什么？现在还适用吗？`;
}

/** 规则生成的桌宠开场白（≤ 46 字，朋友口吻；新动态只说真实的数字）。 */
export function templateOpener(plan: { kind: 'update' | 'similar' | 'recall'; title: string; delta?: { comments: number; likes: number } | null; keyword?: string | null; found?: number }, rng: () => number): string {
  const t = shortTitle(plan.title, 12);
  if (plan.kind === 'update' && plan.delta) {
    if (plan.delta.comments >= 3) return `你收藏的《${t}》多了 ${plan.delta.comments} 条新评论，要去知乎看看，或让我搜搜新看法吗？`;
    return `你收藏的《${t}》又多了 ${plan.delta.likes} 个赞同，要不要一起回顾下？`;
  }
  if (plan.kind === 'similar' && (plan.found ?? 0) > 0) {
    return pickOne(
      [
        `翻到你之前存的《${t}》，知乎上又冒出几篇相关回答，歇会儿一起看看？`,
        `还记得你收藏的《${t}》吗？我找了几篇能补上的回答，有空瞄一眼？`,
        plan.keyword ? `你想多留意「${clip(plan.keyword, 6)}」，我翻到几篇和《${t}》相关的新回答。` : `想起你存过《${t}》，我又找到几篇角度不一样的回答。`,
      ],
      rng,
    );
  }
  return pickOne([`想起你之前存过《${t}》，最近还在琢磨吗？要不要接着聊聊？`, `翻收藏时看到《${t}》，趁歇会儿一起回顾下？`], rng);
}

export function templateReason(kind: 'update' | 'similar' | 'recall', found: number): string {
  if (kind === 'update') return '收藏里的这篇讨论变多了；知乎只告诉看山评论数，具体评论要去原帖看。';
  if (kind === 'similar' && found > 0) return `按你这篇收藏的主题在知乎搜了搜，挑了 ${found} 篇可以对照着看的回答。`;
  return '这次没有找到新的延伸内容，先陪你回顾一下这篇收藏。';
}

export function templatePrompt(kind: 'update' | 'similar' | 'recall', title: string, delta?: { comments: number; likes: number } | null): string {
  const t = clip(title, 40);
  if (kind === 'similar') return `聊聊我收藏的《${t}》，结合这几篇新找到的知乎回答，帮我补充些实用建议。`;
  return recallPrompt(t, kind === 'update' ? (delta ?? null) : null);
}

/** 延伸内容过滤：去掉已收藏 / 推过的链接、重复链接；保留前 limit 条。 */
export function filterDiscoverItems(items: DiscoverItem[], exclude: Set<string>, normalize: (url: string) => string | null, limit = 3): DiscoverItem[] {
  const seen = new Set<string>();
  const out: DiscoverItem[] = [];
  for (const it of items) {
    const key = normalize(it.url);
    if (!key || exclude.has(key) || seen.has(key) || !it.title.trim()) continue;
    seen.add(key);
    out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}
