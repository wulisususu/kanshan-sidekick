import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp, newSession, sleep, waitForTask, type TestSession } from '../helpers.js';

let app: FastifyInstance;
let base: string;
afterEach(async () => {
  await app?.close();
});

async function start(env: Record<string, string> = {}) {
  app = await makeApp({ SSE_KEEPALIVE_MS: '40', ...env });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  base = `http://127.0.0.1:${addr.port}/api/v1`;
}

interface Frame {
  id: string | null;
  event: string | null;
  data: any;
}

/** 读取整个 SSE 响应（直到服务器结束或超时），返回业务帧与注释帧数量。 */
async function readStream(path: string, s: TestSession, headers: Record<string, string> = {}, timeoutMs = 4000) {
  const ctrl = new AbortController();
  // 超时从拿到响应头之后开始计：只限制“读流”的时长。此前在 fetch 之前就开始计时，
  // Windows 上建连稍慢时 150ms 先于响应头到期，fetch 本身被中止，测试偶发失败（并非服务端行为问题）。
  const res = await fetch(`${base}${path}`, { headers: { ...s.auth, accept: 'text/event-stream', ...headers }, signal: ctrl.signal });
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const frames: Frame[] = [];
  let comments = 0;
  let ended: 'end' | 'error' | 'timeout' = 'end';
  if (res.ok && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (block.startsWith(':')) {
            comments++;
            continue;
          }
          const f: Frame = { id: null, event: null, data: null };
          for (const line of block.split('\n')) {
            if (line.startsWith('id: ')) f.id = line.slice(4);
            else if (line.startsWith('event: ')) f.event = line.slice(7);
            else if (line.startsWith('data: ')) f.data = JSON.parse(line.slice(6));
          }
          frames.push(f);
        }
      }
    } catch {
      ended = ctrl.signal.aborted ? 'timeout' : 'error';
    }
  }
  clearTimeout(timer);
  return { res, frames, comments, ended };
}

async function createAsk(s: TestSession, scenario?: string) {
  const res = await fetch(`${base}/ask`, {
    method: 'POST',
    headers: { ...s.auth, 'content-type': 'application/json', ...(scenario ? { 'x-kanshan-mock-scenario': scenario } : {}) },
    body: JSON.stringify({ question: 'RAG 和微调有什么区别？', conversationId: null }),
  });
  expect(res.status).toBe(202);
  return ((await res.json()) as { data: { taskId: string } }).data.taskId;
}

describe('SSE（API-11）', () => {
  it('每帧 id/event/data，data 为符合契约的信封；终态后服务器结束响应', async () => {
    await start();
    const s = await newSession(app);
    const taskId = await createAsk(s);
    const { res, frames, ended } = await readStream(`/tasks/${taskId}/events`, s);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    expect(ended).toBe('end');
    expect(frames.length).toBeGreaterThan(3);
    frames.forEach((f, i) => {
      expect(f.id).toBe(`${taskId}:${i + 1}`);
      expect(f.event).toBe(f.data.type);
      expect(f.data.eventId).toBe(f.id);
      expect(app.contract.validate('TaskEventEnvelope', f.data)).toEqual({ ok: true });
    });
    expect(frames.at(-1)!.event).toBe('task.done');
    expect(frames.some((f) => f.event === 'ask.answer.delta')).toBe(true);
  });

  it('Last-Event-ID 续传只发之后的事件；完成后重连立即结束', async () => {
    await start();
    const s = await newSession(app);
    const taskId = await createAsk(s);
    await waitForTask(app, s, taskId, (t) => t.status === 'succeeded');
    const all = await readStream(`/tasks/${taskId}/events`, s);
    const resumed = await readStream(`/tasks/${taskId}/events`, s, { 'last-event-id': `${taskId}:3` });
    expect(resumed.frames.map((f) => f.id)).toEqual(all.frames.slice(3).map((f) => f.id));
    const afterEnd = await readStream(`/tasks/${taskId}/events`, s, { 'last-event-id': all.frames.at(-1)!.id! });
    expect(afterEnd.frames).toEqual([]);
    expect(afterEnd.ended).toBe('end');
  });

  it('游标无效 → 409 EVENT_CURSOR_EXPIRED；他人任务 → 404', async () => {
    await start();
    const s = await newSession(app);
    const taskId = await createAsk(s);
    const bad = await fetch(`${base}/tasks/${taskId}/events`, { headers: { ...s.auth, 'last-event-id': 'someone_else:1' } });
    expect(bad.status).toBe(409);
    expect(((await bad.json()) as any).error.code).toBe('EVENT_CURSOR_EXPIRED');
    const other = await newSession(app);
    const foreign = await fetch(`${base}/tasks/${taskId}/events`, { headers: other.auth });
    expect(foreign.status).toBe(404);
    expect(((await foreign.json()) as any).error.code).toBe('TASK_NOT_FOUND');
  });

  it('客户端断开不会取消任务；等待期间发送 keep-alive 注释帧', async () => {
    // 任务约 1.4s（6850ms × 0.2），读 500ms 后断开：在全量并发跑测试时也能稳定收到 40ms 一次的心跳，
    // 断开时任务仍在运行，断言含义不变（断开不取消任务）。
    await start({ KANSHAN_MOCK_TIME_SCALE: '0.2' });
    const s = await newSession(app);
    const taskId = await createAsk(s);
    const partial = await readStream(`/tasks/${taskId}/events`, s, {}, 500);
    expect(partial.ended).toBe('timeout');
    expect(partial.comments).toBeGreaterThan(0);
    await sleep(50);
    const snap = await waitForTask(app, s, taskId, (t) => t.status !== 'running' && t.status !== 'submitting');
    expect(snap.status).toBe('succeeded');
  });

  it('Mock task-reconnecting：首个连接在第 4 帧后中断，带游标重连拿到剩余事件', async () => {
    await start();
    const s = await newSession(app);
    const taskId = await createAsk(s, 'task-reconnecting');
    const first = await readStream(`/tasks/${taskId}/events`, s, { 'x-kanshan-mock-scenario': 'task-reconnecting' });
    expect(first.frames).toHaveLength(4);
    expect(first.frames.at(-1)!.event).not.toBe('task.done');
    const second = await readStream(`/tasks/${taskId}/events`, s, { 'x-kanshan-mock-scenario': 'task-reconnecting', 'last-event-id': first.frames.at(-1)!.id! });
    expect(second.frames[0]!.id).toBe(`${taskId}:5`);
    expect(second.frames.at(-1)!.event).toBe('task.done');
  });

  it('Mock task-result-unknown：首个连接中断后，重连与快照都只能得到网络错误；任务本身照常完成', async () => {
    await start();
    const s = await newSession(app);
    const taskId = await createAsk(s, 'task-result-unknown');
    const first = await readStream(`/tasks/${taskId}/events`, s);
    expect(first.frames).toHaveLength(4);
    await expect(fetch(`${base}/tasks/${taskId}/events`, { headers: { ...s.auth, 'last-event-id': first.frames.at(-1)!.id! } })).rejects.toThrow();
    await expect(fetch(`${base}/tasks/${taskId}`, { headers: s.auth })).rejects.toThrow();
    const owner = app.sessions.verify(s.token)!.ownerKey;
    for (let i = 0; i < 200 && app.tasks.isRunning(taskId); i++) await sleep(10);
    expect(app.tasks.snapshot(taskId, owner).snapshot.status).toBe('succeeded');
  });

  it('取消后流以 task.done(cancelled) 结束', async () => {
    await start({ KANSHAN_MOCK_TIME_SCALE: '0.2' });
    const s = await newSession(app);
    const taskId = await createAsk(s);
    const reading = readStream(`/tasks/${taskId}/events`, s);
    await sleep(150);
    const cancel = await fetch(`${base}/tasks/${taskId}/cancel`, { method: 'POST', headers: { ...s.auth, 'content-type': 'application/json' }, body: '{}' });
    expect(cancel.status).toBe(200);
    const body = (await cancel.json()) as any;
    expect(body.data.status).toBe('cancelled');
    const { frames, ended } = await reading;
    expect(ended).toBe('end');
    expect(frames.at(-1)!.data.data).toMatchObject({ status: 'cancelled' });
  });
});
