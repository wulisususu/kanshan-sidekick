import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTaskView, type TaskView } from '../../shared/task/model';
import { MAX_CONVERSATIONS, QaHistoryStore, type Cipher } from '../store/qa-history';

const xorCipher = (available = true): Cipher => ({
  available: () => available,
  encrypt: (s: string) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)),
  decrypt: (b: Buffer) => Buffer.from(b.map((x: number) => x ^ 0x5a)).toString('utf8'),
});

function ask(id: string, conversationId: string | null, createdAt: string, status: TaskView['status'] = 'succeeded', question = '问题'): TaskView {
  const v = createTaskView({ taskId: id, kind: 'ask', question, conversationId, createdAt, dataMode: 'live', now: 0 });
  return { ...v, status, updatedAt: createdAt, answer: '答案', sources: [], evidence: [], angles: [] };
}

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();

describe('随手问会话历史本机存储（P1 找回）', () => {
  it('只记录终态 ask，按 taskId 幂等覆盖，cancelled / decision / 无会话不入历史', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new QaHistoryStore(dir, xorCipher());
    store.record(ask('t1', 'c1', at(1), 'succeeded', '第一问'));
    store.record(ask('t1', 'c1', at(1), 'succeeded', '第一问（更新）'));
    store.record(ask('t2', 'c1', at(2), 'failed'));
    store.record(ask('t3', 'c2', at(3), 'cancelled'));
    store.record(ask('t4', null, at(4)));
    store.record({ ...ask('t5', 'c3', at(5)), kind: 'decision' });
    const views = store.views();
    expect(views.map((v) => v.taskId)).toEqual(['t2', 't1']);
    expect(views.find((v) => v.taskId === 't1')?.question).toBe('第一问（更新）');
  });

  it(`超过 ${MAX_CONVERSATIONS} 段会话时整段淘汰最旧，多轮会话按最后活动时间保留`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new QaHistoryStore(dir, xorCipher());
    store.record(ask('t0', 'c0', at(0)));
    store.record(ask('t0b', 'c0', at(100)));
    for (let i = 1; i <= MAX_CONVERSATIONS; i++) store.record(ask(`t${i}`, `c${i}`, at(i)));
    const views = store.views();
    const conversations = new Set(views.map((v) => v.conversationId));
    expect(conversations.size).toBe(MAX_CONVERSATIONS);
    expect(conversations.has('c1')).toBe(false);
    expect(views.filter((v) => v.conversationId === 'c0')).toHaveLength(2);
    expect(views.length).toBe(MAX_CONVERSATIONS + 1);
  });

  it('删除会话返回条数，一键清除返回总数；落盘不是明文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new QaHistoryStore(dir, xorCipher());
    store.record(ask('t1', 'c1', at(1), 'succeeded', '要删除的问题'));
    store.record(ask('t2', 'c1', at(2)));
    store.record(ask('t3', 'c2', at(3)));
    expect(store.remove('c1')).toBe(2);
    expect(store.views().map((v) => v.taskId)).toEqual(['t3']);
    const encrypted = readFileSync(join(dir, 'qa-history.bin')).toString('utf8');
    expect(encrypted).not.toContain('要删除的问题');
    expect(store.clearAll()).toBe(1);
    expect(store.views()).toEqual([]);
    expect(new QaHistoryStore(dir, xorCipher()).views()).toEqual([]);
  });

  it('同一个文件重新打开能读回（跨重启）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new QaHistoryStore(dir, xorCipher());
    store.record(ask('t1', 'c1', at(1), 'succeeded', '跨重启的问题'));
    store.record(ask('t2', 'c2', at(2)));
    const reopened = new QaHistoryStore(dir, xorCipher());
    expect(reopened.views().map((v) => v.taskId)).toEqual(['t2', 't1']);
    expect(reopened.views().find((v) => v.taskId === 't1')?.question).toBe('跨重启的问题');
  });

  it('系统安全存储不可用：只留内存、不写盘，且不降级明文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const store = new QaHistoryStore(dir, xorCipher(false));
    store.record(ask('t1', 'c1', at(1)));
    expect(store.views().map((v) => v.taskId)).toEqual(['t1']);
    expect(existsSync(join(dir, 'qa-history.bin'))).toBe(false);
  });

  it('旧版示意问答不再读出或写入，保留真实历史', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const cipher = xorCipher();
    const file = join(dir, 'qa-history.bin');
    const real = ask('real', 'c1', at(1));
    const demo = { ...ask('demo', 'c2', at(2)), dataMode: 'mock' as const };
    const mislabeled = { ...ask('mislabeled', 'c3', at(3)), answer: '［示意］测试答案' };
    writeFileSync(file, cipher.encrypt(JSON.stringify({ v: 1, tasks: [real, demo, mislabeled] })));
    const store = new QaHistoryStore(dir, cipher);
    expect(store.views()).toEqual([real]);
    store.record(demo);
    store.record(mislabeled);
    expect(JSON.parse(cipher.decrypt(readFileSync(file))).tasks).toEqual([real]);
  });

  it('坏文件或非法条目被忽略', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-'));
    const cipher = xorCipher();
    writeFileSync(join(dir, 'qa-history.bin'), cipher.encrypt(JSON.stringify({ v: 1, tasks: [ask('ok', 'c1', at(1)), { taskId: 'bad', kind: 'ask' }] })));
    expect(new QaHistoryStore(dir, cipher).views().map((v) => v.taskId)).toEqual(['ok']);
  });
});
