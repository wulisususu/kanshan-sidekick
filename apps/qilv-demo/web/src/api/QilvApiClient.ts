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
} from './types';
import type {QilvTransport} from './transport';

const BASE = '/api/v1';

export type NarrationResult = {
  lines: QilvLineEvent[];
  /** sourceId → 来源卡，便于逐句溯源 */
  sources: Record<string, SourceCard>;
  status: string;
  /** 结果是否来自任务快照（游标过期时的兜底） */
  fromSnapshot: boolean;
};

export type PlanResult = QilvJourneyPlanData & {
  /** D6：两个估算都为 null 时为 false，界面不得展示任何数字 */
  showEstimate: boolean;
};

type Subscriber = {
  onLine?: (line: QilvLineEvent) => void;
  onSources?: (sources: SourceCard[]) => void;
  onEvent?: (ev: QilvEventData) => void;
  onDone?: (status: string) => void;
  onError?: (err: unknown) => void;
};

type TaskSnapshot = {
  status: string;
  qilvNarration?: {lines: QilvLineEvent[]};
  sources?: SourceCard[];
};

/**
 * qilv 后端客户端。
 * 契约：ai/qilv/backend@9592496 的 contracts/openapi.yaml。
 * 重连、游标过期兜底、到达后锁事件这些策略都内聚在这里，调用方不必关心。
 */
export class QilvApiClient {
  private readonly transport: QilvTransport;
  private readonly token: string;
  /** 已到达的旅程：再创建事件直接拒绝，不打网络 */
  private readonly arrived = new Set<string>();

  constructor(transport: QilvTransport, opts: {token: string}) {
    this.transport = transport;
    this.token = opts.token;
  }

  // ───────── 讲解 ─────────
  createNarration(body: QilvNarrateRequest): Promise<QilvTaskCreated> {
    return this.transport.post<QilvTaskCreated>(`${BASE}/qilv/narrate`, body);
  }

  // ───────── 旅程 ─────────
  async planJourney(body: QilvJourneyPlanRequest): Promise<PlanResult> {
    const data = await this.transport.post<QilvJourneyPlanData>(`${BASE}/qilv/journey/plan`, body);
    return {...data, showEstimate: showEstimate(data)};
  }

  createJourneyEvent(body: QilvJourneyEventRequest): Promise<QilvTaskCreated> {
    // 到达后不再创建事件；本地已知就不必再问一次服务端
    if (this.arrived.has(body.journeyId)) {
      return Promise.reject(new QilvApiError('QILV_JOURNEY_ARRIVED', 409, '旅程已到达'));
    }
    return this.transport.post<QilvTaskCreated>(`${BASE}/qilv/journey/event`, body).catch((err) => {
      if (err instanceof QilvApiError && err.code === 'QILV_JOURNEY_ARRIVED') {
        this.arrived.add(body.journeyId);
      }
      throw err;
    });
  }

  replyEvent(body: QilvJourneyReplyRequest): Promise<QilvReplyData> {
    return this.transport.post<QilvReplyData>(`${BASE}/qilv/journey/reply`, body);
  }

  async arrive(body: QilvJourneyArriveRequest): Promise<QilvJourneyArriveData> {
    const data = await this.transport.post<QilvJourneyArriveData>(`${BASE}/qilv/journey/arrive`, body);
    this.arrived.add(body.journeyId);
    return data;
  }

  journeyArrived(journeyId: string): boolean {
    return this.arrived.has(journeyId);
  }

  cancel(taskId: string): Promise<void> {
    return this.transport.post<void>(`${BASE}/tasks/${taskId}/cancel`, {});
  }

  snapshot(taskId: string): Promise<TaskSnapshot> {
    return this.transport.get<TaskSnapshot>(`${BASE}/tasks/${taskId}`);
  }

  // ───────── 事件流 ─────────
  /**
   * 订阅任务事件。断线自动带 Last-Event-ID 重连一次；
   * 游标过期（409）改为拉取任务快照补齐。
   */
  subscribe(taskId: string, sub: Subscriber): () => void {
    let stopped = false;
    let lastEventId: string | undefined;
    let retried = false;
    let close: (() => void) | null = null;

    const open = () => {
      if (stopped) return;
      close = this.transport.openStream(`${BASE}/tasks/${taskId}/events`, lastEventId, {
        onFrame: (f) => {
          if (stopped) return;
          if (f.id) lastEventId = f.id;
          if (!f.event || !f.data) return;
          let payload: unknown;
          try {
            payload = JSON.parse(f.data);
          } catch {
            return; // 坏帧丢弃，不打断整条流
          }
          switch (f.event) {
            case 'qilv.line':
              sub.onLine?.(payload as QilvLineEvent);
              break;
            case 'qilv.sources':
              sub.onSources?.((payload as {sources: SourceCard[]}).sources);
              break;
            case 'qilv.event':
              sub.onEvent?.(payload as QilvEventData);
              break;
            case 'task.done':
              sub.onDone?.((payload as {status: string}).status);
              break;
            default:
              break;
          }
        },
        onClose: () => {
          if (!stopped) sub.onDone?.('succeeded');
        },
        onError: (err) => {
          if (stopped) return;
          const code = err instanceof QilvApiError ? err.code : '';
          if (code === 'EVENT_CURSOR_EXPIRED') {
            sub.onError?.(err);
            return;
          }
          // 网络抖动：带 Last-Event-ID 续传一次，避免无限重连
          if (!retried) {
            retried = true;
            open();
            return;
          }
          sub.onError?.(err);
        },
      });
    };

    open();
    return () => {
      stopped = true;
      close?.();
    };
  }

  /** 收齐一次讲解的全部台词与来源；必要时回落到任务快照 */
  collectNarration(taskId: string): Promise<NarrationResult> {
    return new Promise((resolve, reject) => {
      const byIndex = new Map<number, QilvLineEvent>();
      let cards: SourceCard[] = [];
      let settled = false;

      const finish = (status: string, fromSnapshot: boolean) => {
        if (settled) return;
        settled = true;
        stop();
        resolve({
          lines: [...byIndex.values()].sort((a, b) => a.index - b.index),
          sources: Object.fromEntries(cards.map((c, i) => [`s${i}`, c])),
          status,
          fromSnapshot,
        });
      };

      const stop = this.subscribe(taskId, {
        onLine: (l) => byIndex.set(l.index, l), // 以 index 为键，天然去重且可排序
        onSources: (s) => {
          cards = s;
        },
        onDone: (status) => finish(status, false),
        onError: (err) => {
          const code = err instanceof QilvApiError ? err.code : '';
          if (code === 'EVENT_CURSOR_EXPIRED') {
            // 游标过期：事件流不可续，改查快照补齐
            this.snapshot(taskId)
              .then((snap) => {
                for (const l of snap.qilvNarration?.lines ?? []) byIndex.set(l.index, l);
                if (snap.sources?.length) cards = snap.sources;
                finish(snap.status, true);
              })
              .catch((e) => {
                if (!settled) {
                  settled = true;
                  reject(e);
                }
              });
            return;
          }
          if (!settled) {
            settled = true;
            stop();
            reject(err);
          }
        },
      });
    });
  }

  /** 收取一次路上事件 */
  collectEvent(taskId: string): Promise<QilvEventData | null> {
    return new Promise((resolve, reject) => {
      let got: QilvEventData | null = null;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        stop();
        resolve(got);
      };
      const stop = this.subscribe(taskId, {
        onEvent: (ev) => {
          got = ev;
        },
        onDone: done,
        onError: (err) => {
          if (!settled) {
            settled = true;
            stop();
            reject(err);
          }
        },
      });
    });
  }

  /** 真实传输层需要它附加鉴权头 */
  get authToken(): string {
    return this.token;
  }
}
