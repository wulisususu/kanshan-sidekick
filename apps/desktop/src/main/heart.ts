/**
 * 同路人小屋 · 心事剧场的数据（V5.0 模块 1 第 2 幕）。
 *
 * - 危机护栏在这里再拦一次（小岛页面已先拦）：命中高危表达直接返回 crisis，不调任何接口；
 * - 复用决策台的检索和证据链路（plan → decide(compact) → 轮询快照里的 evidence），
 *   拿到足够的第一人称经历回答后就取消这次分析（只要证据，不要报告），不新增端点、不改 OpenAPI 契约；
 *   这次任务不进 TaskRuntime（不出进度气泡、不进任何历史），心情补充句只出现在这一次请求里，不写任何存储。
 * - 有多少合适的回答就返回多少，检索失败时返回原因。
 */
import type { TaskError, ZhihuEvidence } from '../shared/api/types';
import { isTerminal } from '../shared/api/types';
import { cleanZhihuEmoji } from '../shared/zhihu/emoji';
import { isZhihuUrl } from '../shared/zhihu/url';
import type { ApiClient } from './api/client';
import {
  cleanNote, detectCrisis, extractFollowup, isFirstPerson, isHeavy, isMood, searchQuery,
  type HeartStoriesResult, type HeartStory,
} from '../../../xieyao-stage/src/heart/logic';

export interface HeartDeps {
  client: ApiClient;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** 最多等多久证据（毫秒） */
  timeoutMs?: number;
  pollMs?: number;
}

const EXCERPT_MAX = 240;

/** 摘录截短：尽量停在句号上，不在半句话中间断 */
function trimExcerpt(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= EXCERPT_MAX) return t;
  const cut = t.slice(0, EXCERPT_MAX);
  const end = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'));
  return end > 80 ? cut.slice(0, end + 1) : `${cut}…`;
}

/** 证据 → 人物卡：只要第一人称、不沉重的回答；同一位作者 / 同一条回答只留一张 */
export function pickStories(evidence: ZhihuEvidence[], limit = 3): HeartStory[] {
  const seenAuthor = new Set<string>();
  const seenAnswer = new Set<string>();
  const out: HeartStory[] = [];
  const ranked = [...evidence].sort((a, b) => (b.voteUpCount ?? 0) - (a.voteUpCount ?? 0));
  for (const e of ranked) {
    if (out.length >= limit) break;
    if (e.sourceType !== 'answer' || !e.excerpt || !isZhihuUrl(e.url)) continue;
    // 知乎方括号表情码（[红心][捂脸]…）先换成 Unicode 表情，摘录和评论里都不留爬虫味
    const text = cleanZhihuEmoji(e.excerpt).trim();
    if (text.length < 30 || !isFirstPerson(text) || isHeavy(text) || detectCrisis(text)) continue;
    const author = e.authorName?.trim() || null;
    if (author && seenAuthor.has(author)) continue;
    const ans = e.answerId ?? e.url;
    if (seenAnswer.has(ans)) continue;
    if (author) seenAuthor.add(author);
    seenAnswer.add(ans);
    // 经历和后续分开放：卡片（第 2 幕）只给经历，后续留到第 3 幕「后来呢」
    const { story, followup } = extractFollowup(text);
    const cmt = e.featuredComments
      .map((c) => ({ ...c, content: cleanZhihuEmoji(c.content ?? '').trim() }))
      .find((c) => c.content && c.content.length <= 80 && !isHeavy(c.content) && !detectCrisis(c.content));
    out.push({
      id: e.evidenceId,
      authorName: author,
      authorHeadline: e.authorHeadline?.trim() || null,
      authorBadgeText: e.authorBadgeText?.trim() || null,
      questionTitle: e.questionTitle?.trim() || '一条知乎回答',
      excerpt: trimExcerpt(story),
      followup: followup ? trimExcerpt(followup) : null,
      url: e.url,
      questionUrl: e.questionId ? `https://www.zhihu.com/question/${encodeURIComponent(e.questionId)}` : null,
      voteUpCount: e.voteUpCount,
      comment: cmt ? { authorName: cmt.authorName, content: cmt.content } : null,
      createTime: e.createTime,
      editTime: e.editTime,
    });
  }
  return out;
}

const ERROR_MESSAGES: Partial<Record<string, string>> = {
  QUOTA_EXHAUSTED: '今天的检索额度用完了',
  RATE_LIMITED: '请求有点多，请稍等一会儿再试',
  NETWORK_ERROR: '暂时连不上看山服务',
  UPSTREAM_UNAVAILABLE: '知乎检索服务暂不可用',
  ACCESS_CODE_REQUIRED: '看山服务暂不可用',
  TIMEOUT: '找得有点久，检索超时了',
};
const retrievalError = (code: string, retryable: boolean): HeartStoriesResult => ({
  ok: false,
  reason: 'error',
  message: ERROR_MESSAGES[code] ?? '暂时无法检索知乎回答',
  retryable,
});

export async function heartStories(rawMood: unknown, rawNote: unknown, deps: HeartDeps): Promise<HeartStoriesResult> {
  if (!isMood(rawMood)) return { ok: false, reason: 'error', message: '没认出这个心情', retryable: false };
  const mood = rawMood;
  const note = cleanNote(rawNote);
  if (detectCrisis(note)) return { ok: false, reason: 'crisis' };
  const { client } = deps;
  if (client.mode !== 'http') return retrievalError('UPSTREAM_UNAVAILABLE', false);

  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? 30_000;
  const pollMs = deps.pollMs ?? 1_500;
  const question = searchQuery(mood, note);

  const plan = await client.plan({ question, sourceContext: 'panel', sourceRef: null });
  if (!plan.ok) return retrievalError(plan.error.code, plan.error.retryable);
  const created = await client.decide({
    question, planId: plan.data.planId, angles: plan.data.angles, depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null,
  });
  if (!created.ok) return retrievalError(created.error.code, created.error.retryable);

  const taskId = created.data.taskId;
  const deadline = now() + timeoutMs;
  let stories: HeartStory[] = [];
  let finished = false;
  let searchComplete = false;
  let error: TaskError | null = null;
  for (;;) {
    const snap = await client.getTask(taskId);
    if (snap.ok) {
      const found = pickStories(snap.data.evidence);
      if (found.length >= stories.length) stories = found;
      finished = isTerminal(snap.data.status);
      error = snap.data.error;
      // 证据阶段一结束或已找到三条合适的回答就停，不等模型写报告。
      searchComplete = snap.data.evidenceComplete === true ||
        (snap.data.evidence.length > 0 && /analy|report|verify/i.test(snap.data.stage ?? ''));
      if (finished || searchComplete || stories.length >= 3) break;
    } else {
      error = snap.error;
      if (!error.retryable) break;
    }
    if (now() >= deadline) break;
    await sleep(pollMs);
  }
  // 只要证据：分析还在跑就取消，不白占额度（失败也无所谓）
  if (!finished) void client.cancel(taskId).catch(() => undefined);

  if (stories.length > 0) return { ok: true, stories, source: 'live' };
  if (error) return retrievalError(error.code, error.retryable);
  if (!finished && !searchComplete) return retrievalError('TIMEOUT', true);
  return { ok: true, stories, source: 'live' };
}
