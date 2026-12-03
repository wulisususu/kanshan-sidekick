/** IPC 入参校验：渲染进程的数据一律视为不可信。 */
import { isLampList } from '../../../xieyao-stage/src/heart/logic';
import type { AskRequest, DecisionRequest, PlanRequest, SearchAngle } from '../shared/api/types';
import type { PanelOpenRequest, PrefsPatch } from '../shared/ipc';
import type { MemoryDraft } from '../shared/memory';
import type { PanelRoute } from '../shared/pet/animation';
import { TEXT_LIMIT } from '../shared/text/limit';
import { isZhihuUrl } from '../shared/zhihu/url';
import { DEFAULT_COMPANION, FOCUS_KEYWORDS_MAX, IDLE_CHOICES, WATCHED_FAVLISTS_MAX, type CompanionPrefs, type DiscoverMode, type DiscoverSeed, type LocalFavDraft, type NudgeFeedback } from '../shared/companion/types';

const isStr = (v: unknown, max = 4000): v is string => typeof v === 'string' && v.length <= max;
const ROUTES: PanelRoute[] = ['quick-ask', 'decision', 'daily-brief', 'playground', 'high-vote', 'memory', 'settings', 'favorites'];

export const isTaskId = (v: unknown): v is string => isStr(v, 200) && /^[\w:.-]+$/.test(v);

export function askRequest(v: unknown): AskRequest | null {
  const r = v as AskRequest;
  if (!r || !isStr(r.question, TEXT_LIMIT * 2)) return null;
  if (r.conversationId !== null && !isStr(r.conversationId, 200)) return null;
  if (!['pet', 'panel', 'handoff'].includes(r.sourceContext)) return null;
  return { question: r.question, conversationId: r.conversationId, sourceContext: r.sourceContext };
}

function angles(v: unknown): SearchAngle[] | null {
  if (!Array.isArray(v) || v.length < 2 || v.length > 3) return null;
  const out: SearchAngle[] = [];
  for (const a of v) {
    if (!a || !isStr(a.angleId, 50) || !isStr(a.query, 200) || !a.query.trim()) return null;
    out.push({ angleId: a.angleId, query: a.query.trim() });
  }
  return out;
}

const CONTEXTS = ['panel', 'pet', 'hot-topic', 'high-vote'] as const;

function sourceRef(v: unknown): PlanRequest['sourceRef'] | undefined {
  if (v === null) return null;
  if (typeof v !== 'object' || v === null) return undefined;
  const r = v as { questionId?: unknown; url?: unknown };
  const questionId = r.questionId === null || r.questionId === undefined ? null : isStr(r.questionId, 40) ? r.questionId : undefined;
  const url = r.url === null || r.url === undefined ? null : isZhihuUrl(r.url) ? (r.url as string) : undefined;
  if (questionId === undefined || url === undefined) return undefined;
  return { questionId, url };
}

export function planRequest(v: unknown): PlanRequest | null {
  const r = v as PlanRequest;
  if (!r || !isStr(r.question, TEXT_LIMIT * 2) || !CONTEXTS.includes(r.sourceContext as never)) return null;
  const ref = sourceRef(r.sourceRef);
  if (ref === undefined) return null;
  return { question: r.question, sourceContext: r.sourceContext, sourceRef: ref };
}

export function decisionRequest(v: unknown): DecisionRequest | null {
  const r = v as DecisionRequest;
  if (!r || !isStr(r.question, TEXT_LIMIT * 2) || !isStr(r.planId, 200)) return null;
  const a = angles(r.angles);
  const ref = sourceRef(r.sourceRef);
  if (!a || ref === undefined || !CONTEXTS.includes(r.sourceContext as never)) return null;
  if (r.depth !== 'compact' && r.depth !== 'full') return null;
  if (r.parentTaskId !== null && !isTaskId(r.parentTaskId)) return null;
  return { question: r.question, planId: r.planId, angles: a, depth: r.depth, sourceContext: r.sourceContext, sourceRef: ref, parentTaskId: r.parentTaskId };
}

export function panelOpen(v: unknown): PanelOpenRequest | null {
  const r = v as PanelOpenRequest;
  if (!r || !ROUTES.includes(r.route)) return null;
  const out: PanelOpenRequest = { route: r.route };
  if (r.prefill && isStr(r.prefill.text, TEXT_LIMIT * 4) && typeof r.prefill.originalLength === 'number') {
    out.prefill = { text: r.prefill.text, originalLength: r.prefill.originalLength, exceedsLimit: !!r.prefill.exceedsLimit };
  }
  if (r.qaIntent === 'new-topic' || r.qaIntent === 'follow-up-current' || r.qaIntent === 'resume-conversation') out.qaIntent = r.qaIntent;
  if (r.conversationId && isStr(r.conversationId, 200)) out.conversationId = r.conversationId;
  if (r.taskId && isTaskId(r.taskId)) out.taskId = r.taskId;
  if (r.memoryId && isStr(r.memoryId, 80)) out.memoryId = r.memoryId;
  if (isNudgeId(r.nudgeId)) out.nudgeId = r.nudgeId;
  if (r.handoff && isStr(r.handoff.question, 500) && (r.handoff.sourceContext === 'hot-topic' || r.handoff.sourceContext === 'high-vote')) {
    out.handoff = {
      question: r.handoff.question,
      sourceContext: r.handoff.sourceContext,
      questionId: isStr(r.handoff.questionId, 40) ? r.handoff.questionId : null,
      url: isZhihuUrl(r.handoff.url) ? (r.handoff.url as string) : null,
    };
  }
  return out;
}

/** 只允许打开知乎官方 https 链接（接口规范 2.3）；实现在 shared，渲染进程也用同一份。 */
export { isZhihuUrl };

export function memoryDraft(v: unknown): MemoryDraft | null {
  const d = v as MemoryDraft;
  if (!d || !isStr(d.topic, 400)) return null;
  return {
    topic: d.topic,
    choice: isStr(d.choice, 2000) ? d.choice : '',
    concerns: isStr(d.concerns, 2000) ? d.concerns : '',
    nextStep: isStr(d.nextStep, 2000) ? d.nextStep : '',
    revisitAt: isStr(d.revisitAt, 20) ? d.revisitAt : null,
    sourceTaskId: isTaskId(d.sourceTaskId) ? d.sourceTaskId : null,
  };
}

const PREF_KEYS = new Set([
  'alwaysOnTop', 'launchAtLogin', 'animation', 'theme', 'outfit', 'wander', 'reminderBubbles', 'quickAskShortcut', 'selectionShortcutEnabled',
  'selectionShortcut', 'demoMode', 'useRealService', 'topics', 'panelSize', 'playedQuestionIds', 'highVoteBest', 'highVoteLeans', 'juggleBest', 'penaltyBest', 'hoopBest', 'hoopOneBest', 'laterCards', 'briefSeenAt', 'onboardedAt', 'briefOrder', 'islandLamps', 'companion',
]);

export function prefsPatch(v: unknown): PrefsPatch | null {
  if (!v || typeof v !== 'object') return null;
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (!PREF_KEYS.has(k)) return null;
    out[k] = val;
  }
  const p = out as PrefsPatch;
  if (p.animation !== undefined && !['normal', 'reduced', 'off'].includes(p.animation)) return null;
  if (p.theme !== undefined && !['default', 'winter'].includes(p.theme)) return null;
  if (p.outfit !== undefined && !['classic', 'aurora'].includes(p.outfit)) return null;
  if (p.briefOrder !== undefined && !['interest', 'original'].includes(p.briefOrder)) return null;
  if (p.useRealService !== undefined && typeof p.useRealService !== 'boolean') return null;
  if (p.juggleBest !== undefined && (!Number.isInteger(p.juggleBest) || p.juggleBest < 0 || p.juggleBest > 1_000_000)) return null;
  if (p.penaltyBest !== undefined && (!Number.isInteger(p.penaltyBest) || p.penaltyBest < 0 || p.penaltyBest > 5)) return null;
  if (p.hoopBest !== undefined && (!Number.isInteger(p.hoopBest) || p.hoopBest < 0 || p.hoopBest > 1_000_000)) return null;
  if (p.hoopOneBest !== undefined && (!Number.isInteger(p.hoopOneBest) || p.hoopOneBest < 0 || p.hoopOneBest > 1_000_000)) return null;
  if (p.onboardedAt !== undefined && p.onboardedAt !== null && !isStr(p.onboardedAt, 40)) return null;
  if (p.islandLamps !== undefined && !isLampList(p.islandLamps)) return null;
  if (p.companion !== undefined && !isCompanionPrefs(p.companion)) return null;
  if (p.topics !== undefined && p.topics && Array.isArray(p.topics.followed) && (p.topics.followed.length > 20 || p.topics.followed.some((x: unknown) => typeof x !== 'string' || x.length > 40))) return null;
  if (p.highVoteLeans !== undefined) {
    const m = p.highVoteLeans as unknown;
    if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
    const entries = Object.entries(m as Record<string, unknown>);
    if (entries.length > 600 || entries.some(([k, v]) => !isStr(k, 80) || !k || (v !== 'A' && v !== 'B'))) return null;
  }
  if (p.quickAskShortcut !== undefined && p.quickAskShortcut !== null && !isStr(p.quickAskShortcut, 60)) return null;
  if (p.playedQuestionIds !== undefined && (!Array.isArray(p.playedQuestionIds) || p.playedQuestionIds.length > 2000)) return null;
  if (p.topics !== undefined) {
    const t = p.topics;
    if (!t || !Array.isArray(t.followed) || !Array.isArray(t.customKeywords) || t.customKeywords.length > 30) return null;
    if (!t.customKeywords.every((k) => isStr(k, 20))) return null;
  }
  return p;
}

/**
 * 绑定入口地址（服务端返回、由主进程用系统浏览器打开）：只接受 https（开发 / 测试允许本机回环 http）、
 * 路径以 /api/v1/zhihu/oauth/begin 结尾、query 只有一次性 k。其他地址一律不打开。
 */
export function isBindOpenUrl(v: unknown): v is string {
  if (!isStr(v, 1000)) return false;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return false;
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) return false;
  if (u.username || u.password || u.hash) return false;
  if (!u.pathname.endsWith('/api/v1/zhihu/oauth/begin')) return false;
  const keys = [...u.searchParams.keys()];
  return keys.length === 1 && keys[0] === 'k' && /^[A-Za-z0-9_-]{20,64}$/.test(u.searchParams.get('k') ?? '');
}

export const isAttemptId = (v: unknown): v is string => isStr(v, 80) && /^zat_[A-Za-z0-9_-]{8,64}$/.test(v);
export const isFavlistId = (v: unknown): v is string => isStr(v, 20) && /^[0-9]{1,20}$/.test(v);
export const isOffset = (v: unknown): v is string | null => v === null || (isStr(v, 19) && /^[0-9]{1,19}$/.test(v));

// ---------- 主动式收藏陪伴 ----------

const isHour = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 23;
const keyword = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && Array.from(v).length <= 12;

/** 设置页写入的陪伴偏好：整份校验，任何一项不合格就拒绝。 */
export function isCompanionPrefs(v: unknown): v is CompanionPrefs {
  const c = v as CompanionPrefs;
  if (!c || typeof c !== 'object') return false;
  const keys = Object.keys(c);
  if (keys.length !== Object.keys(DEFAULT_COMPANION).length || keys.some((k) => !(k in DEFAULT_COMPANION))) return false;
  return (
    typeof c.enabled === 'boolean' &&
    [0, 1, 2, 3].includes(c.dailyLimit) &&
    isHour(c.quietStartHour) &&
    isHour(c.quietEndHour) &&
    (IDLE_CHOICES as readonly number[]).includes(c.idleMinutes) &&
    typeof c.monitorUpdates === 'boolean' &&
    typeof c.recommendSimilar === 'boolean' &&
    Array.isArray(c.watchedFavlistIds) &&
    c.watchedFavlistIds.length <= WATCHED_FAVLISTS_MAX &&
    c.watchedFavlistIds.every((id) => isFavlistId(id)) &&
    Array.isArray(c.focusKeywords) &&
    c.focusKeywords.length <= FOCUS_KEYWORDS_MAX &&
    c.focusKeywords.every(keyword)
  );
}

/** 读回偏好文件时的宽松修复：坏字段回到默认值，不因为一项坏数据丢掉整份设置。 */
export function sanitizeCompanion(v: unknown): CompanionPrefs {
  const c = (v && typeof v === 'object' ? v : {}) as Partial<CompanionPrefs>;
  const d = DEFAULT_COMPANION;
  return {
    enabled: typeof c.enabled === 'boolean' ? c.enabled : d.enabled,
    dailyLimit: [0, 1, 2, 3].includes(c.dailyLimit as number) ? (c.dailyLimit as CompanionPrefs['dailyLimit']) : d.dailyLimit,
    quietStartHour: isHour(c.quietStartHour) ? c.quietStartHour : d.quietStartHour,
    quietEndHour: isHour(c.quietEndHour) ? c.quietEndHour : d.quietEndHour,
    idleMinutes: (IDLE_CHOICES as readonly number[]).includes(c.idleMinutes as number) ? (c.idleMinutes as CompanionPrefs['idleMinutes']) : d.idleMinutes,
    monitorUpdates: typeof c.monitorUpdates === 'boolean' ? c.monitorUpdates : d.monitorUpdates,
    recommendSimilar: typeof c.recommendSimilar === 'boolean' ? c.recommendSimilar : d.recommendSimilar,
    watchedFavlistIds: Array.isArray(c.watchedFavlistIds) ? c.watchedFavlistIds.filter((id) => isFavlistId(id)).slice(0, WATCHED_FAVLISTS_MAX) : [],
    focusKeywords: Array.isArray(c.focusKeywords) ? c.focusKeywords.filter(keyword).slice(0, FOCUS_KEYWORDS_MAX) : [],
  };
}

export const isNudgeId = (v: unknown): v is string => isStr(v, 60) && /^nudge_[A-Za-z0-9]{6,40}$/.test(v);
export const isFeedback = (v: unknown): v is NudgeFeedback => v === 'chat' || v === 'later' || v === 'open' || v === 'expired';
export const isDiscoverMode = (v: unknown): v is DiscoverMode => v === 'proactive' || v === 'chat-recall';

const optCount = (v: unknown): number | null | undefined => (v === undefined || v === null ? null : Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1e12 ? (v as number) : undefined);

/** 收进看山本地收藏：url 可空（主题收藏），有就必须是知乎 https 链接。 */
export function localFavDraft(v: unknown): LocalFavDraft | null {
  const d = v as LocalFavDraft;
  if (!d || typeof d !== 'object' || !isStr(d.title, 400) || !d.title.trim()) return null;
  if (!isStr(d.url, 2000) || (d.url !== '' && !isZhihuUrl(d.url))) return null;
  const like = optCount(d.likeCount);
  const comment = optCount(d.commentCount);
  if (like === undefined || comment === undefined) return null;
  if (d.summary != null && !isStr(d.summary, 2000)) return null;
  if (d.authorName != null && !isStr(d.authorName, 200)) return null;
  if (d.note !== undefined && !isStr(d.note, 400)) return null;
  if (d.tags !== undefined && (!Array.isArray(d.tags) || d.tags.length > 8 || !d.tags.every((t) => isStr(t, 40)))) return null;
  const types = ['answer', 'article', 'zvideo', 'pin', 'question', 'unknown'];
  return {
    title: d.title,
    url: d.url,
    summary: d.summary ?? null,
    authorName: d.authorName ?? null,
    likeCount: like,
    commentCount: comment,
    ...(d.contentType && types.includes(d.contentType) ? { contentType: d.contentType } : {}),
    ...(d.note ? { note: d.note } : {}),
    ...(d.tags ? { tags: d.tags } : {}),
  };
}

/** 相似发现的种子：1–3 条，只有标题 / 摘要 / 链接。 */
export function discoverSeeds(v: unknown): DiscoverSeed[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > 3) return null;
  const out: DiscoverSeed[] = [];
  for (const s of v as DiscoverSeed[]) {
    if (!s || !isStr(s.title, 400) || !s.title.trim() || !isStr(s.url, 2000) || (s.url !== '' && !isZhihuUrl(s.url))) return null;
    if (s.summary !== undefined && !isStr(s.summary, 2000)) return null;
    if (s.favlistTitle !== undefined && !isStr(s.favlistTitle, 200)) return null;
    out.push({ title: s.title, url: s.url, ...(s.summary ? { summary: s.summary } : {}), ...(s.favlistTitle ? { favlistTitle: s.favlistTitle } : {}) });
  }
  return out;
}
