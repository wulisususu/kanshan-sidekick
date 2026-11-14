/**
 * 通用任务系统类型（规范 §8）。随手问与决策台共用一套 TaskRuntime / SSE / 取消；队友 C 不写第二套 SSE。
 *
 * 业务只需要实现 TaskEngine：在 ctx.signal 未中止时用 ctx.emit() 推送规范事件。
 * - 运行时负责：任务状态存储、事件编号与持久化、断线重放、快照归并、取消、超时后的终态事件；
 * - 引擎正常返回且未发终态事件 → 运行时补发 task.done(succeeded)；
 * - 引擎抛错 → 运行时发 task.error（脱敏）；用户取消后引擎的后续 emit 一律丢弃，也不能再消耗上游额度。
 */
import type { DataMode, TaskEventPayloads, TaskEventType, TaskKind } from '../types.js';

export interface TaskContext<I = unknown> {
  readonly taskId: string;
  readonly kind: TaskKind;
  readonly input: I;
  readonly deviceId: string;
  readonly dataMode: Extract<DataMode, 'live' | 'mock'>;
  readonly parentTaskId: string | null;
  /** 用户取消或任务进入终态时中止；所有上游调用都必须传入它。 */
  readonly signal: AbortSignal;
  emit<T extends TaskEventType>(type: T, data: TaskEventPayloads[T]): void;
  /**
   * 证据集已全部写入（决策引擎在推送最后一批 decision.evidence 之后调用）。
   * 只有标记过的任务才能被深入分析复用；不能用 search.progress 的数字推断（进度可能先于最后一批证据）。
   */
  markEvidenceComplete(): void;
  now(): number;
  /** 可被取消打断的等待；被打断时 resolve(false)。 */
  sleep(ms: number): Promise<boolean>;
}

export type TaskEngine<I = unknown> = (ctx: TaskContext<I>) => Promise<void>;

export interface CreateTaskOptions<I> {
  kind: TaskKind;
  /** 归属凭据（会话的 ownerKey），用于快照 / SSE / 取消的访问控制。 */
  ownerKey: string;
  /** 客户端自报的设备 ID，只用于设备软额度。 */
  deviceId: string;
  dataMode: Extract<DataMode, 'live' | 'mock'>;
  input: I;
  engine: TaskEngine<I>;
  parentTaskId?: string | null;
  conversationId?: string | null;
  /** 深入分析继承父任务的完整证据集时为 true；普通任务由引擎调用 ctx.markEvidenceComplete() 标记。 */
  evidenceComplete?: boolean;
}

export interface StoredEvent {
  seq: number;
  type: TaskEventType;
  occurredAt: string;
  data: unknown;
}

export interface TaskRecordMeta {
  taskId: string;
  kind: TaskKind;
  ownerKey: string;
  deviceId: string;
  dataMode: Extract<DataMode, 'live' | 'mock'>;
  parentTaskId: string | null;
  conversationId: string | null;
  input: unknown;
  lastSeq: number;
  /** 仍保留在事件日志中的最小序号；小于它的游标已过期。 */
  firstSeq: number;
  /** 检索是否完整：只有完整证据集才能被深入分析复用（API-09）。 */
  evidenceComplete: boolean;
  createdAt: number;
  finishedAt: number | null;
}

export const TERMINAL_EVENTS: ReadonlySet<TaskEventType> = new Set(['task.done', 'task.error']);

export function eventId(taskId: string, seq: number): string {
  return `${taskId}:${seq}`;
}

/** 解析 Last-Event-ID（`{taskId}:{seq}`）；格式不对或不属于该任务时返回 null。 */
export function parseEventId(taskId: string, raw: string | undefined): number | null {
  if (!raw) return null;
  const idx = raw.lastIndexOf(':');
  if (idx <= 0 || raw.slice(0, idx) !== taskId) return null;
  const seq = Number(raw.slice(idx + 1));
  return Number.isInteger(seq) && seq >= 0 ? seq : null;
}
