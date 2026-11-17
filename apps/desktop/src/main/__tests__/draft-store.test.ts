import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DraftStore, DRAFT_RETENTION_MS, type Cipher } from '../store/draft-store';

const xorCipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (s: string) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)),
  decrypt: (b: Buffer) => Buffer.from(b.map((x: number) => x ^ 0x5a)).toString('utf8'),
});

const KEY = 'quick-ask';

describe('草稿本机存储（P1 连续性）', () => {
  it('读写往返、单条清除、一键清除计数；落盘内容不是明文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new DraftStore(dir, xorCipher());
    store.set(KEY, '帮我看看这段长问题……');
    store.set('decision', '去大厂还是创业公司');
    expect(store.get(KEY)).toBe('帮我看看这段长问题……');
    expect(readFileSync(join(dir, 'drafts.bin')).toString('utf8')).not.toContain('帮我看看');
    // 空内容等同清除
    store.set(KEY, '   ');
    expect(store.get(KEY)).toBeNull();
    expect(store.get('decision')).toBe('去大厂还是创业公司');
    expect(store.clearAll()).toBe(1);
    expect(store.get('decision')).toBeNull();
  });

  it('同一个文件重新打开能读回（跨面板重开场景）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    new DraftStore(dir, xorCipher()).set(KEY, '写了一半的问题');
    expect(new DraftStore(dir, xorCipher()).get(KEY)).toBe('写了一半的问题');
  });

  it('超过 30 天没更新的草稿在加载时清掉，新草稿保留', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const now = Date.now();
    const stale = new DraftStore(dir, xorCipher(), () => now - DRAFT_RETENTION_MS - 1000);
    stale.set(KEY, '很早的草稿');
    const fresh = new DraftStore(dir, xorCipher(), () => now);
    fresh.set('memory-form', '{"topic":"新表单"}');
    // 用真实时钟重开：过期的 quick-ask 没了，没过期的 memory-form 还在
    const reopened = new DraftStore(dir, xorCipher());
    expect(reopened.get(KEY)).toBeNull();
    expect(reopened.get('memory-form')).toBe('{"topic":"新表单"}');
  });

  it('系统安全存储不可用：只留内存、不写盘，且不降级明文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new DraftStore(dir, xorCipher(false));
    store.set(KEY, '会话内的草稿');
    expect(store.get(KEY)).toBe('会话内的草稿');
    expect(existsSync(join(dir, 'drafts.bin'))).toBe(false);
  });

  it('非法 key 与超大内容被拒绝', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new DraftStore(dir, xorCipher());
    store.set('../prefs', 'x');
    store.set('UPPER', 'x');
    store.set(KEY, 'x'.repeat(9000));
    expect(store.get('../prefs')).toBeNull();
    expect(store.get('UPPER')).toBeNull();
    expect(store.get(KEY)).toBeNull();
  });
});
