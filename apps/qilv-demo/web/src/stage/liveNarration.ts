import type {QilvApiClient} from '../api/QilvApiClient';
import {QilvApiError, type QilvLineEvent, type SourceCard} from '../api/types';

/**
 * 景点实时讲解（I3-2）：知乎检索 → 刘看山台词，逐句可溯源。
 *
 * 与原有的静态脚本、配音完全分开：静态台词照常播放；实时讲解只以文字形式显示在来源抽屉里，
 * 不配任何录音（不能用旧录音冒充动态生成的台词）。状态按场景保存在这里，抽屉开关不丢；
 * taskId 记在 sessionStorage，刷新后按 taskId 重新订阅或查快照恢复。
 */
export type LiveStatus = 'idle' | 'loading' | 'streaming' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';

export type LiveNarrationView = {
  status: LiveStatus;
  taskId: string | null;
  lines: QilvLineEvent[];
  /** 来源 url → 来源卡 */
  sources: Record<string, SourceCard>;
  error: string | null;
  /** 结果来自任务快照（断线 / 游标过期后的恢复） */
  fromSnapshot: boolean;
};

const IDLE: LiveNarrationView = {status: 'idle', taskId: null, lines: [], sources: {}, error: null, fromSnapshot: false};

export interface TaskIndex {
  get(sceneId: string): string | null;
  set(sceneId: string, taskId: string | null): void;
}

export function memoryTaskIndex(): TaskIndex {
  const m = new Map<string, string>();
  return {get: (k) => m.get(k) ?? null, set: (k, v) => (v ? m.set(k, v) : m.delete(k))};
}

const KEY = 'qilv.narrationTasks';
export function webTaskIndex(): TaskIndex {
  const read = (): Record<string, string> => {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, string>;
    } catch {
      return {};
    }
  };
  return {
    get: (k) => read()[k] ?? null,
    set: (k, v) => {
      const m = read();
      if (v) m[k] = v;
      else delete m[k];
      sessionStorage.setItem(KEY, JSON.stringify(m));
    },
  };
}

const errorText = (err: unknown): string => {
  if (err instanceof QilvApiError) {
    if (err.code === 'NETWORK_ERROR' || !err.fromServer) return '连不上看山服务，稍后再试';
    if (err.code === 'TASK_NOT_FOUND') return '这次讲解已过期，重新查一次吧';
    return err.message && err.message !== err.code ? err.message : '讲解没成功，稍后再试';
  }
  return '讲解没成功，稍后再试';
};

export class LiveNarrationStore {
  private readonly client: QilvApiClient;
  private readonly index: TaskIndex;
  private readonly views = new Map<string, LiveNarrationView>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();

  constructor(opts: {client: QilvApiClient; index?: TaskIndex}) {
    this.client = opts.client;
    this.index = opts.index ?? memoryTaskIndex();
  }

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  get = (sceneId: string): LiveNarrationView => this.views.get(sceneId) ?? IDLE;

  private set(sceneId: string, patch: Partial<LiveNarrationView>): void {
    this.views.set(sceneId, {...this.get(sceneId), ...patch});
    for (const cb of this.listeners) cb();
  }

  /** 发起讲解；同一场景进行中时复用 */
  start(sceneId: string): Promise<void> {
    const cur = this.running.get(sceneId);
    if (cur) return cur;
    const p = (async () => {
      this.set(sceneId, {...IDLE, status: 'loading'});
      let taskId: string;
      try {
        taskId = (await this.client.createNarration({sceneId})).taskId;
      } catch (err) {
        this.set(sceneId, {status: 'failed', error: errorText(err)});
        return;
      }
      this.index.set(sceneId, taskId);
      await this.follow(sceneId, taskId);
    })().finally(() => this.running.delete(sceneId));
    this.running.set(sceneId, p);
    return p;
  }

  /** 刷新后恢复：有保存的 taskId 且本场景还没有结果时，重新订阅（必要时查快照） */
  resume(sceneId: string): Promise<void> {
    if (this.running.has(sceneId) || this.get(sceneId).status !== 'idle') return this.running.get(sceneId) ?? Promise.resolve();
    const taskId = this.index.get(sceneId);
    if (!taskId) return Promise.resolve();
    const p = this.follow(sceneId, taskId).finally(() => this.running.delete(sceneId));
    this.running.set(sceneId, p);
    return p;
  }

  async cancel(sceneId: string): Promise<void> {
    const taskId = this.get(sceneId).taskId;
    if (!taskId) return;
    try {
      await this.client.cancel(taskId); // 结果以事件流的终态为准（cancelled）
    } catch (err) {
      this.set(sceneId, {error: errorText(err)});
    }
  }

  private async follow(sceneId: string, taskId: string): Promise<void> {
    this.set(sceneId, {status: 'streaming', taskId, error: null});
    const lines = new Map<number, QilvLineEvent>();
    try {
      const r = await this.client.collectNarration(taskId, {
        onLine: (l) => {
          lines.set(l.index, l);
          this.set(sceneId, {lines: [...lines.values()].sort((a, b) => a.index - b.index)});
        },
        onSources: (s) => this.set(sceneId, {sources: Object.fromEntries(s.map((c) => [c.url, c]))}),
      });
      this.set(sceneId, {
        status: r.status,
        lines: r.lines,
        sources: r.sources,
        fromSnapshot: r.fromSnapshot,
        error: r.status === 'failed' ? r.error?.message || '讲解没成功，稍后再试' : null,
      });
    } catch (err) {
      const unknown = err instanceof QilvApiError && (err.code === 'STREAM_INTERRUPTED' || err.code === 'NETWORK_ERROR');
      if (err instanceof QilvApiError && err.code === 'TASK_NOT_FOUND') this.index.set(sceneId, null);
      this.set(sceneId, {status: unknown ? 'interrupted' : 'failed', error: unknown ? '和看山服务的连接断了，结果未知，可以稍后再查' : errorText(err)});
    }
  }
}
