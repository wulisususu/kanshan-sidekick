/**
 * 任务状态模型（INTERACTION_MAP 第 9 节；接口规范 API-10/11/12）。
 * Task Lifecycle 来自服务端；Stream / Result 由前端计算。纯函数，主进程与渲染进程共用。
 */
import type {
  AnswerProvider,
  AnswerStatus,
  DataMode,
  DecisionDepth,
  DecisionReport,
  DecisionSourceContext,
  SearchAngle,
  SourceCard,
  SourceStatus,
  TaskError,
  TaskEventEnvelope,
  TaskKind,
  TaskSnapshot,
  TaskStatus,
  ZhihuEvidence,
} from '../api/types';
import { isTerminal } from '../api/types';

export type StreamState = 'connected' | 'reconnecting' | 'disconnected';
export type ResultState = 'available' | 'unavailable' | 'unknown';

export interface TaskView {
  taskId: string;
  kind: TaskKind;
  question: string;
  conversationId: string | null;
  depth: DecisionDepth | null;
  parentTaskId: string | null;
  /** 决策任务从哪里发起（看山报 / 高赞 / 面板 / 桌宠）；决定报告页的标题和是否显示“记下我的倾向”。未知为 null。 */
  sourceContext: DecisionSourceContext | null;
  /** 决策任务对应的知乎原问题（看山报 / 高赞带入时的 sourceRef.url，已校验为知乎链接）；报告页「去知乎看原问题」用。 */
  sourceUrl: string | null;
  status: TaskStatus;
  /** 服务端 UI 阶段字符串，不代表任务状态。 */
  stage: string | null;
  stream: StreamState;
  result: ResultState;
  dataMode: DataMode;
  createdAt: string;
  updatedAt: string;
  /** 毫秒时间戳：最近一次从事件流收到任何数据（含 keep-alive）。 */
  lastDataAt: number;
  /** 毫秒时间戳：进入 analyzing 阶段的时间。 */
  analyzingSince: number | null;
  lastEventId: string | null;
  angles: SearchAngle[];
  searchProgress: { completed: number; total: number } | null;
  evidence: ZhihuEvidence[];
  report: DecisionReport | null;
  answer: string;
  sources: SourceCard[];
  answerProvider: AnswerProvider;
  answerStatus: AnswerStatus;
  sourceStatus: SourceStatus;
  error: TaskError | null;
  /** 决策任务的证据集是否完整（契约 V1.1）：true / false；null = 未知（旧服务没给），不等于 true。 */
  evidenceComplete: boolean | null;
  /** 最近一次快照查询返回 404，最新进度无法确认。 */
  notFound: boolean;
  /** 应用重启后从恢复记录里恢复的任务（可能在应用关闭期间已经结束）。 */
  restored?: boolean;
}

export interface NewTaskInput {
  taskId: string;
  kind: TaskKind;
  question: string;
  conversationId?: string | null;
  depth?: DecisionDepth | null;
  parentTaskId?: string | null;
  sourceContext?: DecisionSourceContext | null;
  sourceUrl?: string | null;
  createdAt: string;
  dataMode: DataMode;
  angles?: SearchAngle[];
  /** 继承自父任务的证据（深入分析时用于先行展示）。 */
  evidence?: ZhihuEvidence[];
  now: number;
}

export function createTaskView(input: NewTaskInput): TaskView {
  return {
    taskId: input.taskId,
    kind: input.kind,
    question: input.question,
    conversationId: input.conversationId ?? null,
    depth: input.depth ?? null,
    parentTaskId: input.parentTaskId ?? null,
    sourceContext: input.sourceContext ?? null,
    sourceUrl: input.sourceUrl ?? null,
    status: 'submitting',
    stage: null,
    stream: 'connected',
    result: 'unknown',
    dataMode: input.dataMode,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    lastDataAt: input.now,
    analyzingSince: null,
    lastEventId: null,
    angles: input.angles ?? [],
    searchProgress: null,
    evidence: input.evidence ?? [],
    report: null,
    answer: '',
    sources: [],
    answerProvider: null,
    answerStatus: input.kind === 'ask' ? 'running' : null,
    sourceStatus: input.kind === 'ask' ? 'pending' : null,
    error: null,
    evidenceComplete: null,
    notFound: false,
  };
}

export function deriveResult(status: TaskStatus, stream: StreamState): ResultState {
  if (status === 'succeeded') return 'available';
  if (status === 'failed' || status === 'cancelled') return 'unavailable';
  void stream;
  return 'unknown';
}

function finish(view: TaskView): TaskView {
  return { ...view, result: deriveResult(view.status, view.stream) };
}

function mergeEvidence(current: ZhihuEvidence[], items: ZhihuEvidence[]): ZhihuEvidence[] {
  const seen = new Set(current.map((e) => e.evidenceId));
  const out = current.slice();
  for (const item of items) {
    if (!seen.has(item.evidenceId)) {
      seen.add(item.evidenceId);
      out.push(item);
    }
  }
  return out;
}

const isStatus = (v: unknown): v is TaskStatus =>
  v === 'submitting' || v === 'running' || v === 'succeeded' || v === 'failed' || v === 'cancelled';

/**
 * 应用一条 SSE 事件。终态之后的迟到事件一律丢弃（INTERACTION_MAP 9.7），
 * 但仍记录游标，避免重连时重复回放。
 */
export function applyEvent(view: TaskView, env: TaskEventEnvelope, now: number): TaskView {
  if (env.taskId !== view.taskId) return view;
  const base: TaskView = { ...view, lastEventId: env.eventId, lastDataAt: now };
  if (isTerminal(view.status)) return base;
  const d = (env.data ?? {}) as Record<string, unknown>;
  const next: TaskView = { ...base, updatedAt: env.occurredAt };
  if (next.status === 'submitting') next.status = 'running';

  switch (env.type) {
    case 'task.status': {
      if (isStatus(d.status)) next.status = d.status;
      if (typeof d.stage === 'string') next.stage = d.stage;
      break;
    }
    case 'decision.plan': {
      if (Array.isArray(d.angles)) next.angles = d.angles as SearchAngle[];
      next.stage = next.stage ?? 'planning';
      break;
    }
    case 'search.progress': {
      if (typeof d.completed === 'number' && typeof d.total === 'number') {
        next.searchProgress = { completed: d.completed, total: d.total };
      }
      next.stage = 'searching';
      break;
    }
    case 'decision.evidence': {
      if (Array.isArray(d.items)) next.evidence = mergeEvidence(next.evidence, d.items as ZhihuEvidence[]);
      if (next.stage === 'searching' || next.stage === null) next.stage = 'evidence-ready';
      break;
    }
    case 'analysis.stage': {
      if (typeof d.stage === 'string') next.stage = d.stage;
      if (next.analyzingSince === null) next.analyzingSince = now;
      break;
    }
    case 'decision.report': {
      if (d.report && typeof d.report === 'object') next.report = d.report as DecisionReport;
      break;
    }
    case 'ask.answer.delta': {
      if (typeof d.text === 'string') next.answer = next.answer + d.text;
      break;
    }
    case 'ask.sources': {
      if (Array.isArray(d.sources)) next.sources = d.sources as SourceCard[];
      if (typeof d.sourceStatus === 'string') next.sourceStatus = d.sourceStatus as SourceStatus;
      break;
    }
    case 'ask.meta': {
      if ('answerProvider' in d) next.answerProvider = (d.answerProvider ?? null) as AnswerProvider;
      if ('answerStatus' in d) next.answerStatus = (d.answerStatus ?? null) as AnswerStatus;
      break;
    }
    case 'task.done': {
      next.status = isStatus(d.status) ? d.status : 'succeeded';
      if (typeof d.evidenceComplete === 'boolean') next.evidenceComplete = d.evidenceComplete;
      if (typeof d.finishedAt === 'string') next.updatedAt = d.finishedAt;
      if (next.kind === 'ask' && next.answerStatus === 'running') {
        next.answerStatus = next.status === 'succeeded' ? 'completed' : next.status === 'cancelled' ? 'cancelled' : 'failed';
      }
      break;
    }
    case 'task.error': {
      next.status = 'failed';
      if (typeof d.evidenceComplete === 'boolean') next.evidenceComplete = d.evidenceComplete;
      next.error = {
        code: typeof d.code === 'string' ? d.code : 'INTERNAL_ERROR',
        message: typeof d.message === 'string' ? d.message : '出错了',
        retryable: d.retryable === true,
      };
      if (next.kind === 'ask' && next.answerStatus === 'running') next.answerStatus = 'failed';
      break;
    }
    default:
      return base;
  }
  return finish(next);
}

/** 用 API-10 快照覆盖（重连、游标过期、重新打开面板时）。 */
export function applySnapshot(view: TaskView, snap: TaskSnapshot, now: number): TaskView {
  if (snap.taskId !== view.taskId) return view;
  if (view.status === 'cancelled') return view; // 用户已取消，不被快照复活
  const next: TaskView = {
    ...view,
    status: snap.status,
    stage: snap.stage,
    updatedAt: snap.updatedAt,
    evidence: mergeEvidence(view.evidence, snap.evidence ?? []),
    report: snap.report ?? view.report,
    answer: snap.answer ?? view.answer,
    sources: snap.sources?.length ? snap.sources : view.sources,
    answerProvider: snap.answerProvider ?? view.answerProvider,
    answerStatus: snap.answerStatus ?? view.answerStatus,
    sourceStatus: snap.sourceStatus ?? view.sourceStatus,
    error: snap.error ?? null,
    evidenceComplete: typeof snap.evidenceComplete === 'boolean' ? snap.evidenceComplete : view.evidenceComplete,
    // 快照已包含到这个事件：之后从这里续订，不会把快照里已有的回答正文再追加一遍。
    lastEventId: typeof snap.lastEventId === 'string' ? snap.lastEventId : view.lastEventId,
    notFound: false,
    lastDataAt: now,
  };
  return finish(next);
}

export function applyStream(view: TaskView, stream: StreamState): TaskView {
  if (view.stream === stream) return view;
  return finish({ ...view, stream });
}

/** 快照查询返回 404：只记录“无法确认”，不判定失败（接口规范 2.2）。 */
export function markNotFound(view: TaskView): TaskView {
  return { ...view, notFound: true, result: isTerminal(view.status) ? view.result : 'unknown' };
}

/** 用户点击取消（唯一的取消入口）。 */
export function markCancelled(view: TaskView, at: string): TaskView {
  if (isTerminal(view.status)) return view;
  return finish({
    ...view,
    status: 'cancelled',
    updatedAt: at,
    answerStatus: view.kind === 'ask' ? 'cancelled' : view.answerStatus,
  });
}

export type WaitHint = 'none' | 'slow' | 'analysis-slow' | 'long';

export const SLOW_NO_EVENT_MS = 30_000;
export const ANALYSIS_SLOW_MS = 40_000;
export const LONG_WAIT_MS = 180_000;

/** 等待提示只改文案，不改任何状态（INTERACTION_MAP 9.4）。 */
export function waitHint(view: TaskView, now: number): WaitHint {
  if (isTerminal(view.status)) return 'none';
  const created = Date.parse(view.createdAt);
  if (Number.isFinite(created) && now - created >= LONG_WAIT_MS) return 'long';
  if (now - view.lastDataAt >= SLOW_NO_EVENT_MS) return 'slow';
  if (view.analyzingSince !== null && now - view.analyzingSince >= ANALYSIS_SLOW_MS) return 'analysis-slow';
  return 'none';
}

export function isActive(view: TaskView): boolean {
  return !isTerminal(view.status);
}

/** 供桌宠动作映射使用（INTERACTION_MAP 9.6）。 */
export interface PetTaskSignal {
  working: boolean;
  reconnecting: boolean;
  /** 有任务连接已放弃且结果未知 → 警告气泡。 */
  unknownResult: boolean;
}

export function petTaskSignal(views: TaskView[]): PetTaskSignal {
  let working = false;
  let reconnecting = false;
  let unknownResult = false;
  for (const v of views) {
    if (isTerminal(v.status)) continue;
    if (v.stream === 'disconnected') {
      unknownResult = true;
      continue;
    }
    working = true;
    if (v.stream === 'reconnecting') reconnecting = true;
  }
  return { working, reconnecting, unknownResult };
}

/**
 * 决策任务的数据来源标签（接口规范 0.6：live = 本次从真实上游取得，cache = 缓存，须带真实快照时间）。
 * 任务创建时只知道是真实服务（meta.dataMode=live）；证据可能来自服务端的搜索缓存（同一检索词 6 小时内复用），
 * 深入分析的证据则全部复用父任务。证据的 capturedAt 是真实抓取时间：早于本任务创建时间的证据不是这次实时抓取的，
 * 只要有一条就显示“缓存”和最早的抓取时间；否则显示“实时”和最新的抓取时间。没有证据时不显示时间标签。
 */
export function evidenceDataTag(view: Pick<TaskView, 'dataMode' | 'createdAt' | 'evidence'>): { mode: DataMode; at: string | null } | null {
  if (view.dataMode === 'mock') return { mode: 'mock', at: null };
  const times = view.evidence.map((e) => Date.parse(e.capturedAt)).filter((t) => Number.isFinite(t));
  if (!times.length) return null;
  const created = Date.parse(view.createdAt);
  const oldest = Math.min(...times);
  if (view.dataMode === 'cache' || (Number.isFinite(created) && oldest < created)) return { mode: 'cache', at: new Date(oldest).toISOString() };
  return { mode: 'live', at: new Date(Math.max(...times)).toISOString() };
}
