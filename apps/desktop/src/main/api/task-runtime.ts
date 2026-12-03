/**
 * 任务运行时（主进程）：按 task_id 持有订阅，与面板、窗口、组件生命周期无关。
 * 关闭面板、隐藏桌宠、SSE 断线都不会取消任务；只有 cancel() 会（接口规范 API-12）。
 */
import type { ApiResult, DataMode, DecisionDepth, DecisionSourceContext, SearchAngle, TaskCreated, TaskKind, ZhihuEvidence } from '../../shared/api/types';
import { isTerminal } from '../../shared/api/types';
import {
  applyEvent,
  applySnapshot,
  applyStream,
  createTaskView,
  markCancelled,
  markNotFound,
  type TaskView,
} from '../../shared/task/model';
import type { ApiClient } from './client';
import type { PersistedTask } from '../store/session-store';

export const RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
const POLL_MS = 3_000;
const MAX_TERMINAL_KEPT = 30;

export interface TaskRuntimeOptions {
  client: () => ApiClient;
  onUpdate: (view: TaskView) => void;
  onFinished?: (view: TaskView) => void;
  now?: () => number;
  delays?: number[];
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

interface Entry {
  view: TaskView;
  abort: AbortController;
  running: boolean;
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    }, { once: true });
  });

export interface TaskMeta {
  kind: TaskKind;
  question: string;
  depth?: DecisionDepth | null;
  parentTaskId?: string | null;
  sourceContext?: DecisionSourceContext | null;
  sourceUrl?: string | null;
  angles?: SearchAngle[];
  evidence?: ZhihuEvidence[];
}

export class TaskRuntime {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => number;
  private readonly delays: number[];
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(private readonly opts: TaskRuntimeOptions) {
    this.now = opts.now ?? Date.now;
    this.delays = opts.delays ?? RECONNECT_DELAYS_MS;
    this.sleep = opts.sleep ?? defaultSleep;
  }

  list(): TaskView[] {
    return [...this.entries.values()].map((e) => e.view).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(taskId: string): TaskView | null {
    return this.entries.get(taskId)?.view ?? null;
  }

  /** 删除本机历史时同步移出已结束的 ask；进行中的任务保留，结束后由 record 重新写入历史。 */
  forgetConversation(conversationId: string): number {
    if (!conversationId) return 0;
    let n = 0;
    for (const [taskId, entry] of this.entries) {
      if (entry.view.kind === 'ask' && entry.view.conversationId === conversationId && isTerminal(entry.view.status)) {
        this.entries.delete(taskId);
        n++;
      }
    }
    return n;
  }

  forgetTerminalAsk(): number {
    let n = 0;
    for (const [taskId, entry] of this.entries) {
      if (entry.view.kind === 'ask' && isTerminal(entry.view.status)) {
        this.entries.delete(taskId);
        n++;
      }
    }
    return n;
  }

  /** 登记服务端已创建的任务并开始订阅。 */
  track(created: TaskCreated, meta: TaskMeta, dataMode: DataMode): TaskView {
    const view = createTaskView({
      taskId: created.taskId,
      kind: meta.kind,
      question: meta.question,
      conversationId: created.conversationId ?? null,
      depth: meta.depth ?? null,
      parentTaskId: meta.parentTaskId ?? null,
      sourceContext: meta.sourceContext ?? null,
      sourceUrl: meta.sourceUrl ?? null,
      createdAt: created.createdAt,
      dataMode,
      angles: meta.angles,
      evidence: meta.evidence,
      now: this.now(),
    });
    const entry: Entry = { view, abort: new AbortController(), running: false };
    this.entries.set(view.taskId, entry);
    this.prune();
    this.emit(entry);
    void this.subscribe(entry);
    return view;
  }

  /**
   * 应用重启后恢复上次进行中的任务（计划任务 7）：先查快照（服务端为准），没结束就从快照的 lastEventId 续订，
   * 不重复追加正文、不重新提交、不额外扣额度。快照 404（过了保留期 / 会话没能续上）→ 结果未知；
   * 网络不通 → 连接已断、结果未知，联网或用户点“重新连接”后再同步。
   */
  restore(tasks: PersistedTask[]): void {
    for (const t of tasks) {
      if (t.dataMode === 'mock' || this.entries.has(t.taskId)) continue;
      const view = { ...createTaskView({ ...t, now: this.now() }), restored: true };
      const entry: Entry = { view, abort: new AbortController(), running: false };
      this.entries.set(t.taskId, entry);
      this.emit(entry);
      void (async () => {
        const r = await this.syncSnapshot(entry);
        if (r === 'ok') {
          if (!isTerminal(entry.view.status)) void this.subscribe(entry);
        } else {
          this.set(entry, applyStream(entry.view, 'disconnected'));
        }
      })();
    }
  }

  /** 需要跨重启保存的任务：还没结束的真实任务（演示任务不保存）。 */
  persistable(): PersistedTask[] {
    return [...this.entries.values()]
      .map((e) => e.view)
      .filter((v) => !isTerminal(v.status) && v.dataMode !== 'mock')
      .map((v) => ({ taskId: v.taskId, kind: v.kind, question: v.question, conversationId: v.conversationId, depth: v.depth, parentTaskId: v.parentTaskId, sourceContext: v.sourceContext, sourceUrl: v.sourceUrl, createdAt: v.createdAt, dataMode: v.dataMode, angles: v.angles }));
  }

  /** 用户点击“取消分析 / 停止生成”。 */
  async cancel(taskId: string): Promise<ApiResult<TaskView>> {
    const entry = this.entries.get(taskId);
    if (!entry) return { ok: false, error: { code: 'TASK_NOT_FOUND', message: '任务查询不到', retryable: false }, status: 404 };
    if (isTerminal(entry.view.status)) return { ok: true, data: entry.view, meta: { requestId: 'local', dataMode: entry.view.dataMode, servedAt: new Date(this.now()).toISOString() } };
    const r = await this.opts.client().cancel(taskId);
    if (!r.ok) return r;
    if (r.data.status === 'cancelled') {
      this.set(entry, markCancelled(entry.view, r.data.updatedAt));
      entry.abort.abort();
    }
    return { ok: true, data: entry.view, meta: r.meta };
  }

  /** 手动重新同步（“重新连接”按钮、网络恢复、重新打开面板）。 */
  async resync(taskId: string): Promise<void> {
    const entry = this.entries.get(taskId);
    if (!entry || isTerminal(entry.view.status)) return;
    await this.syncSnapshot(entry);
    if (!entry.running && !isTerminal(entry.view.status)) {
      entry.abort = new AbortController();
      void this.subscribe(entry);
    }
  }

  /** 网络恢复时，对所有连接已放弃的任务重试。 */
  retryDisconnected(): void {
    for (const e of this.entries.values()) {
      if (!isTerminal(e.view.status) && e.view.stream === 'disconnected') void this.resync(e.view.taskId);
    }
  }

  dispose(): void {
    for (const e of this.entries.values()) e.abort.abort();
  }

  // ---------- 内部 ----------

  private emit(entry: Entry): void {
    this.opts.onUpdate(entry.view);
  }

  private set(entry: Entry, view: TaskView): void {
    const wasTerminal = isTerminal(entry.view.status);
    if (view === entry.view) return;
    entry.view = view;
    this.emit(entry);
    if (!wasTerminal && isTerminal(view.status)) this.opts.onFinished?.(view);
  }

  private async syncSnapshot(entry: Entry): Promise<'ok' | 'not-found' | 'error'> {
    const r = await this.opts.client().getTask(entry.view.taskId);
    if (r.ok) {
      this.set(entry, applySnapshot(entry.view, r.data, this.now()));
      return 'ok';
    }
    if (r.error.code === 'TASK_NOT_FOUND') {
      this.set(entry, markNotFound(entry.view));
      return 'not-found';
    }
    return 'error';
  }

  private async subscribe(entry: Entry): Promise<void> {
    if (entry.running) return;
    entry.running = true;
    const signal = entry.abort.signal;
    let attempt = 0;
    try {
      while (!signal.aborted && !isTerminal(entry.view.status)) {
        const end = await this.opts.client().streamEvents(entry.view.taskId, entry.view.lastEventId, signal, {
          onOpen: () => {
            attempt = 0;
            this.set(entry, applyStream(entry.view, 'connected'));
          },
          onActivity: () => {
            entry.view = { ...entry.view, lastDataAt: this.now() };
          },
          onEvent: (env) => this.set(entry, applyEvent(entry.view, env, this.now())),
        });
        if (signal.aborted || isTerminal(entry.view.status)) break;
        if (end.kind === 'error' && end.error.code === 'TASK_NOT_FOUND') {
          this.set(entry, applyStream(markNotFound(entry.view), 'disconnected'));
          break;
        }
        if (end.kind === 'error' && end.error.code === 'EVENT_CURSOR_EXPIRED') {
          // 游标不可续传：改为轮询快照，不取消任务
          await this.pollUntilDone(entry, signal);
          break;
        }
        // 断开（含服务端提前关闭流）：只改连接状态
        if (attempt >= this.delays.length) {
          this.set(entry, applyStream(entry.view, 'disconnected'));
          break;
        }
        this.set(entry, applyStream(entry.view, 'reconnecting'));
        await this.sleep(this.delays[attempt++], signal);
      }
    } finally {
      entry.running = false;
    }
  }

  private async pollUntilDone(entry: Entry, signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted && !isTerminal(entry.view.status)) {
      const r = await this.syncSnapshot(entry);
      if (r === 'not-found') {
        this.set(entry, applyStream(entry.view, 'disconnected'));
        return;
      }
      if (r === 'error') {
        failures++;
        this.set(entry, applyStream(entry.view, failures >= this.delays.length ? 'disconnected' : 'reconnecting'));
        if (failures >= this.delays.length) return;
      } else {
        failures = 0;
        this.set(entry, applyStream(entry.view, 'connected'));
      }
      await this.sleep(POLL_MS, signal);
    }
  }

  private prune(): void {
    const terminal = [...this.entries.values()].filter((e) => isTerminal(e.view.status));
    if (terminal.length <= MAX_TERMINAL_KEPT) return;
    terminal
      .sort((a, b) => a.view.updatedAt.localeCompare(b.view.updatedAt))
      .slice(0, terminal.length - MAX_TERMINAL_KEPT)
      .forEach((e) => this.entries.delete(e.view.taskId));
  }
}
