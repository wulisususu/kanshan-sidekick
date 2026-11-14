import { describe, expect, it } from 'vitest';
import { coreMigrations, openDatabase, runMigrations } from '../../src/core/db.js';
import { AppError } from '../../src/core/errors.js';
import { systemClock } from '../../src/core/http.js';
import { loadContract } from '../../src/core/contract.js';
import { TaskRuntime } from '../../src/core/tasks/runtime.js';
import { resolveCursor } from '../../src/core/tasks/sse.js';
import type { TaskEngine } from '../../src/core/tasks/types.js';
import { CONTRACTS_DIR, FakeClock, sleep } from '../helpers.js';

const contract = loadContract(CONTRACTS_DIR);

function runtime(opts: { clock?: { now(): number }; db?: ReturnType<typeof openDatabase> } = {}) {
  const db = opts.db ?? openDatabase(':memory:');
  runMigrations(db, coreMigrations);
  return new TaskRuntime({
    db,
    clock: opts.clock ?? systemClock,
    eventRetentionMs: 60_000,
    taskRetentionMs: 3600_000,
    validateEvent: (env) => {
      const r = contract.validate('TaskEventEnvelope', env);
      return r.ok ? null : JSON.stringify(r.errors);
    },
  });
}

async function until(fn: () => boolean, ms = 2000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await sleep(5);
  }
}

const ask = (rt: TaskRuntime, engine: TaskEngine, device = 'dev') =>
  rt.create({ kind: 'ask', ownerKey: device, deviceId: device, dataMode: 'mock', input: { question: 'q' }, engine });

describe('TaskRuntime', () => {
  it('事件按序编号、持久化，快照由事件归并；正常返回补发 task.done(succeeded)', async () => {
    const rt = runtime();
    const snap = ask(rt, async (ctx) => {
      ctx.emit('task.status', { status: 'running', stage: 'answering' });
      ctx.emit('ask.meta', { answerProvider: 'zhihu-direct', answerStatus: 'running' });
      ctx.emit('ask.answer.delta', { text: '你' });
      ctx.emit('ask.answer.delta', { text: '好' });
      ctx.emit('ask.meta', { answerProvider: 'zhihu-direct', answerStatus: 'completed' });
    });
    expect(snap.status).toBe('submitting');
    await until(() => !rt.isRunning(snap.taskId));
    const events = rt.eventsAfter(snap.taskId, 0);
    expect(events.map((e) => [e.seq, e.type])).toEqual([
      [1, 'task.status'],
      [2, 'ask.meta'],
      [3, 'ask.answer.delta'],
      [4, 'ask.answer.delta'],
      [5, 'ask.meta'],
      [6, 'task.done'],
    ]);
    expect(rt.envelope(snap.taskId, events[0]!).eventId).toBe(`${snap.taskId}:1`);
    const { snapshot } = rt.snapshot(snap.taskId, 'dev');
    expect(snapshot).toMatchObject({ status: 'succeeded', answer: '你好', answerProvider: 'zhihu-direct', answerStatus: 'completed' });
    expect(contract.validate('TaskSnapshot', snapshot)).toEqual({ ok: true });
  });

  it('取消：幂等、终止引擎、丢弃之后的事件；已结束任务保持原状态', async () => {
    const rt = runtime();
    let afterCancel = false;
    const snap = ask(rt, async (ctx) => {
      ctx.emit('task.status', { status: 'running', stage: 'answering' });
      await ctx.sleep(10_000);
      afterCancel = ctx.signal.aborted;
      ctx.emit('ask.answer.delta', { text: '不应出现' });
    });
    await until(() => rt.eventsAfter(snap.taskId, 0).length === 1);
    const first = rt.cancel(snap.taskId, 'dev');
    const second = rt.cancel(snap.taskId, 'dev');
    expect(first.status).toBe('cancelled');
    expect(second).toEqual(first);
    await until(() => afterCancel);
    expect(rt.eventsAfter(snap.taskId, 0).map((e) => e.type)).toEqual(['task.status', 'task.done']);

    const done = ask(rt, async () => {});
    await until(() => !rt.isRunning(done.taskId));
    expect(rt.cancel(done.taskId, 'dev').status).toBe('succeeded');
  });

  it('引擎异常 → task.error（脱敏），已推送的内容保留在快照中', async () => {
    const rt = runtime();
    const snap = rt.create({
      kind: 'decision',
      ownerKey: 'dev',
      deviceId: 'dev',
      dataMode: 'mock',
      input: {},
      engine: async (ctx) => {
        ctx.emit('decision.evidence', { items: [] });
        throw new Error('deepseek key=sk-leak timeout');
      },
    });
    await until(() => !rt.isRunning(snap.taskId));
    const { snapshot } = rt.snapshot(snap.taskId, 'dev');
    expect(snapshot.status).toBe('failed');
    expect(snapshot.error).toEqual({ code: 'INTERNAL_ERROR', message: '服务内部错误', retryable: false });

    const quota = ask(rt, async () => {
      throw new AppError('QUOTA_EXHAUSTED');
    });
    await until(() => !rt.isRunning(quota.taskId));
    expect(rt.snapshot(quota.taskId, 'dev').snapshot.error?.code).toBe('QUOTA_EXHAUSTED');
  });

  it('不符合契约的事件不会写入，任务以 task.error 结束', async () => {
    const rt = runtime();
    const snap = ask(rt, async (ctx) => {
      ctx.emit('ask.answer.delta', { content: 'wrong field' } as never);
    });
    await until(() => !rt.isRunning(snap.taskId));
    expect(rt.eventsAfter(snap.taskId, 0).map((e) => e.type)).toEqual(['task.error']);
  });

  it('其他归属读取、取消任务 → 404 TASK_NOT_FOUND', async () => {
    const rt = runtime();
    const snap = ask(rt, async () => {});
    expect(() => rt.snapshot(snap.taskId, 'other')).toThrow(/查询不到/);
    expect(() => rt.cancel(snap.taskId, 'other')).toThrow(AppError);
  });

  it('重启后遗留的运行中任务如实标记为失败', async () => {
    const db = openDatabase(':memory:');
    const rt1 = runtime({ db });
    const snap = ask(rt1, async (ctx) => {
      ctx.emit('task.status', { status: 'running', stage: 'answering' });
      await ctx.sleep(60_000);
    });
    await until(() => rt1.eventsAfter(snap.taskId, 0).length === 1);
    rt1.shutdown();
    const rt2 = runtime({ db });
    expect(rt2.recoverInterrupted()).toBe(1);
    const { snapshot } = rt2.snapshot(snap.taskId, 'dev');
    expect(snapshot.status).toBe('failed');
    expect(snapshot.error?.retryable).toBe(true);
  });

  it('创建后立即取消：引擎根本不启动（不会消耗上游额度）', async () => {
    const rt = runtime();
    let started = false;
    const snap = ask(rt, async () => {
      started = true;
    });
    expect(rt.cancel(snap.taskId, 'dev').status).toBe('cancelled');
    await sleep(30);
    expect(started).toBe(false);
    expect(rt.eventsAfter(snap.taskId, 0).map((e) => e.type)).toEqual(['task.done']);
  });

  it('引擎同步抛错也会以 task.error 结束', async () => {
    const rt = runtime();
    const snap = ask(rt, (() => {
      throw new Error('sync boom');
    }) as unknown as TaskEngine);
    await until(() => !rt.isRunning(snap.taskId));
    expect(rt.snapshot(snap.taskId, 'dev').snapshot.status).toBe('failed');
  });

  it('证据完整只由引擎显式标记：进度到 100% 不算；标记必须在终态之前', async () => {
    const rt = runtime();
    const progressOnly = ask(rt, async (ctx) => {
      ctx.emit('search.progress', { completed: 2, total: 2 });
      ctx.emit('decision.evidence', { items: [] });
    });
    await until(() => !rt.isRunning(progressOnly.taskId));
    expect(rt.meta(progressOnly.taskId, 'dev').evidenceComplete).toBe(false);

    const marked = ask(rt, async (ctx) => {
      ctx.emit('decision.evidence', { items: [] });
      ctx.markEvidenceComplete();
    });
    await until(() => !rt.isRunning(marked.taskId));
    expect(rt.meta(marked.taskId, 'dev').evidenceComplete).toBe(true);

    let markAfterCancel: (() => void) | null = null;
    const cancelled = ask(rt, async (ctx) => {
      ctx.emit('search.progress', { completed: 3, total: 3 });
      markAfterCancel = () => ctx.markEvidenceComplete();
      await ctx.sleep(10_000);
    });
    await until(() => rt.eventsAfter(cancelled.taskId, 0).length === 1);
    rt.cancel(cancelled.taskId, 'dev');
    markAfterCancel!();
    expect(rt.meta(cancelled.taskId, 'dev').evidenceComplete).toBe(false);
  });

  it('清理不会删除仍在运行（长时间没有事件）的任务', async () => {
    const clock = new FakeClock();
    const rt = runtime({ clock });
    const snap = ask(rt, async (ctx) => {
      await ctx.sleep(60_000);
    });
    await sleep(10);
    clock.advance(48 * 3600_000);
    expect(rt.prune()).toEqual({ events: 0, tasks: 0 });
    expect(rt.snapshot(snap.taskId, 'dev').snapshot.status).toBe('submitting');
    rt.shutdown();
  });

  it('清理：事件日志过期后游标返回 409；任务过期后 404', async () => {
    const clock = new FakeClock();
    const rt = runtime({ clock });
    const snap = ask(rt, async (ctx) => {
      ctx.emit('task.status', { status: 'running', stage: 'answering' });
    });
    await until(() => !rt.isRunning(snap.taskId));
    const meta = rt.meta(snap.taskId, 'dev');
    expect(resolveCursor(meta, undefined)).toBe(0);
    expect(resolveCursor(meta, `${snap.taskId}:1`)).toBe(1);
    expect(() => resolveCursor(meta, 'garbage')).toThrow(/游标/);
    expect(() => resolveCursor(meta, `${snap.taskId}:99`)).toThrow(/游标/);
    expect(() => resolveCursor(meta, `other_task:1`)).toThrow(/游标/);

    clock.advance(61_000);
    expect(rt.prune().events).toBe(2);
    const pruned = rt.meta(snap.taskId, 'dev');
    expect(() => resolveCursor(pruned, `${snap.taskId}:1`)).toThrow(/游标/);
    expect(() => resolveCursor(pruned, undefined)).toThrow(/游标/);
    // 快照仍可读（结果在保留期内可恢复）
    expect(rt.snapshot(snap.taskId, 'dev').snapshot.status).toBe('succeeded');

    clock.advance(3600_000);
    expect(rt.prune().tasks).toBe(1);
    expect(() => rt.snapshot(snap.taskId, 'dev')).toThrow(/查询不到/);
  });
});
