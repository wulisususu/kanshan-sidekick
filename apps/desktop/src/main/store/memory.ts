/**
 * 看山记得：本机加密存储（safeStorage），不上传服务端（接口规范第 9 节）。
 * 系统安全存储不可用时直接报错，不降级为明文（INTERACTION_MAP 13）。
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { KanshanMemory, MemoryDraft, MemoryResult } from '../../shared/memory';
import { readBuffer, writeBuffer } from './json-file';

export interface Cipher {
  available(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

const MAX = 200;
const clip = (s: unknown, n: number): string => (typeof s === 'string' ? Array.from(s.trim()).slice(0, n).join('') : '');

export class MemoryStore {
  private readonly file: string;

  constructor(userData: string, private readonly cipher: Cipher, private readonly now: () => Date = () => new Date()) {
    this.file = join(userData, 'memories.bin');
  }

  available(): boolean {
    return this.cipher.available();
  }

  private load(): MemoryResult<KanshanMemory[]> {
    if (!this.cipher.available()) return { ok: false, reason: 'storage-unavailable' };
    const buf = readBuffer(this.file);
    if (!buf) return { ok: true, data: [] };
    try {
      const list = JSON.parse(this.cipher.decrypt(buf)) as KanshanMemory[];
      return { ok: true, data: Array.isArray(list) ? list : [] };
    } catch {
      return { ok: false, reason: 'io-error' };
    }
  }

  private save(list: KanshanMemory[]): MemoryResult<true> {
    if (!this.cipher.available()) return { ok: false, reason: 'storage-unavailable' };
    try {
      writeBuffer(this.file, this.cipher.encrypt(JSON.stringify(list)));
      return { ok: true, data: true };
    } catch {
      return { ok: false, reason: 'io-error' };
    }
  }

  list(): MemoryResult<KanshanMemory[]> {
    return this.load();
  }

  create(draft: MemoryDraft): MemoryResult<KanshanMemory> {
    const topic = clip(draft.topic, 120);
    if (!topic) return { ok: false, reason: 'invalid' };
    const r = this.load();
    if (!r.ok) return r;
    if (r.data.length >= MAX) return { ok: false, reason: 'invalid' };
    const at = this.now().toISOString();
    const m: KanshanMemory = {
      memoryId: randomUUID(),
      topic,
      choice: clip(draft.choice, 500),
      concerns: clip(draft.concerns, 500),
      nextStep: clip(draft.nextStep, 500),
      revisitAt: /^\d{4}-\d{2}-\d{2}$/.test(draft.revisitAt ?? '') ? draft.revisitAt : null,
      status: 'active',
      sourceTaskId: typeof draft.sourceTaskId === 'string' ? draft.sourceTaskId : null,
      createdAt: at,
      updatedAt: at,
      lastRemindedOn: null,
    };
    const w = this.save([m, ...r.data]);
    return w.ok ? { ok: true, data: m } : w;
  }

  update(id: string, patch: Partial<MemoryDraft> & { status?: KanshanMemory['status']; lastRemindedOn?: string | null }): MemoryResult<KanshanMemory> {
    const r = this.load();
    if (!r.ok) return r;
    const i = r.data.findIndex((m) => m.memoryId === id);
    if (i < 0) return { ok: false, reason: 'not-found' };
    const cur = r.data[i];
    const next: KanshanMemory = {
      ...cur,
      topic: patch.topic !== undefined ? clip(patch.topic, 120) || cur.topic : cur.topic,
      choice: patch.choice !== undefined ? clip(patch.choice, 500) : cur.choice,
      concerns: patch.concerns !== undefined ? clip(patch.concerns, 500) : cur.concerns,
      nextStep: patch.nextStep !== undefined ? clip(patch.nextStep, 500) : cur.nextStep,
      revisitAt: patch.revisitAt !== undefined ? (patch.revisitAt && /^\d{4}-\d{2}-\d{2}$/.test(patch.revisitAt) ? patch.revisitAt : null) : cur.revisitAt,
      status: patch.status ?? cur.status,
      lastRemindedOn: patch.lastRemindedOn !== undefined ? patch.lastRemindedOn : cur.lastRemindedOn,
      updatedAt: this.now().toISOString(),
    };
    const list = r.data.slice();
    list[i] = next;
    const w = this.save(list);
    return w.ok ? { ok: true, data: next } : w;
  }

  remove(id: string): MemoryResult<true> {
    const r = this.load();
    if (!r.ok) return r;
    const list = r.data.filter((m) => m.memoryId !== id);
    if (list.length === r.data.length) return { ok: false, reason: 'not-found' };
    return this.save(list);
  }

  clear(): MemoryResult<number> {
    const r = this.load();
    if (!r.ok) return r;
    const w = this.save([]);
    return w.ok ? { ok: true, data: r.data.length } : w;
  }
}
