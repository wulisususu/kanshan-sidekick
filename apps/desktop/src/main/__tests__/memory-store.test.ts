import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryStore, type Cipher } from '../store/memory';

const xorCipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (s) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)),
  decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8'),
});

describe('看山记得本机存储', () => {
  it('增删改查，落盘内容不是明文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new MemoryStore(dir, xorCipher());
    const c = store.create({ topic: '第一份工作选哪', choice: '大厂', concerns: '边缘岗', nextStep: '问学长', revisitAt: '2026-12-01', sourceTaskId: null });
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(readFileSync(join(dir, 'memories.bin')).toString('utf8')).not.toContain('第一份工作');
    const u = store.update(c.data.memoryId, { status: 'muted' });
    expect(u.ok && u.data.status).toBe('muted');
    expect(store.remove(c.data.memoryId).ok).toBe(true);
    const l = store.list();
    expect(l.ok && l.data).toHaveLength(0);
  });
  it('系统安全存储不可用时报错，不写明文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new MemoryStore(dir, xorCipher(false));
    const r = store.create({ topic: 't', choice: '', concerns: '', nextStep: '', revisitAt: null, sourceTaskId: null });
    expect(r).toEqual({ ok: false, reason: 'storage-unavailable' });
  });
});
