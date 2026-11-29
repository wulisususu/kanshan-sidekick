/**
 * 同路人小屋 · 心事剧场的数据（V5.0 模块 1 第 2 幕）。
 *
 * - 危机护栏在这里再拦一次（小岛页面已先拦）：命中高危表达直接返回 crisis，不调任何接口；
 * - Mock / 演示：6 种心情的示意剧本（卡片标［示意］）；
 * - Live：复用现有决策台的检索 / 证据链路（plan → decide(compact) → 轮询快照里的 evidence），
 *   拿到足够的第一人称经历回答后就取消这次分析（只要证据，不要报告），不新增端点、不改 OpenAPI 契约；
 *   这次任务不进 TaskRuntime（不出进度气泡、不进任何历史），心情补充句只出现在这一次请求里，不写任何存储。
 * - 超时 / 额度用完 / 结果不足：优雅降级并明确告知（真实结果不足两扇窗时补示意剧本，并说清楚）。
 */
import type { ApiErrorCode, ZhihuEvidence } from '../shared/api/types';
import { isTerminal } from '../shared/api/types';
import { cleanZhihuEmoji } from '../shared/zhihu/emoji';
import type { ApiClient } from './api/client';
import {
  cleanNote, detectCrisis, extractFollowup, isFirstPerson, isHeavy, isMood, searchQuery,
  type HeartStoriesResult, type HeartStory, type MoodId,
} from '../../../xieyao-stage/src/heart/logic';
import { sampleStories } from '../../../xieyao-stage/src/heart/samples';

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
    if (e.sourceType !== 'answer' || !e.excerpt) continue;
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
      sample: false,
    });
  }
  return out;
}

const FALLBACK: Partial<Record<ApiErrorCode | 'TIMEOUT' | 'EMPTY', string>> = {
  QUOTA_EXHAUSTED: '今天真实检索的额度用完了，先给你看几扇示意的窗（标了［示意］，不是真实知友）。',
  RATE_LIMITED: '找的人有点多，真实检索要等一会儿。先给你看几扇示意的窗（标了［示意］）。',
  NETWORK_ERROR: '真实服务这会儿没接上，先给你看几扇示意的窗（标了［示意］，不是真实知友）。',
  UPSTREAM_UNAVAILABLE: '知乎那边暂时没回应，先给你看几扇示意的窗（标了［示意］）。',
  ACCESS_CODE_REQUIRED: '看山服务正在维护，先给你看几扇示意的窗（标了［示意］）。',
  TIMEOUT: '找得有点久，看山先回来了。先给你看几扇示意的窗（标了［示意］，不是真实知友）。',
  EMPTY: '这会儿没找到合适的真实回答。先给你看几扇示意的窗（标了［示意］，不是真实知友）。',
};
const fallback = (mood: MoodId, why: keyof typeof FALLBACK): HeartStoriesResult => ({
  ok: true,
  stories: sampleStories(mood),
  source: 'sample',
  notice: FALLBACK[why] ?? '真实服务暂时不可用，先给你看几扇示意的窗（标了［示意］）。',
});

export async function heartStories(rawMood: unknown, rawNote: unknown, deps: HeartDeps): Promise<HeartStoriesResult> {
  if (!isMood(rawMood)) return { ok: false, reason: 'error', message: '没认出这个心情' };
  const mood = rawMood;
  const note = cleanNote(rawNote);
  if (detectCrisis(note)) return { ok: false, reason: 'crisis' };
  const { client } = deps;
  if (client.mode === 'mock') return { ok: true, stories: sampleStories(mood), source: 'sample', notice: null };

  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? 30_000;
  const pollMs = deps.pollMs ?? 1_500;
  const question = searchQuery(mood, note);

  const plan = await client.plan({ question, sourceContext: 'panel', sourceRef: null });
  if (!plan.ok) return fallback(mood, plan.error.code);
  const created = await client.decide({
    question, planId: plan.data.planId, angles: plan.data.angles, depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null,
  });
  if (!created.ok) return fallback(mood, created.error.code);

  const taskId = created.data.taskId;
  const deadline = now() + timeoutMs;
  let evidence: ZhihuEvidence[] = [];
  let finished = false;
  for (;;) {
    const snap = await client.getTask(taskId);
    if (snap.ok) {
      evidence = snap.data.evidence;
      finished = isTerminal(snap.data.status);
      // 证据阶段一结束（或者已经够挑出 3 扇窗）就停：不等模型写报告
      if (finished || pickStories(evidence).length >= 3 || (snap.data.stage && /analy|report|verify/i.test(snap.data.stage) && evidence.length > 0)) break;
    }
    if (now() >= deadline) break;
    await sleep(pollMs);
  }
  // 只要证据：分析还在跑就取消，不白占额度（失败也无所谓）
  if (!finished) void client.cancel(taskId).catch(() => undefined);

  const stories = pickStories(evidence);
  if (stories.length >= 2) return { ok: true, stories, source: 'live', notice: null };
  if (stories.length === 1) {
    return { ok: true, stories: [...stories, ...sampleStories(mood).slice(0, 1)], source: 'live', notice: '真实回答里只找到 1 扇合适的窗，旁边那扇是标了［示意］的示意剧本。' };
  }
  return fallback(mood, now() >= deadline ? 'TIMEOUT' : 'EMPTY');
}
