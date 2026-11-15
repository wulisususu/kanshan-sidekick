/**
 * 题包生成（队友 B；每日刷新由队长统一调度，见 src/jobs/pack-refresh.ts。规范 API-05 / V1.2 §4.6.1、§7.4）。
 *
 * 流程：选题（热榜问题 + 经典问题）→ 每题 zhihu_search ×1（先扣 zhihuSearch 额度）→
 *       只用 parseZhihuRef 从 /question/{qid}/answer/{aid} 解析同题关系（ContentID 永不当 answerId）→
 *       逐条校验字段 → 同题配对并过滤（高赞 ≥ 20 且 ≥ 低赞 × 3）→ GameQuestion。
 *
 * 同题判定：
 * - 热榜问题：URL 里有问题 ID，搜索结果的问题 ID 必须与之相同；
 * - 经典问题：没有已知 ID，搜索结果标题去掉“ - 知乎”后与搜索标题精确一致（只忽略空白和句末标点），
 *   再按问题 ID 分组，取回答最多的一组。
 * 淘汰：缺赞同数、URL 不可信或解析不出问题/回答 ID、属于其他问题、摘录过短、重复回答、差距不够。
 * 公平性：两条回答都来自同一次搜索（同一批次采集），保留各自 CreateTime；揭晓时展示 capturedAt。
 * 额度纪律：本地额度耗尽、上游 30001 / 20001 / 未配置时立即停止，不重试；其他单题错误跳过该题。
 */
import { randomBytes } from 'node:crypto';
import { AppError, UpstreamError } from '../../core/errors.js';
import { iso } from '../../core/http.js';
import type { QuotaManager } from '../../core/quota.js';
import { charLength, plainText, truncate } from '../../core/text.js';
import type { GameOption, GameQuestion } from '../../core/types.js';
import type { ZhihuPort, ZhihuSearchItem } from '../../core/zhihu/port.js';
import { parseZhihuRef, sanitizeZhihuUrl, stripZhihuTitleSuffix } from '../../core/zhihu/url.js';
import { classicCandidates, type ClassicTopic, type TopicCandidate } from './classics.js';
import type { StoredPack } from './store.js';

export interface BuildPackDeps {
  zhihu: ZhihuPort;
  quota: QuotaManager;
  now(): number;
  /** 热榜问题（复用看山报缓存，不额外刷热榜）；不可用时只用经典问题。 */
  hotTopics?: () => Promise<{ title: string; questionId: string | null }[]>;
  /** 选项顺序的随机源（测试可注入固定值）。 */
  random?: () => number;
}

export interface BuildPackOptions {
  /** 最多搜索多少个问题（V1.2：每日 30–50 个）。 */
  maxQuestions: number;
  /** 每个问题最多产出几道题（同题最多 3 条回答 → 最多 3 组配对）。默认 2，避免同一问题刷屏。 */
  maxPairsPerQuestion?: number;
  /** 热榜问题最多占比（默认一半，其余用经典问题；热榜问题较新、赞同数普遍偏低）。 */
  hotShare?: number;
  classics?: readonly (ClassicTopic | string)[];
  onReport?: (report: BuildReport) => void;
}

export interface BuildReport {
  topics: number;
  searched: number;
  failedSearches: number;
  stoppedEarly: 'quota' | 'rate_limit' | 'auth' | 'not_configured' | null;
  matchedQuestions: number;
  answers: number;
  candidatePairs: number;
  validPairs: number;
  rejected: Record<RejectReason, number>;
}

export type RejectReason = 'untrustedUrl' | 'notAnswer' | 'otherQuestion' | 'missingVotes' | 'shortExcerpt' | 'duplicate' | 'voteGap';

/** 规则常量（V1.2 §4.6.1）。 */
export const MIN_HIGH_VOTES = 20;
export const MIN_RATIO = 3;
export const MIN_EXCERPT_CHARS = 30;
export const EXCERPT_MAX_CHARS = 280;
export const SEARCH_COUNT = 10;
const MAX_PACK_QUESTIONS = 100;

/** 规则判定：较高赞 ≥ 20 且 ≥ 较低赞 × 3。 */
export function passesVoteRule(a: number, b: number): boolean {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return hi >= MIN_HIGH_VOTES && hi >= lo * MIN_RATIO;
}

/** 标题精确比较用：去“ - 知乎”、去标签、去空白和句末标点。 */
export function normalizeTitle(raw: string): string {
  return stripZhihuTitleSuffix(plainText(raw) ?? '')
    .replace(/\s+/g, '')
    .replace(/[?？!！。.,，、~～…]+$/u, '')
    .toLowerCase();
}

export interface CandidateAnswer {
  questionId: string;
  answerId: string;
  questionTitle: string;
  url: string;
  voteUpCount: number;
  authorName: string | null;
  authorHeadline: string | null;
  excerpt: string;
  createTime: string | null;
}

function emptyReport(): BuildReport {
  return {
    topics: 0,
    searched: 0,
    failedSearches: 0,
    stoppedEarly: null,
    matchedQuestions: 0,
    answers: 0,
    candidatePairs: 0,
    validPairs: 0,
    rejected: { untrustedUrl: 0, notAnswer: 0, otherQuestion: 0, missingVotes: 0, shortExcerpt: 0, duplicate: 0, voteGap: 0 },
  };
}

/**
 * 从一次标题搜索的结果中挑出属于目标问题的回答（逐条校验，不合格的计入 report.rejected）。
 * 返回的回答按赞同数从高到低排列，answerId 唯一。
 */
export function extractSameQuestionAnswers(topic: TopicCandidate, items: ZhihuSearchItem[], report: BuildReport = emptyReport()): CandidateAnswer[] {
  const parsed: CandidateAnswer[] = [];
  for (const item of items) {
    const url = sanitizeZhihuUrl(item.url);
    if (!url) {
      report.rejected.untrustedUrl++;
      continue;
    }
    // 只认 URL 里的 /question/{qid}/answer/{aid}；item.contentId 是带符号的内部编号，绝不当 answerId。
    const ref = parseZhihuRef(url);
    if (!ref.questionId || !ref.answerId) {
      report.rejected.notAnswer++;
      continue;
    }
    if (topic.questionId ? ref.questionId !== topic.questionId : normalizeTitle(item.title) !== normalizeTitle(topic.title)) {
      report.rejected.otherQuestion++;
      continue;
    }
    if (item.voteUpCount === null) {
      report.rejected.missingVotes++;
      continue;
    }
    const text = plainText(item.contentText);
    if (!text || charLength(text) < MIN_EXCERPT_CHARS) {
      report.rejected.shortExcerpt++;
      continue;
    }
    parsed.push({
      questionId: ref.questionId,
      answerId: ref.answerId,
      questionTitle: stripZhihuTitleSuffix(plainText(item.title) ?? topic.title),
      url,
      voteUpCount: item.voteUpCount,
      authorName: item.authorName,
      authorHeadline: item.authorHeadline,
      excerpt: truncate(text, EXCERPT_MAX_CHARS),
      createTime: item.createTime,
    });
  }

  // 经典问题没有已知 ID：同标题可能对应多个问题，取回答最多的一组。
  let pool = parsed;
  if (!topic.questionId && parsed.length) {
    const groups = new Map<string, CandidateAnswer[]>();
    for (const a of parsed) groups.set(a.questionId, [...(groups.get(a.questionId) ?? []), a]);
    const best = [...groups.values()].sort((x, y) => y.length - x.length)[0] ?? [];
    report.rejected.otherQuestion += parsed.length - best.length;
    pool = best;
  }

  const out: CandidateAnswer[] = [];
  const seenIds = new Set<string>();
  const seenText = new Set<string>();
  for (const a of [...pool].sort((x, y) => y.voteUpCount - x.voteUpCount)) {
    const fingerprint = a.excerpt.replace(/\s+/g, '').slice(0, 60);
    if (seenIds.has(a.answerId) || seenText.has(fingerprint)) {
      report.rejected.duplicate++;
      continue;
    }
    seenIds.add(a.answerId);
    seenText.add(fingerprint);
    out.push(a);
  }
  return out;
}

/** 同题配对：所有满足规则的 (高, 低) 组合，按高赞降序、差距从大到小，最多 maxPairs 组。 */
export function pairAnswers(answers: CandidateAnswer[], maxPairs: number, report: BuildReport = emptyReport()): [CandidateAnswer, CandidateAnswer][] {
  const sorted = [...answers].sort((x, y) => y.voteUpCount - x.voteUpCount);
  const pairs: [CandidateAnswer, CandidateAnswer][] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const hi = sorted[i]!;
      const lo = sorted[j]!;
      report.candidatePairs++;
      if (hi.questionId !== lo.questionId || hi.answerId === lo.answerId) continue;
      if (!passesVoteRule(hi.voteUpCount, lo.voteUpCount) || hi.voteUpCount === lo.voteUpCount) {
        report.rejected.voteGap++;
        continue;
      }
      pairs.push([hi, lo]);
    }
  }
  return pairs.slice(0, Math.max(0, maxPairs));
}

function option(optionId: 'A' | 'B', a: CandidateAnswer): GameOption {
  return {
    optionId,
    answerId: a.answerId,
    authorName: a.authorName,
    authorHeadline: a.authorHeadline,
    excerpt: a.excerpt,
    sourceUrl: a.url,
    voteUpCount: a.voteUpCount,
    createTime: a.createTime,
  };
}

/** 一组配对 → GameQuestion：随机决定 A/B 顺序，correctOptionId 指向高赞项。 */
export function toGameQuestion(pair: [CandidateAnswer, CandidateAnswer], capturedAt: string, random: () => number): GameQuestion {
  const [hi, lo] = pair;
  const highFirst = random() < 0.5;
  const [a, b] = highFirst ? [hi, lo] : [lo, hi];
  return {
    id: `qg_${hi.questionId}_${hi.answerId}_${lo.answerId}`,
    gameType: 'high-vote',
    questionId: hi.questionId,
    stem: hi.questionTitle,
    options: [option('A', a), option('B', b)],
    correctOptionId: highFirst ? 'A' : 'B',
    sourceRefs: [a.url, b.url],
    qualityStatus: 'valid',
    capturedAt,
  };
}

/** 选题：热榜问题（有问题 ID 的）最多占 hotShare，其余经典问题；按问题 ID / 标题去重。 */
export async function selectTopics(deps: BuildPackDeps, opts: BuildPackOptions): Promise<TopicCandidate[]> {
  const max = Math.max(0, Math.floor(opts.maxQuestions));
  let hot: TopicCandidate[] = [];
  if (deps.hotTopics) {
    try {
      hot = (await deps.hotTopics())
        .filter((t) => t.questionId)
        .map((t) => ({ title: t.title, questionId: t.questionId, source: 'hot' as const }));
    } catch {
      hot = []; // 热榜不可用时只用经典问题，不为此额外请求上游
    }
  }
  const hotMax = Math.floor(max * (opts.hotShare ?? 0.5));
  const seen = new Set<string>();
  const out: TopicCandidate[] = [];
  const add = (t: TopicCandidate) => {
    const key = t.questionId ? `q:${t.questionId}` : `t:${normalizeTitle(t.title)}`;
    if (seen.has(key) || out.length >= max) return;
    seen.add(key);
    out.push(t);
  };
  hot.slice(0, hotMax).forEach(add);
  classicCandidates(opts.classics).forEach(add);
  hot.slice(hotMax).forEach(add); // 经典不够时用剩余热榜补足
  return out;
}

function stopReason(err: unknown): BuildReport['stoppedEarly'] {
  if (err instanceof AppError && err.code === 'QUOTA_EXHAUSTED') return 'quota';
  if (err instanceof UpstreamError) {
    if (err.kind === 'rate_limit') return 'rate_limit';
    if (err.kind === 'auth') return 'auth';
    if (err.kind === 'not_configured') return 'not_configured';
  }
  return null;
}

export async function buildQuestionPack(deps: BuildPackDeps, opts: BuildPackOptions): Promise<StoredPack> {
  const report = emptyReport();
  const random = deps.random ?? Math.random;
  const maxPairs = opts.maxPairsPerQuestion ?? 2;
  const topics = await selectTopics(deps, opts);
  report.topics = topics.length;

  const perTopic: GameQuestion[][] = [];
  const captured: number[] = [];
  for (const topic of topics) {
    let items: ZhihuSearchItem[];
    try {
      deps.quota.consume({ resource: 'zhihuSearch' });
      items = await deps.zhihu.search({ query: topic.title, count: SEARCH_COUNT });
      report.searched++;
    } catch (err) {
      const stop = stopReason(err);
      if (stop) {
        report.stoppedEarly = stop;
        break;
      }
      report.failedSearches++;
      continue;
    }
    const at = deps.now();
    const answers = extractSameQuestionAnswers(topic, items, report);
    if (!answers.length) continue;
    report.matchedQuestions++;
    report.answers += answers.length;
    const pairs = pairAnswers(answers, maxPairs, report);
    if (!pairs.length) continue;
    captured.push(at);
    perTopic.push(pairs.map((p) => toGameQuestion(p, iso(at), random)));
  }

  // 交错排列：先每个问题的第一道，再第二道，避免同一问题连续出现。
  const questions: GameQuestion[] = [];
  for (let round = 0; questions.length < MAX_PACK_QUESTIONS; round++) {
    const batch = perTopic.map((qs) => qs[round]).filter((q): q is GameQuestion => q !== undefined);
    if (!batch.length) break;
    questions.push(...batch.slice(0, MAX_PACK_QUESTIONS - questions.length));
  }
  report.validPairs = questions.length;
  opts.onReport?.(report);

  const now = deps.now();
  const day = iso(now).slice(0, 10).replace(/-/g, '');
  return {
    packId: `pack_${day}_${randomBytes(4).toString('hex')}`,
    generatedAt: iso(now),
    // 题包整体的抓取时间取最早的一次搜索：题包里没有比它更旧的数据。
    capturedAt: iso(captured.length ? Math.min(...captured) : now),
    questions,
  };
}
