/**
 * 前端自建 Mock Adapter（接口规范第 10 节场景）。所有响应 meta.dataMode = 'mock'。
 * 共享 Mock 由队长提供后替换本文件的数据来源，接口形状不变。
 */
import type {
  ApiErrorBody,
  ApiResult,
  AskRequest,
  BriefData,
  CancelResult,
  DecisionDepth,
  DecisionPlan,
  DecisionRequest,
  GamePack,
  PlanRequest,
  SessionData,
  TaskCreated,
  TaskEventEnvelope,
  TaskEventType,
  TaskKind,
  TaskSnapshot,
  UsageData,
} from '../../shared/api/types';
import { MOCK_ANGLES, MOCK_ANSWER_CHUNKS, MOCK_EVIDENCE, MOCK_PACK, MOCK_SOURCES, MOCK_TOPICS, mockReport } from '../../shared/mock/fixtures';
import { resolveProfile, type MockProfile } from '../../shared/mock/scenarios';
import { applyEvent, createTaskView, type TaskView } from '../../shared/task/model';
import type { ApiClient, EventStreamHandlers, StreamEnd } from './client';
import { networkError } from './client';

interface ScriptedEvent {
  at: number; // 相对任务创建的毫秒
  type: TaskEventType;
  data: unknown;
}

interface MockTask {
  taskId: string;
  kind: TaskKind;
  question: string;
  createdAt: number;
  events: TaskEventEnvelope[];
  times: number[];
  cancelledAt: number | null;
  connections: number;
  profile: MockProfile;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

const iso = (ms: number) => new Date(ms).toISOString();

export interface MockClientOptions {
  scenario: () => string | null;
  /** 测试用：压缩时间轴。 */
  timeScale?: number;
  now?: () => number;
}

export class MockApiClient implements ApiClient {
  readonly mode = 'mock' as const;
  private readonly tasks = new Map<string, MockTask>();
  private seq = 0;

  constructor(private readonly opts: MockClientOptions) {}

  private get profile(): MockProfile {
    return resolveProfile(this.opts.scenario());
  }
  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }
  private scale(ms: number): number {
    return Math.round(ms * (this.opts.timeScale ?? 1));
  }
  private ok<T>(data: T): ApiResult<T> {
    return { ok: true, data, meta: { requestId: `mock_${++this.seq}`, dataMode: 'mock', servedAt: iso(this.now()) } };
  }
  private fail<T>(status: number, error: ApiErrorBody): ApiResult<T> {
    return { ok: false, error, status };
  }
  private async latency(ms = 250): Promise<void> {
    await new Promise((r) => setTimeout(r, this.scale(ms)));
  }

  async ensureSession(): Promise<ApiResult<SessionData>> {
    return this.ok({
      sessionToken: 'mock-session',
      expiresAt: iso(this.now() + 2 * 3600_000),
      features: { dailyBrief: true, highVote: true, quickAsk: true, decision: true, oauth: false },
    });
  }

  async usage(): Promise<ApiResult<UsageData>> {
    const exhausted = this.profile.service === 'quota-exhausted';
    return this.ok({
      day: iso(this.now()).slice(0, 10),
      timeZone: 'Asia/Shanghai',
      resources: [
        { key: 'zhihuDirect', limit: 100, used: exhausted ? 100 : 32, remaining: exhausted ? 0 : 68, scope: 'global' },
        { key: 'zhihuDirectDevice', limit: 5, used: exhausted ? 5 : 1, remaining: exhausted ? 0 : 4, scope: 'device' },
      ],
      degraded: this.profile.ask === 'quota-fallback',
    });
  }

  async brief(limit: number): Promise<ApiResult<BriefData>> {
    await this.latency(400);
    const p = this.profile.brief;
    if (p === 'unavailable') return this.fail(503, { code: 'BRIEF_UNAVAILABLE', message: '热榜暂时拿不到，也没有缓存', retryable: true });
    const items = p === 'empty' ? [] : MOCK_TOPICS.slice(0, Math.min(30, limit));
    const r = this.ok<BriefData>({ items, total: items.length, stale: p === 'stale', fetchedAt: p === 'stale' ? '2026-11-14T01:30:00Z' : '2026-11-14T05:50:00Z' });
    return r;
  }

  async pack(limit: number): Promise<ApiResult<GamePack>> {
    await this.latency(300);
    if (this.profile.game === 'empty') return this.ok({ packId: null, generatedAt: null, capturedAt: null, questions: [] });
    return this.ok({ ...MOCK_PACK, questions: MOCK_PACK.questions.slice(0, Math.min(50, limit)) });
  }

  async plan(req: PlanRequest): Promise<ApiResult<DecisionPlan>> {
    await this.latency(600);
    const question = req.question.trim();
    if (Array.from(question).length < 4) return this.fail(400, { code: 'VALIDATION_ERROR', message: '问题至少 4 个字', retryable: false, details: [{ field: 'question', reason: 'too_short' }] });
    return this.ok({ planId: `plan_${++this.seq}`, question, angles: MOCK_ANGLES(question), expiresAt: iso(this.now() + 15 * 60_000) });
  }

  async ask(req: AskRequest): Promise<ApiResult<TaskCreated>> {
    await this.latency(200);
    if (this.profile.service === 'quota-exhausted') {
      return this.fail(429, { code: 'QUOTA_EXHAUSTED', message: '今天的直答次数用完了', retryable: false });
    }
    const t = this.createTask('ask', req.question, this.askScript());
    return this.ok({ taskId: t.taskId, conversationId: req.conversationId ?? `conv_${this.seq}`, status: 'submitting', kind: 'ask', createdAt: iso(t.createdAt) });
  }

  async decide(req: DecisionRequest): Promise<ApiResult<TaskCreated>> {
    await this.latency(200);
    const t = this.createTask('decision', req.question, this.decisionScript(req.question, req.depth));
    return this.ok({ taskId: t.taskId, status: 'submitting', kind: 'decision', createdAt: iso(t.createdAt) });
  }

  async deepen(taskId: string, depth: DecisionDepth): Promise<ApiResult<TaskCreated>> {
    await this.latency(200);
    const parent = this.tasks.get(taskId);
    if (!parent) return this.fail(409, { code: 'EVIDENCE_UNAVAILABLE', message: '原来的证据已过期，需要重新搜索', retryable: false });
    const t = this.createTask('decision', parent.question, this.decisionScript(parent.question, depth, true));
    return this.ok({ taskId: t.taskId, status: 'submitting', kind: 'decision', parentTaskId: taskId, createdAt: iso(t.createdAt) });
  }

  async getTask(taskId: string): Promise<ApiResult<TaskSnapshot>> {
    await this.latency(150);
    const t = this.tasks.get(taskId);
    if (!t) return this.fail(404, { code: 'TASK_NOT_FOUND', message: '任务查询不到', retryable: false });
    if (t.profile.stream === 'result-unknown' && t.connections > 0) return this.fail(0, networkError());
    return this.ok(this.snapshot(t));
  }

  async cancel(taskId: string): Promise<ApiResult<CancelResult>> {
    await this.latency(150);
    const t = this.tasks.get(taskId);
    if (!t) return this.fail(404, { code: 'TASK_NOT_FOUND', message: '任务查询不到', retryable: false });
    const snap = this.snapshot(t);
    if (snap.status === 'running' || snap.status === 'submitting') {
      const at = this.now() - t.createdAt;
      t.cancelledAt = at;
      // 截断尚未发生的事件，追加取消完成事件（幂等）
      const keep = t.times.findIndex((x) => x > at);
      if (keep >= 0) {
        t.events = t.events.slice(0, keep);
        t.times = t.times.slice(0, keep);
      }
      this.pushEvent(t, at, 'task.done', { status: 'cancelled', finishedAt: iso(this.now()) });
    }
    const after = this.snapshot(t);
    return this.ok({ taskId, status: after.status, updatedAt: after.updatedAt });
  }

  async streamEvents(taskId: string, lastEventId: string | null, signal: AbortSignal, handlers: EventStreamHandlers): Promise<StreamEnd> {
    const t = this.tasks.get(taskId);
    if (!t) return { kind: 'error', error: { code: 'TASK_NOT_FOUND', message: '任务查询不到', retryable: false }, status: 404 };
    t.connections += 1;
    const attempt = t.connections;
    if (t.profile.stream === 'result-unknown' && attempt > 1) {
      await sleep(this.scale(300), signal);
      return { kind: 'error', error: networkError('事件流连接失败'), status: null };
    }
    handlers.onOpen?.();
    let index = lastEventId ? t.events.findIndex((e) => e.eventId === lastEventId) + 1 : 0;
    // 第一次连接在中途断开，用于演示重连 / 结果未知
    const dropAfter = t.profile.stream !== 'normal' && attempt === 1 ? Math.min(4, t.events.length - 1) : Infinity;
    let sent = 0;
    let lastKeepAlive = this.now();
    while (!signal.aborted) {
      if (index < t.events.length) {
        const due = t.createdAt + t.times[index];
        const wait = due - this.now();
        if (wait > 0) {
          await sleep(Math.min(wait, this.scale(15_000)), signal);
          if (this.now() - lastKeepAlive >= this.scale(15_000)) {
            handlers.onActivity();
            lastKeepAlive = this.now();
          }
          continue;
        }
        const env = t.events[index++];
        handlers.onActivity();
        handlers.onEvent(env);
        sent++;
        if (env.type === 'task.done' || env.type === 'task.error') return { kind: 'ended' };
        if (sent >= dropAfter) return { kind: 'error', error: networkError('事件流中断'), status: null };
      } else {
        // 等待取消等后续事件
        await sleep(this.scale(500), signal);
      }
    }
    return { kind: 'aborted' };
  }

  // ---------- 内部 ----------

  private createTask(kind: TaskKind, question: string, script: ScriptedEvent[]): MockTask {
    const taskId = `tsk_${kind}_${Date.now().toString(36)}_${++this.seq}`;
    const t: MockTask = { taskId, kind, question, createdAt: this.now(), events: [], times: [], cancelledAt: null, connections: 0, profile: this.profile };
    for (const s of script) this.pushEvent(t, this.scale(s.at), s.type, s.data);
    this.tasks.set(taskId, t);
    return t;
  }

  private pushEvent(t: MockTask, at: number, type: TaskEventType, data: unknown): void {
    const n = t.events.length + 1;
    t.events.push({ eventId: `${t.taskId}:${n}`, taskId: t.taskId, type, occurredAt: iso(t.createdAt + at), data });
    t.times.push(at);
  }

  private snapshot(t: MockTask): TaskSnapshot {
    const elapsed = this.now() - t.createdAt;
    let v: TaskView = createTaskView({ taskId: t.taskId, kind: t.kind, question: t.question, createdAt: iso(t.createdAt), dataMode: 'mock', now: this.now() });
    t.events.forEach((e, i) => {
      if (t.times[i] <= elapsed) v = applyEvent(v, e, this.now());
    });
    return {
      taskId: v.taskId,
      kind: v.kind,
      status: v.status === 'submitting' && elapsed > this.scale(300) ? 'running' : v.status,
      stage: v.stage,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
      evidence: v.evidence,
      report: v.report,
      answer: v.answer || null,
      sources: v.sources,
      answerProvider: v.answerProvider,
      answerStatus: v.answerStatus,
      sourceStatus: v.sourceStatus,
      error: v.error,
    };
  }

  private askScript(): ScriptedEvent[] {
    const p = this.profile.ask;
    const s: ScriptedEvent[] = [{ at: 300, type: 'task.status', data: { status: 'running', stage: 'answering' } }];
    const provider = p === 'quota-fallback' ? 'general-model' : 'zhihu-direct';
    s.push({ at: 500, type: 'ask.meta', data: { answerProvider: provider, answerStatus: 'running' } });
    if (p === 'only-answer') s.push({ at: 1400, type: 'ask.sources', data: { sources: [], sourceStatus: 'failed' } });
    else s.push({ at: 1200, type: 'ask.sources', data: { sources: MOCK_SOURCES, sourceStatus: 'available' } });
    if (p === 'only-sources') {
      s.push({ at: 3000, type: 'ask.meta', data: { answerProvider: null, answerStatus: 'failed' } });
      s.push({ at: 3100, type: 'task.done', data: { status: 'succeeded', finishedAt: null } });
      return s;
    }
    MOCK_ANSWER_CHUNKS.forEach((text, i) => s.push({ at: 2600 + i * 700, type: 'ask.answer.delta', data: { text } }));
    const end = 2600 + MOCK_ANSWER_CHUNKS.length * 700;
    s.push({ at: end, type: 'ask.meta', data: { answerProvider: provider, answerStatus: 'completed' } });
    s.push({ at: end + 50, type: 'task.done', data: { status: 'succeeded', finishedAt: null } });
    return s;
  }

  private decisionScript(question: string, depth: DecisionDepth, reuse = false): ScriptedEvent[] {
    const angles = MOCK_ANGLES(question);
    const s: ScriptedEvent[] = [{ at: 300, type: 'task.status', data: { status: 'running', stage: reuse ? 'analyzing' : 'planning' } }];
    if (!reuse) {
      s.push({ at: 400, type: 'decision.plan', data: { angles } });
      s.push({ at: 800, type: 'search.progress', data: { completed: 1, total: 3 } });
      s.push({ at: 1000, type: 'decision.evidence', data: { items: MOCK_EVIDENCE.slice(0, 4) } });
      s.push({ at: 1300, type: 'search.progress', data: { completed: 2, total: 3 } });
      s.push({ at: 1500, type: 'decision.evidence', data: { items: MOCK_EVIDENCE.slice(4, 7) } });
      s.push({ at: 1800, type: 'search.progress', data: { completed: 3, total: 3 } });
      s.push({ at: 2000, type: 'decision.evidence', data: { items: MOCK_EVIDENCE.slice(7) } });
    } else {
      s.push({ at: 500, type: 'decision.evidence', data: { items: MOCK_EVIDENCE } });
    }
    s.push({ at: 2500, type: 'analysis.stage', data: { stage: '正在比较观点' } });
    if (this.profile.decision === 'analysis-fail') {
      s.push({ at: 9000, type: 'task.error', data: { code: 'UPSTREAM_UNAVAILABLE', message: '分析服务暂时不可用，已找到的回答保留着', retryable: true } });
      return s;
    }
    const total = depth === 'full' ? 22_000 : 12_000;
    s.push({ at: total * 0.6, type: 'analysis.stage', data: { stage: '正在整理风险与适用条件' } });
    s.push({ at: total, type: 'decision.report', data: { report: mockReport(question, depth) } });
    s.push({ at: total + 50, type: 'task.done', data: { status: 'succeeded', finishedAt: null } });
    return s;
  }
}
