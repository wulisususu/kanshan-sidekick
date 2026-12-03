/**
 * 应用重启后恢复任务（计划任务 7）：加密会话记录、会话续期、快照 + 续订、各种异常。
 * 不依赖真实后端：会话存储用可逆的假加密；客户端用最小替身。
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HttpApiClient } from '../api/http-client';
import { TaskRuntime } from '../api/task-runtime';
import type { ApiClient, EventStreamHandlers, StreamEnd } from '../api/client';
import { SessionStore, type PersistedTask } from '../store/session-store';
import type { ApiResult, TaskEventEnvelope, TaskSnapshot } from '../../shared/api/types';

const fakeCipher = (available = true) => ({
  available: () => available,
  encrypt: (s: string) => Buffer.from(Buffer.from(s, 'utf8').toString('base64').split('').reverse().join(''), 'utf8'),
  decrypt: (b: Buffer) => Buffer.from(b.toString('utf8').split('').reverse().join(''), 'base64').toString('utf8'),
});
const task = (over: Partial<PersistedTask> = {}): PersistedTask => ({ taskId: 'tsk_ask_1', kind: 'ask', question: '［测试替身］重启前的问题', conversationId: 'conv_1', depth: null, parentTaskId: null, createdAt: '2026-11-16T01:00:00.000Z', dataMode: 'live', ...over });

describe('SessionStore（加密、原子、不可用不降级）', () => {
  it('加密保存后重读一致；文件里看不到明文 token 和问题', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-sess-'));
    const s = new SessionStore(dir, fakeCipher());
    expect(s.save({ token: 'secret-token-abcdefghijklmnop', tasks: [task()] })).toBe(true);
    const raw = readFileSync(join(dir, 'session.bin'), 'utf8');
    expect(raw).not.toContain('secret-token');
    expect(raw).not.toContain('重启前的问题');
    expect(existsSync(join(dir, 'session.bin.tmp'))).toBe(false);
    expect(new SessionStore(dir, fakeCipher()).load()).toEqual({ ok: true, state: { token: 'secret-token-abcdefghijklmnop', tasks: [task({ angles: undefined })] } });
  });

  it('决策任务的来源（看山报 / 高赞…）跨重启保留；不认识的来源丢掉', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-sess-'));
    const s = new SessionStore(dir, fakeCipher());
    const hot = task({ taskId: 'tsk_dec_1', kind: 'decision', conversationId: null, depth: 'compact', sourceContext: 'hot-topic', sourceUrl: 'https://www.zhihu.com/question/123' });
    const odd = { ...task({ taskId: 'tsk_dec_2', kind: 'decision', conversationId: null, depth: 'full' }), sourceContext: 'somewhere', sourceUrl: 'https://evil.example/q' } as unknown as PersistedTask;
    expect(s.save({ token: null, tasks: [hot, odd] })).toBe(true);
    const r = new SessionStore(dir, fakeCipher()).load();
    expect(r.ok && r.state.tasks.map((t) => t.sourceContext)).toEqual(['hot-topic', undefined]);
    // 原问题链接也跟着保留；不是知乎链接的丢掉
    expect(r.ok && r.state.tasks.map((t) => t.sourceUrl)).toEqual(['https://www.zhihu.com/question/123', undefined]);
  });

  it('系统安全存储不可用：不写任何文件，读取返回 unavailable（不降级明文）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-sess-'));
    const s = new SessionStore(dir, fakeCipher(false));
    expect(s.save({ token: 't-abcdefghijklmnopqrstu', tasks: [task()] })).toBe(false);
    expect(existsSync(join(dir, 'session.bin'))).toBe(false);
    expect(s.load()).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('文件损坏 / 解密失败 / 版本不对：丢弃并删除，当作没有记录；非法任务条目被过滤', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-sess-'));
    writeFileSync(join(dir, 'session.bin'), 'garbage');
    const s = new SessionStore(dir, fakeCipher());
    expect(s.load()).toEqual({ ok: true, state: { token: null, tasks: [] } });
    expect(existsSync(join(dir, 'session.bin'))).toBe(false);
    writeFileSync(join(dir, 'session.bin'), fakeCipher().encrypt(JSON.stringify({ v: 1, token: 'ok-token-abcdefghijklmnop', tasks: [task(), { taskId: '../evil', kind: 'ask' }, task({ taskId: 'tsk_x', kind: 'weird' as never })] })));
    const r = s.load();
    expect(r.ok && r.state.tasks.map((t) => t.taskId)).toEqual(['tsk_ask_1']);
    s.clear();
    expect(existsSync(join(dir, 'session.bin'))).toBe(false);
  });
});

describe('HttpApiClient 用上次保存的 token 续期', () => {
  const meta = { requestId: 'r', dataMode: 'live', servedAt: '2026-11-16T00:00:00Z' };
  it('首次领取会话就带上保存的 token；领到新 token 通知保存', async () => {
    const auths: (string | null)[] = [];
    const tokens: (string | null)[] = [];
    const client = new HttpApiClient({
      baseUrl: 'http://backend.test',
      fetch: async (_url, init) => {
        auths.push(new Headers(init?.headers).get('Authorization'));
        return new Response(JSON.stringify({ data: { sessionToken: 'renewed-token-abcdefghijk', expiresAt: '2099-01-01T00:00:00Z', features: {} }, meta }), { status: 200 });
      },
      sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false }),
      initialToken: 'saved-token-abcdefghijklmn',
      onToken: (t) => tokens.push(t),
    });
    expect((await client.ensureSession()).ok).toBe(true);
    expect(auths).toEqual(['Bearer saved-token-abcdefghijklmn']);
    expect(tokens).toEqual(['renewed-token-abcdefghijk']);
  });

  it('保存的 token 已过期 / 被吊销（401）：通知清空，再领新会话并保存新 token', async () => {
    const tokens: (string | null)[] = [];
    let n = 0;
    const client = new HttpApiClient({
      baseUrl: 'http://backend.test',
      fetch: async (_url, init) => {
        n++;
        if (new Headers(init?.headers).get('Authorization')) {
          return new Response(JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'x', retryable: false, details: [{ field: 'authorization', reason: 'renewal_rejected' }] }, meta }), { status: 401 });
        }
        return new Response(JSON.stringify({ data: { sessionToken: `fresh-token-${n}-abcdefghij`, expiresAt: '2099-01-01T00:00:00Z', features: {} }, meta }), { status: 200 });
      },
      sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false }),
      initialToken: 'revoked-token-abcdefghijk',
      onToken: (t) => tokens.push(t),
    });
    expect((await client.ensureSession()).ok).toBe(true);
    expect(tokens).toEqual([null, 'fresh-token-2-abcdefghij']);
  });
});

/** 只实现恢复用到的 getTask / streamEvents。 */
function fakeClient(opts: { snapshot: (id: string) => ApiResult<TaskSnapshot>; events?: TaskEventEnvelope[] }) {
  const cursors: (string | null)[] = [];
  let created = 0;
  const client = {
    mode: 'http',
    getTask: async (id: string) => opts.snapshot(id),
    streamEvents: async (_id: string, last: string | null, _s: AbortSignal, h: EventStreamHandlers): Promise<StreamEnd> => {
      cursors.push(last);
      h.onOpen?.();
      const seq = last ? Number(last.split(':')[1]) : 0;
      for (const e of opts.events ?? []) if (Number(e.eventId.split(':')[1]) > seq) h.onEvent(e);
      return { kind: 'ended' };
    },
    ask: async () => {
      created++;
      throw new Error('恢复不能重新提交任务');
    },
    decide: async () => {
      created++;
      throw new Error('恢复不能重新提交任务');
    },
  } as unknown as ApiClient;
  return { client, cursors, created: () => created };
}

const snap = (over: Partial<TaskSnapshot> = {}): TaskSnapshot =>
  ({ taskId: 'tsk_ask_1', kind: 'ask', status: 'running', stage: 'answering', createdAt: '2026-11-16T01:00:00.000Z', updatedAt: '2026-11-16T01:00:05.000Z', evidence: [], report: null, answer: '已经生成的前半段。', sources: [], answerProvider: 'zhihu-direct', answerStatus: 'running', sourceStatus: 'available', error: null, lastEventId: 'tsk_ask_1:5', ...over }) as TaskSnapshot;
const ev = (seq: number, type: TaskEventEnvelope['type'], data: unknown): TaskEventEnvelope => ({ eventId: `tsk_ask_1:${seq}`, taskId: 'tsk_ask_1', type, occurredAt: '2026-11-16T01:00:06.000Z', data });
const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data, meta: { requestId: 'r', dataMode: 'live', servedAt: '2026-11-16T01:00:06Z' } });

async function waitFor(pred: () => boolean, ms = 2000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('TaskRuntime.restore（重启后恢复）', () => {
  it('进行中的任务：先用快照恢复，再从快照的 lastEventId 续订；已在快照里的正文不重复', async () => {
    const events = [ev(4, 'ask.answer.delta', { text: '已经生成的前半段。' }), ev(5, 'ask.answer.delta', { text: '' }), ev(6, 'ask.answer.delta', { text: '后半段。' }), ev(7, 'task.done', { status: 'succeeded', finishedAt: '2026-11-16T01:00:07Z' })];
    const f = fakeClient({ snapshot: () => ok(snap()), events });
    const runtime = new TaskRuntime({ client: () => f.client, onUpdate: () => undefined, sleep: () => Promise.resolve() });
    runtime.restore([task()]);
    await waitFor(() => runtime.get('tsk_ask_1')?.status === 'succeeded');
    expect(f.cursors).toEqual(['tsk_ask_1:5']);
    expect(runtime.get('tsk_ask_1')!.answer).toBe('已经生成的前半段。后半段。');
    expect(f.created()).toBe(0);
  });

  it('任务已过保留期 / 会话没续上（404）：结果未知，不标失败或成功，不自动重新提交', async () => {
    const f = fakeClient({ snapshot: () => ({ ok: false, error: { code: 'TASK_NOT_FOUND', message: '任务查询不到', retryable: false }, status: 404 }) });
    const runtime = new TaskRuntime({ client: () => f.client, onUpdate: () => undefined, sleep: () => Promise.resolve() });
    runtime.restore([task()]);
    await waitFor(() => runtime.get('tsk_ask_1')?.notFound === true);
    const v = runtime.get('tsk_ask_1')!;
    expect(v.result).toBe('unknown');
    expect(v.status).not.toBe('failed');
    expect(v.status).not.toBe('succeeded');
    expect(f.created()).toBe(0);
  });

  it('启动时网络不通：连接已断、结果未知；联网后重试成功同步', async () => {
    let online = false;
    const f = fakeClient({ snapshot: () => (online ? ok(snap({ status: 'succeeded', answerStatus: 'completed', lastEventId: 'tsk_ask_1:9' })) : { ok: false, error: { code: 'NETWORK_ERROR', message: '网络断开', retryable: true }, status: null }) });
    const runtime = new TaskRuntime({ client: () => f.client, onUpdate: () => undefined, sleep: () => Promise.resolve() });
    runtime.restore([task()]);
    await waitFor(() => runtime.get('tsk_ask_1')?.stream === 'disconnected');
    expect(runtime.get('tsk_ask_1')!.result).toBe('unknown');
    online = true;
    runtime.retryDisconnected();
    await waitFor(() => runtime.get('tsk_ask_1')?.status === 'succeeded');
    expect(f.created()).toBe(0);
  });

  it('同一任务恢复两次只有一份；persistable 只保存未结束的真实任务', async () => {
    const f = fakeClient({ snapshot: (id) => ok(snap({ taskId: id, status: id === 'tsk_done' ? 'succeeded' : 'running', lastEventId: `${id}:1` })) });
    const runtime = new TaskRuntime({ client: () => f.client, onUpdate: () => undefined, sleep: () => new Promise((r) => setTimeout(r, 50)) });
    runtime.restore([task(), task({ taskId: 'tsk_done' }), task({ taskId: 'tsk_demo', dataMode: 'mock' })]);
    runtime.restore([task()]);
    await waitFor(() => runtime.get('tsk_done')?.status === 'succeeded');
    expect(runtime.list().filter((v) => v.taskId === 'tsk_ask_1')).toHaveLength(1);
    expect(runtime.get('tsk_demo')).toBeNull();
    expect(runtime.persistable().map((t) => t.taskId)).toEqual(['tsk_ask_1']);
    runtime.dispose();
  });
});

describe('SessionRecorder（评审回归：清除恢复记录后不能被自动保存写回）', async () => {
  const { SessionRecorder } = await import('../store/session-recorder');
  /** 手动推进的定时器。 */
  const manualTimers = () => {
    const pending = new Map<number, () => void>();
    let n = 0;
    return {
      set: (fn: () => void) => (pending.set(++n, fn), n),
      clear: (h: unknown) => void pending.delete(h as number),
      runAll: () => {
        const fns = [...pending.values()];
        pending.clear();
        fns.forEach((f) => f());
      },
      size: () => pending.size,
    };
  };
  const setupRec = () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-rec-'));
    const store = new SessionStore(dir, fakeCipher());
    let tasks: PersistedTask[] = [task()];
    const timers = manualTimers();
    const rec = new SessionRecorder(store, { token: 'tok-old-abcdefghijklmnop', tasks: [] }, () => tasks, 800, timers);
    return { dir, store, rec, timers, setTasks: (t: PersistedTask[]) => (tasks = t), file: join(dir, 'session.bin') };
  };

  it('平时：任务变化防抖保存，领到新 token 立即保存', () => {
    const { store, rec, timers } = setupRec();
    rec.persist();
    expect(store.load()).toEqual({ ok: true, state: { token: null, tasks: [] } }); // 还没写
    timers.runAll();
    expect(store.load()).toMatchObject({ ok: true, state: { token: 'tok-old-abcdefghijklmnop', tasks: [{ taskId: 'tsk_ask_1' }] } });
    rec.setToken('tok-new-abcdefghijklmnop');
    expect(store.load()).toMatchObject({ ok: true, state: { token: 'tok-new-abcdefghijklmnop' } });
  });

  it('清除时有等待中的保存：被取消；之后任务继续更新、会话续期、退出保存都不再写回', () => {
    const { rec, timers, file } = setupRec();
    rec.persist(true);
    expect(existsSync(file)).toBe(true);
    rec.persist(); // 任务刚有更新，保存还在等
    rec.forget();
    expect(existsSync(file)).toBe(false);
    expect(timers.size()).toBe(0);
    timers.runAll();
    rec.persist(); // 进行中的任务继续更新
    timers.runAll();
    rec.setToken('tok-renewed-abcdefghijklm'); // 续期
    rec.persist(true); // 退出
    expect(existsSync(file)).toBe(false);
  });

  it('清除之后发起新任务：只保存新任务（清除前的任务不写回），恢复正常保存', () => {
    const { store, rec, setTasks } = setupRec();
    rec.forget();
    setTasks([task(), task({ taskId: 'tsk_ask_2', question: '［测试替身］清除之后的新问题' })]);
    rec.persist(true);
    const loaded = store.load();
    expect(loaded.ok && loaded.state.tasks.map((t) => t.taskId)).toEqual(['tsk_ask_2']);
    expect(loaded.ok && loaded.state.token).toBe('tok-old-abcdefghijklmnop');
  });

  it('评审回归：清除前已经提交、清除后才拿到任务编号的任务，不能当成清除后的新任务写回', () => {
    const { rec, setTasks, file } = setupRec();
    setTasks([]);
    const stamp = rec.stamp(); // 用户提交问题，请求还在路上
    rec.forget(); // 这时清除
    rec.adopt(stamp, 'tsk_ask_9'); // 服务端返回任务编号
    setTasks([task({ taskId: 'tsk_ask_9', question: '［测试替身］清除前提交的问题' })]);
    rec.persist(true);
    rec.setToken('tok-renewed-abcdefghijklm');
    expect(existsSync(file)).toBe(false);
    // 清除之后才发起的请求：正常保存
    const s2 = rec.stamp();
    rec.adopt(s2, 'tsk_ask_10');
    setTasks([task({ taskId: 'tsk_ask_9' }), task({ taskId: 'tsk_ask_10' })]);
    rec.persist(true);
    expect(existsSync(file)).toBe(true);
  });

  it('启动时还在恢复中的任务（清除时还没登记）：属于清除前的记录，不写回', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-rec-'));
    const store = new SessionStore(dir, fakeCipher());
    let tasks: PersistedTask[] = [];
    const rec = new SessionRecorder(store, { token: 'tok-old-abcdefghijklmnop', tasks: [task({ taskId: 'tsk_restoring' })] }, () => tasks, 800, manualTimers());
    rec.forget();
    tasks = [task({ taskId: 'tsk_restoring' })]; // 恢复流程这时才把它登记进来
    rec.persist(true);
    expect(existsSync(join(dir, 'session.bin'))).toBe(false);
  });
});
