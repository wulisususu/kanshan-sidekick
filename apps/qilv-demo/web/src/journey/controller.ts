import {coreOf, createJourneyState, journeyReducer, type JourneyAction, type JourneyState, type JourneyView} from './machine';
import type {QilvApiClient} from '../api/QilvApiClient';
import {offerOfflineFor, shouldFallbackOffline} from '../api/offlineFallback';
import {QilvApiError, type QilvEventData} from '../api/types';

/**
 * 旅程控制器（I1-4）：旅程状态的唯一持有者，独立于 React 组件。
 *
 * - 面板关闭只是卸载视图，状态留在这里；重新打开、切换城市都能接着走；
 * - 核心状态持久化到存储（Web 用 sessionStorage），页面刷新后按 journeyId 恢复；
 *   刷新时还在生成的事件按 taskId 从快照 / 事件流取回，不重复创建；
 * - 进行中的操作互斥：连点只发一次请求；
 * - 离线只在“连不上后端”时自动进入（并标记 offline）；后端业务错误如实展示，可由用户主动选择离线演示。
 */
export type PersistedJourney = {
  core: JourneyState;
  offline: boolean;
  /** 已创建但还没取回结果的事件任务 */
  pendingEventTaskId: string | null;
  /**
   * 尚未确认成功的回应：eventId → Idempotency-Key。
   * 服务端已处理、但响应丢失后刷新页面时，用同一个 key 重试才能拿回第一次的回应（否则是 409）。
   * key 是客户端随机生成的请求标识，不是凭据；会话 token 不在这里。旧版存储没有此字段。
   */
  replyKeys?: Record<string, string>;
};

export interface JourneyStorage {
  load(): PersistedJourney | null;
  save(v: PersistedJourney | null): void;
}

export function memoryJourneyStorage(): JourneyStorage {
  let v: PersistedJourney | null = null;
  return {
    load: () => (v ? structuredClone(v) : null),
    save: (next) => {
      v = next ? structuredClone(next) : null;
    },
  };
}

const KEY = 'qilv.journey';
export function webJourneyStorage(): JourneyStorage {
  return {
    load: () => {
      try {
        const raw = sessionStorage.getItem(KEY);
        const v = raw ? (JSON.parse(raw) as PersistedJourney) : null;
        return v && v.core && typeof v.core.phase === 'string' ? v : null;
      } catch {
        return null;
      }
    },
    save: (v) => {
      if (v) sessionStorage.setItem(KEY, JSON.stringify(v));
      else sessionStorage.removeItem(KEY);
    },
  };
}

export type JourneySnapshot = {
  view: JourneyView;
  busy: boolean;
  /** 当前旅程用的是离线示意脚本（不是实时检索） */
  offline: boolean;
  /** 最近一次失败可以改用离线演示（由用户决定，不自动切） */
  offerOffline: boolean;
};

type Options = {
  client: QilvApiClient;
  offlineEvents?: QilvEventData[];
  storage?: JourneyStorage;
};

const messageOf = (err: unknown, fallback: string): string => {
  if (err instanceof QilvApiError) {
    if (err.code === 'NETWORK_ERROR' || !err.fromServer) return '连不上看山服务，稍后再试';
    return err.message && err.message !== err.code ? err.message : fallback;
  }
  return fallback;
};

const idemKey = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export class JourneyController {
  private readonly client: QilvApiClient;
  private readonly offlineEvents: QilvEventData[];
  private readonly storage: JourneyStorage;
  private view: JourneyView;
  private offline = false;
  private offerOffline = false;
  private pendingEventTaskId: string | null = null;
  /** 回应的 Idempotency-Key：同一事件的重试复用同一个 key */
  private replyKeys = new Map<string, string>();
  private inflight: Promise<void> | null = null;
  private snapshot: JourneySnapshot;
  private readonly listeners = new Set<() => void>();
  /** 恢复动作（取回未完成事件、确认到达）完成时 resolve */
  readonly ready: Promise<void>;

  constructor(opts: Options) {
    this.client = opts.client;
    this.offlineEvents = opts.offlineEvents ?? [];
    this.storage = opts.storage ?? memoryJourneyStorage();
    this.view = createJourneyState();
    const saved = this.storage.load();
    if (saved) {
      // planning 的请求结果随页面一起丢了：回到 idle 让用户重新出发
      const core = saved.core.phase === 'planning' ? {...saved.core, phase: 'idle' as const, error: '上次规划没有完成，请重新出发'} : saved.core;
      this.view = journeyReducer(this.view, {type: 'RESTORE', state: core});
      this.offline = saved.offline;
      this.pendingEventTaskId = saved.pendingEventTaskId;
      for (const [eventId, key] of Object.entries(saved.replyKeys ?? {})) {
        if (typeof key === 'string' && key) this.replyKeys.set(eventId, key);
      }
    }
    this.snapshot = this.build();
    this.ready = this.recover();
  }

  // ───────── 订阅（useSyncExternalStore） ─────────
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  getState = (): JourneySnapshot => this.snapshot;

  private build(): JourneySnapshot {
    return {view: this.view, busy: this.inflight !== null, offline: this.offline, offerOffline: this.offerOffline};
  }

  private dispatch(action: JourneyAction): void {
    this.view = journeyReducer(this.view, action);
    this.commit();
  }

  private commit(): void {
    this.storage.save(
      this.view.phase === 'idle' && !this.view.journeyId
        ? null
        : {core: coreOf(this.view), offline: this.offline, pendingEventTaskId: this.pendingEventTaskId, replyKeys: Object.fromEntries(this.replyKeys)},
    );
    this.snapshot = this.build();
    for (const cb of this.listeners) cb();
  }

  /** 同一时间只跑一个操作；进行中的重复调用直接复用 */
  private run(op: () => Promise<void>): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = op().finally(() => {
      this.inflight = null;
      this.commit();
    });
    this.commit();
    return this.inflight;
  }

  private async recover(): Promise<void> {
    if (this.offline || !this.view.journeyId) return;
    if (this.view.phase === 'arriving') {
      await this.run(() => this.confirmArrival());
      return;
    }
    if (this.pendingEventTaskId && (this.view.phase === 'onRoad' || this.view.phase === 'paused') && !this.view.current) {
      const taskId = this.pendingEventTaskId;
      await this.run(() => this.collect(taskId));
    }
  }

  // ───────── 动作 ─────────
  plan(origin: string, destination: string, transport: string): Promise<void> {
    if (this.view.phase === 'planning') return this.inflight ?? Promise.resolve();
    return this.run(async () => {
      this.offline = false;
      this.offerOffline = false;
      this.replyKeys.clear();
      this.dispatch({type: 'PLAN', origin, destination, transport});
      try {
        const data = await this.client.planJourney({origin, destination, transport}, idemKey('plan'));
        this.dispatch({type: 'PLANNED', plan: data});
      } catch (err) {
        if (shouldFallbackOffline(err)) {
          this.enterOffline(origin, destination, transport);
          return;
        }
        this.offerOffline = offerOfflineFor(err);
        this.dispatch({type: 'PLAN_FAILED', message: messageOf(err, '规划没成功，换个说法再试试')});
      }
    });
  }

  /** 用户在真实失败后主动选择离线演示 */
  useOffline(): void {
    if (this.inflight) return;
    const {origin, destination, transportRaw} = this.view;
    this.view = journeyReducer(this.view, {type: 'RESET'});
    this.dispatch({type: 'PLAN', origin, destination, transport: transportRaw});
    this.enterOffline(origin, destination, transportRaw);
  }

  private enterOffline(origin: string, destination: string, transport: string): void {
    this.offline = true;
    this.offerOffline = false;
    // 离线示意路线：估算一律为 null，坐标只用于满足结构（画线按城市目录取画卷坐标）
    this.dispatch({
      type: 'PLANNED',
      plan: {
        journeyId: 'offline',
        distanceKm: null,
        daysApprox: null,
        waypoints: [
          {name: origin, lat: 0, lng: 0},
          {name: destination, lat: 0, lng: 0},
        ],
        transport: {raw: transport, category: 'other'},
        routeForDisplay: {points: [[0, 0], [1, 1]]},
        capturedAt: new Date().toISOString(),
        disclaimer: '离线示意路线，不含里程与天数估算。',
      },
    });
  }

  nextEvent(): Promise<void> {
    if (!this.view.canRequestEvent || !this.view.journeyId) return this.inflight ?? Promise.resolve();
    return this.run(async () => {
      this.dispatch({type: 'CLEAR_ERROR'});
      if (this.offline) {
        const ev = this.offlineEvents[this.view.completed.length % Math.max(1, this.offlineEvents.length)];
        if (ev) this.dispatch({type: 'EVENT_ARRIVED', event: {...ev, eventId: `${ev.eventId}_${this.view.completed.length}`}});
        return;
      }
      const journeyId = this.view.journeyId!;
      try {
        const created = await this.client.createJourneyEvent({
          journeyId,
          legIndex: this.view.legIndex,
          excludeEventIds: this.view.completed.map((c) => c.eventId),
        });
        this.pendingEventTaskId = created.taskId;
        this.commit();
        await this.collect(created.taskId);
      } catch (err) {
        if (err instanceof QilvApiError && err.code === 'QILV_JOURNEY_ARRIVED') {
          // 服务端已到达（另一处快进过）：走一次到达确认拿统计
          this.dispatch({type: 'FAST_FORWARD'});
          await this.confirmArrival();
          return;
        }
        this.dispatch({type: 'EVENT_FAILED', message: messageOf(err, '路上暂时没遇到什么，再试一次')});
      }
    });
  }

  private async collect(taskId: string): Promise<void> {
    try {
      const out = await this.client.collectEvent(taskId);
      this.pendingEventTaskId = null;
      if (out.status === 'succeeded' && out.event) this.dispatch({type: 'EVENT_ARRIVED', event: out.event});
      else if (out.status === 'failed') this.dispatch({type: 'EVENT_FAILED', message: out.error?.message || '路上的故事没整理好，再试一次'});
      else if (out.status === 'cancelled') this.dispatch({type: 'EVENT_FAILED', message: '这次路上事件已取消'});
      else this.dispatch({type: 'EVENT_FAILED', message: '这一段路暂时没有新鲜事，再走走看'});
    } catch (err) {
      // 结果未知（断线、任务过期）：任务找不到就放弃，其余保留 taskId 以便下次恢复
      if (err instanceof QilvApiError && err.code === 'TASK_NOT_FOUND') this.pendingEventTaskId = null;
      this.dispatch({type: 'EVENT_FAILED', message: messageOf(err, '没取到这段路的故事，再试一次')});
    }
  }

  reply(payload: {choiceId?: string; text?: string}): Promise<void> {
    const current = this.view.current;
    if (!current || !this.view.journeyId) return this.inflight ?? Promise.resolve();
    return this.run(async () => {
      const eventId = current.eventId;
      if (this.offline) {
        this.dispatch({type: 'REPLIED', eventId, reply: '记下了。', nextLegIndex: this.view.legIndex + 1, finished: false});
        return;
      }
      // 同一事件的重试复用同一个 key：第一次其实成功了的话，服务端回放同一个回应而不是 409
      let key = this.replyKeys.get(eventId);
      if (!key) {
        key = idemKey(`reply-${eventId}`);
        this.replyKeys.set(eventId, key);
        // 发请求之前先落盘：请求发出后页面被关 / 刷新，也能用同一个 key 重试
        this.commit();
      }
      try {
        const r = await this.client.replyEvent({journeyId: this.view.journeyId!, eventId, ...payload}, key);
        this.replyKeys.delete(eventId);
        this.dispatch({type: 'REPLIED', eventId, reply: r.reply, nextLegIndex: r.nextLegIndex, finished: r.finished});
      } catch (err) {
        this.dispatch({type: 'REPLY_FAILED', eventId, message: messageOf(err, '回应没送到，再点一次')});
      }
    });
  }

  skip(): void {
    if (this.inflight) return;
    this.dispatch({type: 'SKIP'});
  }

  arrive(): Promise<void> {
    if (this.view.phase !== 'onRoad') return this.inflight ?? Promise.resolve();
    return this.run(async () => {
      this.dispatch({type: 'FAST_FORWARD'});
      await this.confirmArrival();
    });
  }

  private async confirmArrival(): Promise<void> {
    if (this.offline || this.view.journeyId === 'offline') {
      const answered = this.view.completed.filter((c) => !c.skipped).length;
      this.dispatch({type: 'ARRIVED', answeredCount: answered, skippedCount: this.view.completed.length - answered});
      return;
    }
    try {
      const data = await this.client.arrive({journeyId: this.view.journeyId!});
      this.pendingEventTaskId = null;
      this.dispatch({type: 'ARRIVED', answeredCount: data.answeredCount, skippedCount: data.skippedCount});
    } catch (err) {
      this.dispatch({type: 'ARRIVE_FAILED', message: messageOf(err, '到达没确认上，再试一次')});
    }
  }

  pause(): void {
    this.dispatch({type: 'BACK_TO_SANDBOX'});
  }

  resume(): void {
    this.dispatch({type: 'RESUME'});
  }

  reset(): void {
    if (this.inflight) return;
    this.offline = false;
    this.offerOffline = false;
    this.pendingEventTaskId = null;
    this.replyKeys.clear();
    this.view = createJourneyState();
    this.commit();
  }
}
