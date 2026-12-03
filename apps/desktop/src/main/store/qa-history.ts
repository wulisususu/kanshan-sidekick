/**
 * 随手问会话历史（P1）：终态 ask 任务按会话加密存本机，跨重启可找回。
 * 与 memories.bin / drafts.bin 同策略：safeStorage 整体加密、原子写、不可用时只留内存不降级明文。
 */
import { join } from 'node:path';
import type { TaskView } from '../../shared/task/model';
import { isLegacyAskAnswer } from '../../shared/text/legacy-ask-answer';
import type { Cipher } from './memory';
import { readBuffer, writeBuffer } from './json-file';

export type { Cipher };

/** 最多保留的会话段数；整段淘汰最旧会话。 */
export const MAX_CONVERSATIONS = 20;
const VERSION = 1;

interface FileShape {
  v: number;
  tasks: TaskView[];
}

function isStoredTask(v: unknown): v is TaskView {
  if (!v || typeof v !== 'object') return false;
  const t = v as Partial<TaskView>;
  return (
    typeof t.taskId === 'string' &&
    t.taskId.length > 0 &&
    t.kind === 'ask' &&
    typeof t.conversationId === 'string' &&
    t.conversationId.length > 0 &&
    typeof t.question === 'string' &&
    typeof t.createdAt === 'string' &&
    typeof t.updatedAt === 'string' &&
    (t.status === 'succeeded' || t.status === 'failed') &&
    (t.dataMode === 'live' || t.dataMode === 'cache') &&
    typeof t.answer === 'string' &&
    !isLegacyAskAnswer(t.answer) &&
    Array.isArray(t.sources) &&
    Array.isArray(t.evidence) &&
    Array.isArray(t.angles)
  );
}

function activityOf(view: TaskView): number {
  const at = Date.parse(view.createdAt);
  return Number.isFinite(at) ? at : 0;
}

export class QaHistoryStore {
  private readonly file: string;
  private readonly items = new Map<string, TaskView>();
  private loaded = false;

  constructor(userData: string, private readonly cipher: Cipher) {
    this.file = join(userData, 'qa-history.bin');
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.cipher.available()) return;
    const buf = readBuffer(this.file);
    if (!buf) return;
    try {
      const raw = JSON.parse(this.cipher.decrypt(buf)) as Partial<FileShape> | null;
      if (!raw || raw.v !== VERSION || !Array.isArray(raw.tasks)) return;
      for (const task of raw.tasks) if (isStoredTask(task)) this.items.set(task.taskId, task);
      this.trim();
      if (this.items.size !== raw.tasks.length) this.persist();
    } catch {
      // 解不开就当没有历史（坏文件不阻塞功能）
    }
  }

  private persist(): void {
    if (!this.cipher.available()) return;
    try {
      const data: FileShape = { v: VERSION, tasks: [...this.items.values()] };
      writeBuffer(this.file, this.cipher.encrypt(JSON.stringify(data)));
    } catch {
      // 写不进去只影响跨重启恢复，本会话仍在
    }
  }

  /** 整段淘汰最旧会话，按会话内最后一条任务的 createdAt 计算活动时间。 */
  private trim(): void {
    const last = new Map<string, number>();
    for (const task of this.items.values()) {
      const id = task.conversationId!;
      last.set(id, Math.max(last.get(id) ?? 0, activityOf(task)));
    }
    if (last.size <= MAX_CONVERSATIONS) return;
    const keep = new Set(
      [...last.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_CONVERSATIONS)
        .map(([id]) => id),
    );
    for (const [taskId, task] of this.items) if (!keep.has(task.conversationId!)) this.items.delete(taskId);
  }

  /** 只记录终态且未取消的 ask；同一 taskId 覆盖，不产生重复。 */
  record(view: TaskView): void {
    if (!isStoredTask(view)) return;
    this.ensureLoaded();
    this.items.set(view.taskId, view);
    this.trim();
    this.persist();
  }

  /** 按创建时间从新到旧返回，供 taskList 合并。 */
  views(): TaskView[] {
    this.ensureLoaded();
    return [...this.items.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  remove(conversationId: string): number {
    this.ensureLoaded();
    let n = 0;
    for (const [taskId, task] of this.items) {
      if (task.conversationId === conversationId) {
        this.items.delete(taskId);
        n++;
      }
    }
    if (n > 0) this.persist();
    return n;
  }

  clearAll(): number {
    this.ensureLoaded();
    const n = this.items.size;
    this.items.clear();
    if (n > 0) this.persist();
    return n;
  }
}
