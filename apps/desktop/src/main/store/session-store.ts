/**
 * 跨重启恢复用的会话记录（计划任务 7）：加密保存最近的会话 token 和进行中任务的最小信息，只在主进程使用，不经 IPC。
 *
 * - 只用系统安全存储（safeStorage）加密；不可用时 save() 什么都不写、load() 返回 unavailable，绝不降级为明文。
 * - 保存的任务字段只够恢复显示和续订：taskId、类型、用户问题（加密保存，用于界面标题）、追问会话、档位、
 *   父任务、创建时间、数据模式、检索角度。不保存回答正文、证据或事件；这些重启后从服务端快照取。
 * - 原子写入（临时文件 + 改名）；读到损坏或解密失败的文件时丢弃并删除，当作没有记录。
 * - token 轮换：每次领到新会话就覆盖保存；服务端拒绝续期后由调用方清掉 token。
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { DataMode, DecisionDepth, DecisionSourceContext, SearchAngle, TaskKind } from '../../shared/api/types';
import type { Cipher } from './memory';
import { readBuffer, writeBuffer } from './json-file';
import { isZhihuUrl } from '../../shared/zhihu/url';

export interface PersistedTask {
  taskId: string;
  kind: TaskKind;
  question: string;
  conversationId: string | null;
  depth: DecisionDepth | null;
  parentTaskId: string | null;
  sourceContext?: DecisionSourceContext | null;
  sourceUrl?: string | null;
  createdAt: string;
  dataMode: DataMode;
  angles?: SearchAngle[];
}

export interface SessionState {
  token: string | null;
  tasks: PersistedTask[];
}

export type LoadResult = { ok: true; state: SessionState } | { ok: false; reason: 'unavailable' };

/** 最多保存多少个进行中的任务。 */
export const PERSIST_MAX_TASKS = 20;
const TOKEN_MAX = 512;
const SOURCE_CONTEXTS: DecisionSourceContext[] = ['panel', 'pet', 'hot-topic', 'high-vote'];
const empty = (): SessionState => ({ token: null, tasks: [] });
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

function sanitizeTask(v: unknown): PersistedTask | null {
  if (!v || typeof v !== 'object') return null;
  const t = v as Record<string, unknown>;
  if (!isStr(t.taskId, 80) || !/^[A-Za-z0-9_-]+$/.test(t.taskId)) return null;
  if (t.kind !== 'ask' && t.kind !== 'decision') return null;
  if (t.dataMode !== 'live' && t.dataMode !== 'cache' && t.dataMode !== 'mock') return null;
  if (!isStr(t.createdAt, 40) || typeof t.question !== 'string') return null;
  return {
    taskId: t.taskId,
    kind: t.kind,
    question: t.question.slice(0, 4000),
    conversationId: isStr(t.conversationId, 80) ? t.conversationId : null,
    depth: t.depth === 'compact' || t.depth === 'full' ? t.depth : null,
    parentTaskId: isStr(t.parentTaskId, 80) ? t.parentTaskId : null,
    ...(SOURCE_CONTEXTS.includes(t.sourceContext as DecisionSourceContext) ? { sourceContext: t.sourceContext as DecisionSourceContext } : {}),
    ...(isZhihuUrl(t.sourceUrl) ? { sourceUrl: t.sourceUrl } : {}),
    createdAt: t.createdAt,
    dataMode: t.dataMode,
    angles: Array.isArray(t.angles) ? (t.angles as SearchAngle[]).filter((a) => a && isStr(a.angleId, 50) && isStr(a.query, 200)).slice(0, 3) : undefined,
  };
}

export class SessionStore {
  private readonly file: string;

  constructor(userData: string, private readonly cipher: Cipher) {
    this.file = join(userData, 'session.bin');
  }

  available(): boolean {
    return this.cipher.available();
  }

  load(): LoadResult {
    if (!this.cipher.available()) return { ok: false, reason: 'unavailable' };
    const buf = readBuffer(this.file);
    if (!buf) return { ok: true, state: empty() };
    try {
      const raw = JSON.parse(this.cipher.decrypt(buf)) as { v?: number; token?: unknown; tasks?: unknown };
      if (raw.v !== 1) throw new Error('version');
      return {
        ok: true,
        state: {
          token: isStr(raw.token, TOKEN_MAX) ? raw.token : null,
          tasks: (Array.isArray(raw.tasks) ? raw.tasks : []).map(sanitizeTask).filter((t): t is PersistedTask => t !== null).slice(0, PERSIST_MAX_TASKS),
        },
      };
    } catch {
      // 损坏、被改动或换了系统账户导致解密失败：丢弃，当作没有记录（不能把旧 token 当真）。
      this.clear();
      return { ok: true, state: empty() };
    }
  }

  /** 保存；安全存储不可用时返回 false 且不写任何文件。 */
  save(state: SessionState): boolean {
    if (!this.cipher.available()) return false;
    const payload = {
      v: 1,
      token: state.token && state.token.length <= TOKEN_MAX ? state.token : null,
      tasks: state.tasks.map(sanitizeTask).filter((t): t is PersistedTask => t !== null).slice(0, PERSIST_MAX_TASKS),
    };
    try {
      writeBuffer(this.file, this.cipher.encrypt(JSON.stringify(payload)));
      return true;
    } catch {
      return false;
    }
  }

  clear(): void {
    try {
      rmSync(this.file, { force: true });
      rmSync(`${this.file}.tmp`, { force: true });
    } catch {
      /* 清除失败不影响运行 */
    }
  }
}
