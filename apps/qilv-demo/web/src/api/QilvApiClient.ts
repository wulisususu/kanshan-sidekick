import {
  QilvApiError,
  showEstimate,
  type QilvEventData,
  type QilvJourneyArriveData,
  type QilvJourneyArriveRequest,
  type QilvJourneyEventRequest,
  type QilvJourneyPlanData,
  type QilvJourneyPlanRequest,
  type QilvJourneyReplyRequest,
  type QilvLineEvent,
  type QilvNarrateRequest,
  type QilvReplyData,
  type QilvTaskCreated,
  type SourceCard,
  type TaskError,
  type TaskSnapshot,
  type TerminalStatus,
} from './types';
import type {QilvTransport} from './transport';

const BASE = '/api/v1';

export type NarrationResult = {
  lines: QilvLineEvent[];
  /** 来源 url → 来源卡。sourceIds 引用的就是 url（与后端一致），逐句溯源直接查表 */
  sources: Record<string, SourceCard>;
  status: TerminalStatus;
  error: TaskError | null;
  /** 结果是否来自任务快照（游标过期 / 断线后兜底） */
  fromSnapshot: boolean;
};

export type EventOutcome = {
  event: QilvEventData | null;
  status: TerminalStatus;
  error: TaskError | null;
  fromSnapshot: boolean;
};

export type PlanResult = QilvJourneyPlanData & {
  /** D6：两个估算都为 null 时为 false，界面不得展示任何数字 */
  showEstimate: boolean;
};

export type Terminal = {status: TerminalStatus; error: TaskError | null; fromSnapshot: boolean};

export type Subscriber = {
  onLine?: (line: QilvLineEvent) => void;
  onSources?: (sources: SourceCard[]) => void;
  onEvent?: (ev: QilvEventData) => void;
  onStatus?: (status: string, stage: string | null) => void;
  /** 任务到达终态（task.done / task.error，或快照显示已结束）。只会调用一次 */
  onTerminal?: (t: Terminal) => void;
  /** 无法确定结果：重连用尽且快照仍未结束（STREAM_INTERRUPTED）、任务不存在（TASK_NOT_FOUND）、鉴权失败等 */
  onError?: (err: QilvApiError) => void;
};

type Envelope = {eventId: string; taskId: string; type: string; occurredAt: string; data: Record<string, unknown>};

const TERMINAL_SNAPSHOT = new Set(['succeeded', 'failed', 'cancelled']);

/** 校验 TaskEventEnvelope 结构；不合法返回 null（丢弃该帧） */
export function parseEnvelope(raw: string, taskId: string): Envelope | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const e = v as Partial<Envelope>;
  if (typeof e.eventId !== 'string' || typeof e.type !== 'string' || e.taskId !== taskId) return null;
  if (!e.data || typeof e.data !== 'object') return null;
  return e as Envelope;
}

export type ClientOptions = {
  /** 非终态断线后的重连次数上限（每收到新事件就重置） */
  maxReconnects?: number;
  /** 重连退避基数（毫秒），第 n 次等待 n × 基数 */
  reconnectDelayMs?: number;
};

/**
 * qilv 后端客户端（契约 contracts/openapi.yaml V1.3.1）。
 * 信封解析、终态判定、续传、游标过期 / 断线后的快照恢复、到达后锁事件，都内聚在这里。
 */
export class QilvApiClient {
  private readonly transport: QilvTransport;
  private readonly maxReconnects: number;
  private readonly reconnectDelayMs: number;
  /** 已到达的旅程：再创建事件直接拒绝，不打网络 */
  private readonly arrived = new Set<string>();

  constructor(transport: QilvTransport, opts: ClientOptions = {}) {
    this.transport = transport;
    this.maxReconnects = opts.maxReconnects ?? 3;
    this.reconnectDelayMs = opts.reconnectDelayMs ?? 400;
  }

  // ───────── 讲解 ─────────
  createNarration(body: QilvNarrateRequest, idempotencyKey?: string): Promise<QilvTaskCreated> {
    return this.transport.post<QilvTaskCreated>(`${BASE}/qilv/narrate`, body, {idempotencyKey});
  }

  // ───────── 旅程 ─────────
  async planJourney(body: QilvJourneyPlanRequest, idempotencyKey?: string): Promise<PlanResult> {
    const data = await this.transport.post<QilvJourneyPlanData>(`${BASE}/qilv/journey/plan`, body, {idempotencyKey});
    return {...data, showEstimate: showEstimate(data)};
  }

  createJourneyEvent(body: QilvJourneyEventRequest, idempotencyKey?: string): Promise<QilvTaskCreated> {
    if (this.arrived.has(body.journeyId)) {
      return Promise.reject(new QilvApiError('QILV_JOURNEY_ARRIVED', 409, '旅程已到达', {fromServer: true}));
    }
    return this.transport.post<QilvTaskCreated>(`${BASE}/qilv/journey/event`, body, {idempotencyKey}).catch((err) => {
      if (err instanceof QilvApiError && err.code === 'QILV_JOURNEY_ARRIVED') this.arrived.add(body.journeyId);
      throw err;
    });
  }

  /** idempotencyKey：同一次回应的重试必须用同一个 key，响应丢失后才能拿回第一次的结果而不是 409 */
  replyEvent(body: QilvJourneyReplyRequest, idempotencyKey?: string): Promise<QilvReplyData> {
    return this.transport.post<QilvReplyData>(`${BASE}/qilv/journey/reply`, body, {idempotencyKey});
  }

  async arrive(body: QilvJourneyArriveRequest): Promise<QilvJourneyArriveData> {
    const data = await this.transport.post<QilvJourneyArriveData>(`${BASE}/qilv/journey/arrive`, body);
    this.arrived.add(body.journeyId);
    return data;
  }

  journeyArrived(journeyId: string): boolean {
    return this.arrived.has(journeyId);
  }

  cancel(taskId: string): Promise<unknown> {
    return this.transport.post(`${BASE}/tasks/${taskId}/cancel`, {});
  }

  snapshot(taskId: string): Promise<TaskSnapshot> {
    return this.transport.get<TaskSnapshot>(`${BASE}/tasks/${taskId}`);
  }

  // ───────── 事件流 ─────────
  /**
   * 订阅任务事件。规则：
   * - 每帧 data 是 TaskEventEnvelope：校验 taskId / type 后取 envelope.data；
   * - 同一 eventId 只处理一次（重连重放、代理重复投递）；
   * - 只有 task.done / task.error 是终态；流关闭或网络断开但没见到终态 → 带 Last-Event-ID 重连（有限次）；
   * - 409 EVENT_CURSOR_EXPIRED 或重连用尽 → 查快照：快照已结束就按快照收口；仍在运行则用快照的 lastEventId 续订一次，
   *   还不行就报 STREAM_INTERRUPTED（结果未知），绝不当成功。
   * @param opts.lastEventId 从快照恢复时的续订游标
   */
  subscribe(taskId: string, sub: Subscriber, opts: {lastEventId?: string | null} = {}): () => void {
    let stopped = false;
    let finished = false;
    let lastEventId: string | undefined = opts.lastEventId ?? undefined;
    const seen = new Set<string>();
    let reconnects = 0;
    let snapshotResumed = false;
    let close: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const terminate = (t: Terminal) => {
      if (finished || stopped) return;
      finished = true;
      close?.();
      sub.onTerminal?.(t);
    };
    const fail = (err: QilvApiError) => {
      if (finished || stopped) return;
      finished = true;
      close?.();
      sub.onError?.(err);
    };

    const handle = (env: Envelope) => {
      const d = env.data;
      switch (env.type) {
        case 'qilv.line':
          sub.onLine?.(d as unknown as QilvLineEvent);
          break;
        case 'qilv.sources':
          sub.onSources?.(Array.isArray(d.sources) ? (d.sources as SourceCard[]) : []);
          break;
        case 'qilv.event':
          sub.onEvent?.(d as unknown as QilvEventData);
          break;
        case 'task.status':
          sub.onStatus?.(String(d.status ?? ''), typeof d.stage === 'string' ? d.stage : null);
          break;
        case 'task.done':
          terminate({status: d.status === 'cancelled' ? 'cancelled' : 'succeeded', error: null, fromSnapshot: false});
          break;
        case 'task.error':
          terminate({
            status: 'failed',
            error: {code: String(d.code ?? 'INTERNAL_ERROR'), message: String(d.message ?? ''), retryable: d.retryable === true},
            fromSnapshot: false,
          });
          break;
        default:
          break; // search.progress 等与奇旅无关的事件忽略
      }
    };

    const applySnapshot = (snap: TaskSnapshot) => {
      for (const l of snap.qilvNarration?.lines ?? []) sub.onLine?.(l);
      if (snap.sources?.length) sub.onSources?.(snap.sources);
      if (snap.qilvEvent) sub.onEvent?.(snap.qilvEvent);
    };

    const recoverFromSnapshot = () => {
      this.snapshot(taskId)
        .then((snap) => {
          if (stopped || finished) return;
          applySnapshot(snap);
          if (TERMINAL_SNAPSHOT.has(snap.status)) {
            terminate({status: snap.status as TerminalStatus, error: snap.error ?? null, fromSnapshot: true});
            return;
          }
          // 仍在运行：以快照游标续订一次，避免重复追加
          if (!snapshotResumed && snap.lastEventId) {
            snapshotResumed = true;
            reconnects = 0;
            lastEventId = snap.lastEventId;
            open();
            return;
          }
          fail(new QilvApiError('STREAM_INTERRUPTED', 0, '和看山服务的连接断了，任务仍在服务端进行，稍后可以再看结果'));
        })
        .catch((err) => fail(err instanceof QilvApiError ? err : new QilvApiError('NETWORK_ERROR', 0)));
    };

    const scheduleReconnect = () => {
      if (stopped || finished) return;
      if (reconnects >= this.maxReconnects) {
        recoverFromSnapshot();
        return;
      }
      reconnects += 1;
      const wait = this.reconnectDelayMs * reconnects;
      if (wait <= 0) {
        open();
        return;
      }
      timer = setTimeout(open, wait);
    };

    const open = (): void => {
      if (stopped || finished) return;
      close = this.transport.openStream(`${BASE}/tasks/${taskId}/events`, lastEventId, {
        onFrame: (f) => {
          if (stopped || finished || !f.data) return;
          const env = parseEnvelope(f.data, taskId);
          if (!env) return; // 坏帧 / 别的任务的帧：丢弃，不打断整条流
          if (seen.has(env.eventId)) return;
          seen.add(env.eventId);
          lastEventId = env.eventId;
          reconnects = 0; // 有进展就重置退避
          handle(env);
        },
        onClose: () => {
          if (stopped || finished) return;
          scheduleReconnect(); // 关闭但没见到终态：不是成功
        },
        onError: (err) => {
          if (stopped || finished) return;
          const e = err instanceof QilvApiError ? err : new QilvApiError('NETWORK_ERROR', 0);
          if (e.code === 'EVENT_CURSOR_EXPIRED') return recoverFromSnapshot();
          // 服务端明确的业务错误（任务不存在、无权限、会话失效）不再重连
          if (e.fromServer && e.status >= 400 && e.status < 500) return fail(e);
          scheduleReconnect();
        },
      });
    };

    open();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      close?.();
    };
  }

  /** 收齐一次讲解的全部台词与来源；断线 / 游标过期时回落到任务快照 */
  collectNarration(
    taskId: string,
    progress: {onLine?: (line: QilvLineEvent) => void; onSources?: (sources: SourceCard[]) => void} = {},
    opts: {lastEventId?: string | null} = {},
  ): Promise<NarrationResult> {
    return new Promise((resolve, reject) => {
      const byIndex = new Map<number, QilvLineEvent>();
      let cards: SourceCard[] = [];
      this.subscribe(
        taskId,
        {
          onLine: (l) => {
            if (byIndex.has(l.index)) return; // 以 index 为键，天然去重且可排序
            byIndex.set(l.index, l);
            progress.onLine?.(l);
          },
          onSources: (s) => {
            cards = s; // 覆盖式推送
            progress.onSources?.(s);
          },
          onTerminal: (t) =>
            resolve({
              lines: [...byIndex.values()].sort((a, b) => a.index - b.index),
              sources: Object.fromEntries(cards.map((c) => [c.url, c])),
              status: t.status,
              error: t.error,
              fromSnapshot: t.fromSnapshot,
            }),
          onError: reject,
        },
        opts,
      );
    });
  }

  /** 收取一次路上事件 */
  collectEvent(taskId: string, opts: {lastEventId?: string | null} = {}): Promise<EventOutcome> {
    return new Promise((resolve, reject) => {
      let got: QilvEventData | null = null;
      this.subscribe(
        taskId,
        {
          onEvent: (ev) => {
            if (!got) got = ev; // 一个事件任务只产出一个事件；重放不覆盖
          },
          onTerminal: (t) => resolve({event: got, status: t.status, error: t.error, fromSnapshot: t.fromSnapshot}),
          onError: reject,
        },
        opts,
      );
    });
  }
}
