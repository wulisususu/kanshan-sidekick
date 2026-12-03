/**
 * 共享 Mock Adapter（接口规范第 10 节场景）。成功响应 meta.dataMode = 'mock'。
 * 数据和事件序列来自 contracts/mock，运行时仅注入问题和任务时间。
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
  FavoritesDiscoverData,
  FavoritesDiscoverRequest,
  GamePack,
  PlanRequest,
  SessionData,
  TaskCreated,
  TaskEventEnvelope,
  TaskEventType,
  TaskKind,
  TaskSnapshot,
  UsageData,
  ZhihuAccountData,
  ZhihuBindStart,
  ZhihuFavItem,
  ZhihuFavItemsData,
  ZhihuFavlist,
  ZhihuFavlistsData,
} from '../../src/shared/api/types';
import { MOCK_ANGLES, MOCK_PACK, MOCK_TOPICS } from './mock-fixtures';
import askSuccess from '../../../../contracts/mock/streams/ask-success.json' with { type: 'json' };
import askManySources from '../../../../contracts/mock/streams/ask-many-sources.json' with { type: 'json' };
import askFailed from '../../../../contracts/mock/streams/ask-failed.json' with { type: 'json' };
import askOnlyAnswer from '../../../../contracts/mock/streams/ask-only-answer.json' with { type: 'json' };
import askOnlySources from '../../../../contracts/mock/streams/ask-only-sources.json' with { type: 'json' };
import askQuotaFallback from '../../../../contracts/mock/streams/ask-quota-fallback.json' with { type: 'json' };
import decisionEvidenceFirst from '../../../../contracts/mock/streams/decision-evidence-first.json' with { type: 'json' };
import decisionAnalysisFail from '../../../../contracts/mock/streams/decision-analysis-fail.json' with { type: 'json' };
import decisionDeepen from '../../../../contracts/mock/streams/decision-deepen.json' with { type: 'json' };
import decisionDeepenFail from '../../../../contracts/mock/streams/decision-deepen-fail.json' with { type: 'json' };
import transport from '../../../../contracts/mock/streams/transport.json' with { type: 'json' };
import zhihuFavorites from '../../../../contracts/mock/fixtures/zhihu-favorites.json' with { type: 'json' };
import { resolveProfile, type MockProfile } from './mock-scenarios';
import { applyEvent, createTaskView, type TaskView } from '../../src/shared/task/model';
import type { ApiClient, EventStreamHandlers, StreamEnd } from '../../src/main/api/client';
import { networkError } from '../../src/main/api/client';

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
  /** 演示绑定状态（与后端 Mock 一致：发起后直接待确认，不打开浏览器）。 */
  private zhihu: { status: 'awaiting_confirm' | 'bound'; attemptId: string; at: number } | null = null;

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
      features: { dailyBrief: true, highVote: true, quickAsk: true, decision: true, oauth: true },
    });
  }

  // ---------- 知乎账号（演示） ----------

  private zhihuView(): ZhihuAccountData {
    const z = this.zhihu;
    const base = { boundAt: null, tokenExpiresAt: null, attempt: null, lastFailure: null, remoteRevoke: false };
    if (!z) return { ...base, status: 'unbound', account: null };
    if (z.status === 'awaiting_confirm') return { ...base, status: 'awaiting_confirm', account: zhihuFavorites.account, attempt: { attemptId: z.attemptId, expiresAt: iso(z.at + 600_000) } };
    return { ...base, status: 'bound', account: zhihuFavorites.account, boundAt: iso(z.at) };
  }

  private zhihuGuard<T>(): ApiResult<T> | null {
    return this.zhihu?.status === 'bound' ? null : this.fail(409, { code: 'ZHIHU_NOT_BOUND', message: '还没有绑定知乎账号', retryable: false });
  }

  async zhihuAccount(): Promise<ApiResult<ZhihuAccountData>> {
    await this.latency(150);
    return this.ok(this.zhihuView());
  }

  async zhihuBind(): Promise<ApiResult<ZhihuBindStart>> {
    await this.latency(200);
    const attemptId = `zat_mock${++this.seq}xxxxxxxx`;
    this.zhihu = { status: 'awaiting_confirm', attemptId, at: this.now() };
    return this.ok({ attemptId, openUrl: 'http://127.0.0.1/api/v1/zhihu/oauth/begin?k=fixture-browser-key-for-tests', expiresAt: iso(this.now() + 600_000) });
  }

  async zhihuConfirm(attemptId: string, accept: boolean): Promise<ApiResult<ZhihuAccountData>> {
    await this.latency(150);
    if (this.zhihu?.status !== 'awaiting_confirm' || this.zhihu.attemptId !== attemptId) return this.fail(409, { code: 'ZHIHU_NOT_BOUND', message: '没有等待确认的绑定，请重新绑定', retryable: false });
    this.zhihu = accept ? { ...this.zhihu, status: 'bound', at: this.now() } : null;
    return this.ok(this.zhihuView());
  }

  async zhihuUnbind(): Promise<ApiResult<ZhihuAccountData>> {
    this.zhihu = null;
    return this.ok(this.zhihuView());
  }

  async zhihuFavlists(): Promise<ApiResult<ZhihuFavlistsData>> {
    await this.latency(250);
    return this.zhihuGuard() ?? this.ok({ items: zhihuFavorites.favlists as ZhihuFavlist[], capturedAt: iso(this.now()) });
  }

  async zhihuFavlistItems(favlistId: string, offset: string | null): Promise<ApiResult<ZhihuFavItemsData>> {
    await this.latency(250);
    const g = this.zhihuGuard<ZhihuFavItemsData>();
    if (g) return g;
    const all = (zhihuFavorites.items as ZhihuFavItem[]).filter((i) => i.favlists.some((f) => f.favlistId === favlistId));
    const start = Number(offset ?? 0);
    const page = all.slice(start, start + 20);
    const end = start + 20 >= all.length;
    return this.ok({ items: page, isEnd: end, nextOffset: end ? null : String(start + 20), total: all.length, capturedAt: iso(this.now()) });
  }

  async zhihuRecent(): Promise<ApiResult<ZhihuFavItemsData>> {
    await this.latency(250);
    const g = this.zhihuGuard<ZhihuFavItemsData>();
    if (g) return g;
    const items = [...(zhihuFavorites.items as ZhihuFavItem[])].sort((a, b) => Date.parse(b.favTime ?? '') - Date.parse(a.favTime ?? ''));
    return this.ok({ items, isEnd: true, nextOffset: null, total: null, capturedAt: iso(this.now()) });
  }

  /** 收藏相似发现（V1.4）：按种子标题给 3 篇示意延伸回答，排除已收藏链接；scenario=discover-404 模拟旧版服务。 */
  async favoritesDiscover(req: FavoritesDiscoverRequest): Promise<ApiResult<FavoritesDiscoverData>> {
    await this.latency(200);
    if (this.opts.scenario() === 'discover-404') return this.fail(404, { code: 'VALIDATION_ERROR', message: '接口不存在', retryable: false });
    const seed = req.seeds[0];
    const topic = seed.title.replace(/^［示意］/, '').slice(0, 14);
    const exclude = new Set(req.excludeUrls ?? []);
    const items = [0, 1, 2, 3]
      .map((i) => ({
        title: `［示意］${topic}：延伸回答 ${i + 1}`,
        url: `https://www.zhihu.com/question/${80000000 + i}/answer/${81000000 + i}`,
        authorName: `示意答主 ${i + 1}`,
        voteUpCount: 300 - i * 50,
        excerpt: `和《${topic}》互补的一个角度：先列清单，再按自己的节奏挑重点……`,
        capturedAt: iso(this.now()),
      }))
      .filter((i) => !exclude.has(i.url))
      .slice(0, 3);
    return this.ok({
      opener: `翻到你之前存的《${topic}》，知乎上又冒出几篇相关回答，歇会儿一起看看？`,
      reason: `按《${topic}》的主题在知乎搜了搜，挑了 ${items.length} 篇可以对照着看的回答。`,
      suggestedPrompt: `聊聊我收藏的《${topic}》，结合这几篇新找到的知乎回答，帮我补充些实用建议。`,
      items,
      queries: [topic],
      generatedBy: 'template',
    });
  }

  async usage(): Promise<ApiResult<UsageData>> {
    const exhausted = this.profile.service === 'quota-exhausted';
    return this.ok({
      day: iso(this.now()).slice(0, 10),
      timeZone: 'Asia/Shanghai',
      resources: [
        { key: 'zhihuDirect', limit: 100, used: exhausted ? 100 : 32, remaining: exhausted ? 0 : 48, scope: 'global' },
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
    if (this.profile.game === 'unavailable') return this.fail(503, { code: 'UPSTREAM_UNAVAILABLE', message: '题包暂时取不到，请稍后再试', retryable: true });
    if (this.profile.game === 'empty') return this.ok({ packId: null, generatedAt: null, capturedAt: null, questions: [] });
    return this.ok({ ...MOCK_PACK, questions: MOCK_PACK.questions.slice(0, Math.min(50, limit)) });
  }

  async plan(req: PlanRequest): Promise<ApiResult<DecisionPlan>> {
    await this.latency(600);
    const question = req.question.trim();
    if (Array.from(question).length < 4) return this.fail(400, { code: 'VALIDATION_ERROR', message: '问题至少 4 个字', retryable: false, details: [{ field: 'question', reason: 'too_short' }] });
    return this.ok({ planId: `plan_${++this.seq}`, question, angles: MOCK_ANGLES(question), expiresAt: iso(this.now() + 15 * 60_000) });
  }

  async ask(req: AskRequest, _idempotencyKey?: string): Promise<ApiResult<TaskCreated>> {
    await this.latency(200);
    if (this.profile.service === 'quota-exhausted') {
      return this.fail(429, { code: 'QUOTA_EXHAUSTED', message: '今天的直答次数用完了', retryable: false });
    }
    // 服务端追问上下文只保留 24 小时：scenario=conversation-expired 时，带着旧会话追问按真实服务的方式拒绝
    if (req.conversationId && this.opts.scenario() === 'conversation-expired') {
      return this.fail(400, { code: 'VALIDATION_ERROR', message: '找不到这个会话，请重新提问', retryable: false, details: [{ field: 'conversationId', reason: 'not_found' }] });
    }
    const t = this.createTask('ask', req.question, this.askScript());
    return this.ok({ taskId: t.taskId, conversationId: req.conversationId ?? `conv_${this.seq}`, status: 'submitting', kind: 'ask', createdAt: iso(t.createdAt) });
  }

  async decide(req: DecisionRequest, _idempotencyKey?: string): Promise<ApiResult<TaskCreated>> {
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
    const dropAfter = t.profile.stream !== 'normal' && attempt === 1 ? Math.min(transport.disconnectAfterEvents, t.events.length - 1) : Infinity;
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
    for (const s of script) {
      const at = this.scale(s.at);
      const data = s.type === 'task.done'
        ? { ...(s.data as object), finishedAt: iso(t.createdAt + at) }
        : s.data;
      this.pushEvent(t, at, s.type, data);
    }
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
    const scripts = {
      success: askSuccess,
      'only-answer': askOnlyAnswer,
      'only-sources': askOnlySources,
      'quota-fallback': askQuotaFallback,
      'many-sources': askManySources,
      failed: askFailed,
    };
    return scripts[this.profile.ask] as ScriptedEvent[];
  }

  private decisionScript(question: string, depth: DecisionDepth, reuse = false): ScriptedEvent[] {
    const script = reuse
      ? this.profile.decision === 'analysis-fail' ? decisionDeepenFail : decisionDeepen
      : this.profile.decision === 'analysis-fail' ? decisionAnalysisFail : decisionEvidenceFirst;
    return (script as ScriptedEvent[]).map((event) => {
      if (event.type === 'decision.plan') {
        return { ...event, data: { angles: MOCK_ANGLES(question) } };
      }
      if (event.type === 'decision.report') {
        const data = event.data as { report: Record<string, unknown> };
        const followUp = mockFollowUp(question);
        return { ...event, data: { report: { ...data.report, query: question, depth, ...(followUp ? { followUp } : {}) } } };
      }
      return event;
    });
  }
}

/**
 * 测试替身：两类固定问题带上 V1.3 followUp（真实规则在 backend/src/core/decision/tradeoff.ts 与核对流程里）。
 * 通勤问题没写单程 / 往返、到岗天数时给 clarify；问到“怎么和父母说”的原题给 search（补查后的新问题不再给）。
 */
function mockFollowUp(question: string): Record<string, unknown> | null {
  if (/通勤/.test(question) && !/单程|往返/.test(question)) {
    return { kind: 'clarify', questions: ['1 小时、20 分钟是单程还是往返？', '每周或每月去公司几天？', '800 元是每月还是每年？'], source: 'tradeoff' };
  }
  if (question.includes('怎么和父母说') && !question.includes('（背景：')) return { kind: 'search', subQuestion: '怎么和父母说' };
  return null;
}
