import { describe, expect, it } from 'vitest';
import type { TaskEventEnvelope, TaskSnapshot } from '../api/types';
import { applyEvent, applySnapshot, applyStream, createTaskView, evidenceDataTag, markCancelled, markNotFound, petTaskSignal, waitHint } from '../task/model';

const base = () => createTaskView({ taskId: 't1', kind: 'decision', question: 'q?', createdAt: '2026-11-14T06:00:00Z', dataMode: 'mock', now: 0 });
const ev = (n: number, type: TaskEventEnvelope['type'], data: unknown): TaskEventEnvelope => ({ eventId: `t1:${n}`, taskId: 't1', type, occurredAt: '2026-11-14T06:00:01Z', data });

describe('任务状态模型（INTERACTION_MAP 第 9 节）', () => {
  it('证据先行：evidence 事件追加并去重，状态进入 running', () => {
    let v = base();
    v = applyEvent(v, ev(1, 'decision.evidence', { items: [{ evidenceId: 'E1' }, { evidenceId: 'E2' }] }), 1);
    v = applyEvent(v, ev(2, 'decision.evidence', { items: [{ evidenceId: 'E2' }, { evidenceId: 'E3' }] }), 2);
    expect(v.status).toBe('running');
    expect(v.evidence.map((e) => e.evidenceId)).toEqual(['E1', 'E2', 'E3']);
    expect(v.lastEventId).toBe('t1:2');
    expect(v.result).toBe('unknown');
  });

  it('task.done 成功 → Result available；task.error → failed + unavailable 且保留证据', () => {
    let v = applyEvent(base(), ev(1, 'decision.evidence', { items: [{ evidenceId: 'E1' }] }), 1);
    const ok = applyEvent(v, ev(2, 'task.done', { status: 'succeeded' }), 2);
    expect(ok.status).toBe('succeeded');
    expect(ok.result).toBe('available');
    v = applyEvent(v, ev(2, 'task.error', { code: 'UPSTREAM_UNAVAILABLE', message: 'x', retryable: true }), 2);
    expect(v.status).toBe('failed');
    expect(v.result).toBe('unavailable');
    expect(v.evidence).toHaveLength(1);
  });

  it('SSE 断开只改连接状态，不改变任务状态，也不是取消', () => {
    let v = applyEvent(base(), ev(1, 'task.status', { status: 'running', stage: 'searching' }), 1);
    v = applyStream(v, 'reconnecting');
    expect(v.status).toBe('running');
    v = applyStream(v, 'disconnected');
    expect(v.status).toBe('running');
    expect(v.result).toBe('unknown');
  });

  it('404 只记为结果未知，不判定失败', () => {
    const v = markNotFound(applyEvent(base(), ev(1, 'task.status', { status: 'running' }), 1));
    expect(v.status).toBe('running');
    expect(v.notFound).toBe(true);
    expect(v.result).toBe('unknown');
  });

  it('取消后迟到的事件被丢弃，快照也不能复活任务', () => {
    let v = markCancelled(applyEvent(base(), ev(1, 'task.status', { status: 'running' }), 1), '2026-11-14T06:00:05Z');
    v = applyEvent(v, ev(2, 'decision.report', { report: { summary: 'late' } }), 2);
    expect(v.report).toBeNull();
    expect(v.status).toBe('cancelled');
    const snap = { taskId: 't1', status: 'succeeded' } as TaskSnapshot;
    expect(applySnapshot(v, snap, 3).status).toBe('cancelled');
  });

  it('随手问：delta 追加正文，ask.meta 记录提供者', () => {
    let v = createTaskView({ taskId: 't1', kind: 'ask', question: 'q', createdAt: '2026-11-14T06:00:00Z', dataMode: 'mock', now: 0 });
    v = applyEvent(v, ev(1, 'ask.meta', { answerProvider: 'general-model', answerStatus: 'running' }), 1);
    v = applyEvent(v, ev(2, 'ask.answer.delta', { text: '你' }), 2);
    v = applyEvent(v, ev(3, 'ask.answer.delta', { text: '好' }), 3);
    v = applyEvent(v, ev(4, 'task.done', { status: 'succeeded' }), 4);
    expect(v.answer).toBe('你好');
    expect(v.answerProvider).toBe('general-model');
    expect(v.answerStatus).toBe('completed');
  });

  it('等待提示：30 秒无事件 = slow，180 秒 = long，均不改变状态', () => {
    const created = Date.parse('2026-11-14T06:00:00Z');
    const v = { ...base(), status: 'running' as const, lastDataAt: created };
    expect(waitHint(v, created + 10_000)).toBe('none');
    expect(waitHint(v, created + 31_000)).toBe('slow');
    expect(waitHint(v, created + 181_000)).toBe('long');
    expect(v.status).toBe('running');
  });

  it('桌宠信号：断线放弃的任务不算 working，而是结果未知', () => {
    const running = { ...base(), status: 'running' as const };
    expect(petTaskSignal([running])).toEqual({ working: true, reconnecting: false, unknownResult: false });
    expect(petTaskSignal([{ ...running, stream: 'reconnecting' }]).reconnecting).toBe(true);
    expect(petTaskSignal([{ ...running, stream: 'disconnected' }])).toEqual({ working: false, reconnecting: false, unknownResult: true });
    expect(petTaskSignal([{ ...running, status: 'succeeded' }]).working).toBe(false);
  });
});

describe('决策任务数据来源标签（评审回归：缓存证据不能标成实时）', () => {
  const view = (captured: string[], over: { dataMode?: 'live' | 'mock'; createdAt?: string } = {}) => ({
    dataMode: over.dataMode ?? ('live' as const),
    createdAt: over.createdAt ?? '2026-11-14T07:00:00.000Z',
    evidence: captured.map((capturedAt, i) => ({ evidenceId: `E${i + 1}`, capturedAt }) as never),
  });

  it('证据都在任务创建之后抓取 → 实时，时间取最新的抓取时间', () => {
    expect(evidenceDataTag(view(['2026-11-14T07:00:01.000Z', '2026-11-14T07:00:03.000Z']))).toEqual({ mode: 'live', at: '2026-11-14T07:00:03.000Z' });
  });

  it('有证据来自 1 小时前的搜索缓存（或深入分析复用父任务）→ 缓存，时间取最早的抓取时间', () => {
    expect(evidenceDataTag(view(['2026-11-14T06:00:02.000Z', '2026-11-14T07:00:03.000Z']))).toEqual({ mode: 'cache', at: '2026-11-14T06:00:02.000Z' });
  });

  it('没有证据不显示时间标签；演示数据始终是演示', () => {
    expect(evidenceDataTag(view([]))).toBeNull();
    expect(evidenceDataTag(view(['2026-11-14T06:00:02.000Z'], { dataMode: 'mock' }))).toEqual({ mode: 'mock', at: null });
  });
});

describe('evidenceComplete（契约 V1.1，计划任务 5）', () => {
  it('终态事件带 true / false 时记录；没带时保持未知（null），不当作 true', () => {
    const v0 = base();
    expect(v0.evidenceComplete).toBeNull();
    expect(applyEvent(v0, ev(1, 'task.done', { status: 'succeeded', finishedAt: '2026-11-14T06:00:02Z' }), 1).evidenceComplete).toBeNull();
    expect(applyEvent(v0, ev(1, 'task.done', { status: 'succeeded', finishedAt: null, evidenceComplete: false }), 1).evidenceComplete).toBe(false);
    expect(applyEvent(v0, ev(1, 'task.error', { code: 'UPSTREAM_UNAVAILABLE', message: 'x', retryable: true, evidenceComplete: true }), 1).evidenceComplete).toBe(true);
  });

  it('快照（重连 / 重启后查询）带字段时覆盖，旧服务不带时保留已知值', () => {
    const v = applyEvent(base(), ev(1, 'task.done', { status: 'succeeded', finishedAt: null, evidenceComplete: true }), 1);
    const snap = { taskId: 't1', kind: 'decision', status: 'succeeded', stage: null, createdAt: '2026-11-14T06:00:00Z', updatedAt: '2026-11-14T06:00:03Z', evidence: [], report: null, answer: null, sources: [], answerProvider: null, answerStatus: null, sourceStatus: null, error: null } as unknown as TaskSnapshot;
    expect(applySnapshot(v, snap, 2).evidenceComplete).toBe(true);
    expect(applySnapshot(v, { ...snap, evidenceComplete: false }, 2).evidenceComplete).toBe(false);
  });
});
