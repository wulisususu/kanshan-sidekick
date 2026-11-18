/**
 * TaskRuntime（队长维护）：任务状态在服务端，SSE 连接状态在客户端，二者严格分离。
 * - 关闭面板、SSE 断线、客户端离线都不会取消任务；只有 cancel() 会；
 * - 任务归属服务端签发的 ownerKey（见 session.ts），不是客户端自报的 deviceId；
 * - 事件按 seq 持久化到 SQLite，支持 Last-Event-ID 重放；保留期过后游标过期（409）；
 * - 进程重启时仍在运行的任务会被标记为 failed（如实说明“服务重启”），不会假装成功；
 * - 清理只删除已结束的任务，运行中的任务不会因为长时间没有事件而消失。
 */
import { EventEmitter } from 'node:events';
import type { Db } from '../db.js';
import { transaction } from '../db.js';
import { taskNotFound, toAppError } from '../errors.js';
import { iso, type Clock } from '../http.js';
import { newId } from '../ids.js';
import type { CancelResult, TaskEventEnvelope, TaskEventPayloads, TaskEventType, TaskKind, TaskSnapshot } from '../types.js';
import { applyEvent, initialSnapshot } from './snapshot.js';
import {
  TERMINAL_EVENTS,
  eventId,
  type CreateTaskOptions,
  type StoredEvent,
  type TaskContext,
  type TaskRecordMeta,
} from './types.js';

export interface TaskRuntimeOptions {
  db: Db;
  clock: Clock;
  eventRetentionMs: number;
  taskRetentionMs: number;
  /** 非生产环境下用契约校验每个事件，尽早发现字段不一致。 */
  validateEvent?: (envelope: TaskEventEnvelope) => string | null;
  /** 引擎异常回调。注意：err 可能含上游请求内容，调用方只能记录脱敏字段（见 core/log.ts）。 */
  onEngineError?: (taskId: string, err: unknown) => void;
}

interface TaskRow {
  task_id: string;
  kind: TaskKind;
  owner_key: string;
  device_id: string;
  status: string;
  data_mode: 'live' | 'mock';
  parent_task_id: string | null;
  conversation_id: string | null;
  input_json: string;
  snapshot_json: string;
  last_seq: number;
  first_seq: number;
  evidence_complete: number;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

export class TaskRuntime {
  private readonly bus = new EventEmitter();
  private readonly running = new Map<string, AbortController>();
  private readonly db: Db;
  private readonly clock: Clock;

  constructor(private readonly opts: TaskRuntimeOptions) {
    this.db = opts.db;
    this.clock = opts.clock;
    this.bus.setMaxListeners(0);
  }

  /** 启动时调用：把上次进程遗留的未结束任务标记为失败。 */
  recoverInterrupted(): number {
    const rows = this.db.prepare('SELECT task_id FROM tasks WHERE finished_at IS NULL').all() as { task_id: string }[];
    for (const r of rows) {
      this.append(r.task_id, 'task.error', { code: 'INTERNAL_ERROR', message: '服务重启，任务已中断，可以重新发起', retryable: true });
    }
    return rows.length;
  }

  create<I>(o: CreateTaskOptions<I>): TaskSnapshot {
    const now = this.clock.now();
    const taskId = newId(o.kind === 'ask' ? 'tsk_ask' : o.kind === 'qilv' ? 'tsk_qilv' : 'tsk_dec');
    const snapshot = initialSnapshot(taskId, o.kind, iso(now));
    this.db
      .prepare(
        `INSERT INTO tasks (task_id, kind, owner_key, device_id, status, data_mode, parent_task_id, conversation_id, input_json, snapshot_json, evidence_complete, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'submitting', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        taskId,
        o.kind,
        o.ownerKey,
        o.deviceId,
        o.dataMode,
        o.parentTaskId ?? null,
        o.conversationId ?? null,
        JSON.stringify(o.input ?? null),
        JSON.stringify(snapshot),
        o.evidenceComplete ? 1 : 0,
        now,
        now,
      );

    const controller = new AbortController();
    this.running.set(taskId, controller);
    const ctx: TaskContext<I> = {
      taskId,
      kind: o.kind,
      input: o.input,
      deviceId: o.deviceId,
      dataMode: o.dataMode,
      parentTaskId: o.parentTaskId ?? null,
      signal: controller.signal,
      emit: (type, data) => {
        if (controller.signal.aborted) return;
        this.append(taskId, type, data);
      },
      markEvidenceComplete: () => {
        if (controller.signal.aborted) return;
        this.db.prepare('UPDATE tasks SET evidence_complete = 1 WHERE task_id = ? AND finished_at IS NULL').run(taskId);
      },
      now: () => this.clock.now(),
      sleep: (ms) =>
        new Promise<boolean>((resolve) => {
          if (controller.signal.aborted) return resolve(false);
          const t = setTimeout(() => {
            controller.signal.removeEventListener('abort', onAbort);
            resolve(true);
          }, Math.max(0, ms));
          const onAbort = () => {
            clearTimeout(t);
            resolve(false);
          };
          controller.signal.addEventListener('abort', onAbort, { once: true });
        }),
    };

    // 先返回 202，再在下一轮事件循环启动引擎；期间被取消（或服务关闭）则根本不启动，不消耗任何上游额度。
    setImmediate(() => {
      if (controller.signal.aborted) return;
      let run: Promise<void>;
      try {
        run = o.engine(ctx);
      } catch (err) {
        run = Promise.reject(err);
      }
      run.then(
        () => {
          if (!controller.signal.aborted) this.append(taskId, 'task.done', { status: 'succeeded', finishedAt: iso(this.clock.now()) });
        },
        (err: unknown) => {
          if (controller.signal.aborted) return;
          this.opts.onEngineError?.(taskId, err);
          const e = toAppError(err);
          this.append(taskId, 'task.error', { code: e.code, message: e.message, retryable: e.retryable });
        },
      );
    });
    return snapshot;
  }

  /** 写入一个事件：持久化、归并快照、广播给在线订阅者。终态之后的事件被丢弃。 */
  private append<T extends TaskEventType>(taskId: string, type: T, data: TaskEventPayloads[T]): StoredEvent | null {
    const occurredAt = iso(this.clock.now());
    const stored = transaction(this.db, () => {
      const row = this.row(taskId);
      if (!row || row.finished_at !== null) return null;
      const seq = row.last_seq + 1;
      // 决策任务的终态事件附带证据集是否完整（契约 V1.1），客户端据此决定是否提供“深入分析”。
      const payload = TERMINAL_EVENTS.has(type) && row.kind === 'decision' ? { ...data, evidenceComplete: row.evidence_complete === 1 } : data;
      const event: StoredEvent = { seq, type, occurredAt, data: payload };
      if (this.opts.validateEvent) {
        const problem = this.opts.validateEvent(this.envelope(taskId, event));
        if (problem) throw new Error(`事件 ${type} 不符合契约：${problem}`);
      }
      const snapshot = applyEvent(JSON.parse(row.snapshot_json) as TaskSnapshot, event);
      const now = this.clock.now();
      const terminal = TERMINAL_EVENTS.has(type);
      this.db.prepare('INSERT INTO task_events (task_id, seq, type, occurred_at, data_json) VALUES (?, ?, ?, ?, ?)').run(taskId, seq, type, occurredAt, JSON.stringify(payload));
      this.db
        .prepare('UPDATE tasks SET last_seq = ?, status = ?, snapshot_json = ?, updated_at = ?, finished_at = ? WHERE task_id = ?')
        .run(seq, snapshot.status, JSON.stringify(snapshot), now, terminal ? now : null, taskId);
      return event;
    });
    if (!stored) return null;
    if (TERMINAL_EVENTS.has(type)) {
      this.running.get(taskId)?.abort();
      this.running.delete(taskId);
    }
    this.bus.emit(taskId, stored);
    return stored;
  }

  private row(taskId: string): TaskRow | undefined {
    return this.db.prepare('SELECT * FROM tasks WHERE task_id = ?').get(taskId) as TaskRow | undefined;
  }

  /** 按归属读取任务；不属于该 ownerKey 的任务与不存在一样返回 404，不泄露存在性。 */
  private owned(taskId: string, ownerKey: string): TaskRow {
    const row = this.row(taskId);
    if (!row || row.owner_key !== ownerKey) throw taskNotFound();
    return row;
  }

  meta(taskId: string, ownerKey: string): TaskRecordMeta {
    const row = this.owned(taskId, ownerKey);
    return {
      taskId: row.task_id,
      kind: row.kind,
      ownerKey: row.owner_key,
      deviceId: row.device_id,
      dataMode: row.data_mode,
      parentTaskId: row.parent_task_id,
      conversationId: row.conversation_id,
      input: JSON.parse(row.input_json) as unknown,
      lastSeq: row.last_seq,
      firstSeq: row.first_seq,
      evidenceComplete: row.evidence_complete === 1,
      createdAt: row.created_at,
      finishedAt: row.finished_at,
    };
  }

  /** 快照（API-10）。决策任务附带 evidenceComplete：读时从 evidence_complete 列取，重连、重启后都一致。 */
  snapshot(taskId: string, ownerKey: string): { snapshot: TaskSnapshot; dataMode: 'live' | 'mock' } {
    const row = this.owned(taskId, ownerKey);
    const snap = JSON.parse(row.snapshot_json) as TaskSnapshot;
    // 快照与 last_seq 在同一事务里更新：lastEventId 指出这份快照已包含到哪个事件，客户端从这里续订不会重复。
    const withCursor = { ...snap, lastEventId: row.last_seq > 0 ? `${row.task_id}:${row.last_seq}` : null };
    return { snapshot: row.kind === 'decision' ? { ...withCursor, evidenceComplete: row.evidence_complete === 1 } : withCursor, dataMode: row.data_mode };
  }

  /** 用户主动取消（API-12）：幂等；已结束的任务保持原状态。 */
  cancel(taskId: string, ownerKey: string): CancelResult {
    this.owned(taskId, ownerKey);
    this.append(taskId, 'task.done', { status: 'cancelled', finishedAt: iso(this.clock.now()) });
    const { snapshot } = this.snapshot(taskId, ownerKey);
    return { taskId, status: snapshot.status, updatedAt: snapshot.updatedAt };
  }

  /** 读取 seq > afterSeq 的已保留事件。 */
  eventsAfter(taskId: string, afterSeq: number): StoredEvent[] {
    const rows = this.db
      .prepare('SELECT seq, type, occurred_at, data_json FROM task_events WHERE task_id = ? AND seq > ? ORDER BY seq')
      .all(taskId, afterSeq) as { seq: number; type: TaskEventType; occurred_at: string; data_json: string }[];
    return rows.map((r) => ({ seq: r.seq, type: r.type, occurredAt: r.occurred_at, data: JSON.parse(r.data_json) as unknown }));
  }

  subscribe(taskId: string, listener: (e: StoredEvent) => void): () => void {
    this.bus.on(taskId, listener);
    return () => this.bus.off(taskId, listener);
  }

  envelope(taskId: string, e: StoredEvent): TaskEventEnvelope {
    return { eventId: eventId(taskId, e.seq), taskId, type: e.type, occurredAt: e.occurredAt, data: e.data } as TaskEventEnvelope;
  }

  isRunning(taskId: string): boolean {
    return this.running.has(taskId);
  }

  /**
   * 清理（只针对已结束的任务）：结束超过 eventRetention 的删除事件日志（之后续传返回 409），
   * 结束超过 taskRetention 的整体删除（之后 GET 返回 404，客户端视为结果未知）。
   */
  prune(): { events: number; tasks: number } {
    const now = this.clock.now();
    return transaction(this.db, () => {
      const expired = this.db
        .prepare('SELECT task_id, last_seq FROM tasks WHERE finished_at IS NOT NULL AND finished_at <= ? AND first_seq <= last_seq')
        .all(now - this.opts.eventRetentionMs) as { task_id: string; last_seq: number }[];
      let events = 0;
      for (const t of expired) {
        events += Number(this.db.prepare('DELETE FROM task_events WHERE task_id = ?').run(t.task_id).changes);
        this.db.prepare('UPDATE tasks SET first_seq = ? WHERE task_id = ?').run(t.last_seq + 1, t.task_id);
      }
      const tasks = Number(this.db.prepare('DELETE FROM tasks WHERE finished_at IS NOT NULL AND finished_at <= ?').run(now - this.opts.taskRetentionMs).changes);
      return { events, tasks };
    });
  }

  /** 关闭服务时中止仍在运行的引擎（不写取消事件：重启后由 recoverInterrupted 如实标记）。 */
  shutdown(): void {
    for (const c of this.running.values()) c.abort();
    this.running.clear();
  }
}
