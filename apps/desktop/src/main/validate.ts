/** IPC 入参校验：渲染进程的数据一律视为不可信。 */
import type { AskRequest, DecisionRequest, PlanRequest, SearchAngle } from '../shared/api/types';
import type { PanelOpenRequest, PrefsPatch } from '../shared/ipc';
import type { MemoryDraft } from '../shared/memory';
import type { PanelRoute } from '../shared/pet/animation';
import { TEXT_LIMIT } from '../shared/text/limit';

const isStr = (v: unknown, max = 4000): v is string => typeof v === 'string' && v.length <= max;
const ROUTES: PanelRoute[] = ['quick-ask', 'decision', 'daily-brief', 'playground', 'high-vote', 'memory', 'settings'];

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
  if (r.taskId && isTaskId(r.taskId)) out.taskId = r.taskId;
  if (r.memoryId && isStr(r.memoryId, 80)) out.memoryId = r.memoryId;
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

/** 只允许打开知乎官方 https 链接（接口规范 2.3）。 */
export function isZhihuUrl(v: unknown): boolean {
  if (!isStr(v, 2000)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && (u.hostname === 'zhihu.com' || u.hostname.endsWith('.zhihu.com'));
  } catch {
    return false;
  }
}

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
  'selectionShortcut', 'demoMode', 'topics', 'panelSize', 'playedQuestionIds', 'highVoteBest', 'highVoteLeans', 'juggleBest', 'laterCards', 'briefSeenAt', 'briefOrder',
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
