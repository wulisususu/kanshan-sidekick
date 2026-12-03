import { describe, expect, it } from 'vitest';
import { MockApiClient } from '../../../tests/fixtures/mock-client';
import { TaskRuntime } from '../api/task-runtime';
import type { TaskView } from '../../shared/task/model';

const fastSleep = () => Promise.resolve();

async function waitFor(pred: () => boolean, ms = 3000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
}

function setup(scenario: string) {
  const client = new MockApiClient({ scenario: () => scenario, timeScale: 0.002 });
  const updates: TaskView[] = [];
  const runtime = new TaskRuntime({ client: () => client, onUpdate: (v) => updates.push(v), sleep: fastSleep });
  return { client, runtime, updates };
}

describe('TaskRuntime + Mock 场景（接口规范第 10 节）', () => {
  it('decision-evidence-first：先有证据，再有报告，最后 succeeded', async () => {
    const { client, runtime, updates } = setup('decision-evidence-first');
    const created = await client.decide({ question: '第一份工作去哪', planId: 'p', angles: [{ angleId: 'a1', query: 'x' }], depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
    if (!created.ok) throw new Error('create failed');
    runtime.track(created.data, { kind: 'decision', question: '第一份工作去哪' }, 'mock');
    await waitFor(() => runtime.get(created.data.taskId)?.status === 'succeeded');
    const firstEvidence = updates.findIndex((u) => u.evidence.length > 0);
    const firstReport = updates.findIndex((u) => u.report !== null);
    expect(firstEvidence).toBeGreaterThan(-1);
    expect(firstReport).toBeGreaterThan(firstEvidence);
    expect(runtime.get(created.data.taskId)?.result).toBe('available');
  });

  it('decision-analysis-fail：failed，证据保留', async () => {
    const { client, runtime } = setup('decision-analysis-fail');
    const c = await client.decide({ question: '第一份工作去哪', planId: 'p', angles: [{ angleId: 'a1', query: 'x' }], depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
    if (!c.ok) throw new Error();
    runtime.track(c.data, { kind: 'decision', question: 'q' }, 'mock');
    await waitFor(() => runtime.get(c.data.taskId)?.status === 'failed');
    const v = runtime.get(c.data.taskId)!;
    expect(v.evidence.length).toBeGreaterThan(0);
    expect(v.result).toBe('unavailable');
  });

  it('task-reconnecting：断线后用 Last-Event-ID 续上，最终成功，期间从未变成 cancelled', async () => {
    const { client, runtime, updates } = setup('task-reconnecting');
    const c = await client.ask({ question: 'RAG 是什么', conversationId: null, sourceContext: 'panel' });
    if (!c.ok) throw new Error();
    runtime.track(c.data, { kind: 'ask', question: 'RAG 是什么' }, 'mock');
    await waitFor(() => runtime.get(c.data.taskId)?.status === 'succeeded');
    expect(updates.some((u) => u.stream === 'reconnecting')).toBe(true);
    expect(updates.some((u) => u.status === 'cancelled')).toBe(false);
    // 续传不重复正文
    const v = runtime.get(c.data.taskId)!;
    expect(v.answer.match(/RAG（检索增强生成）/g)).toHaveLength(1);
  });

  it('task-result-unknown：重连全部失败 → disconnected + 结果未知，任务不被判定失败或取消', async () => {
    const { client, runtime } = setup('task-result-unknown');
    const c = await client.ask({ question: 'RAG 是什么', conversationId: null, sourceContext: 'panel' });
    if (!c.ok) throw new Error();
    runtime.track(c.data, { kind: 'ask', question: 'q' }, 'mock');
    await waitFor(() => runtime.get(c.data.taskId)?.stream === 'disconnected');
    const v = runtime.get(c.data.taskId)!;
    expect(v.status).toBe('running');
    expect(v.result).toBe('unknown');
  });

  it('只有 cancel() 会取消：取消后 cancelled，迟到事件不复活', async () => {
    const client = new MockApiClient({ scenario: () => 'default', timeScale: 0.05 });
    const runtime = new TaskRuntime({ client: () => client, onUpdate: () => undefined, sleep: fastSleep });
    const c = await client.decide({ question: '第一份工作去哪', planId: 'p', angles: [{ angleId: 'a1', query: 'x' }], depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
    if (!c.ok) throw new Error();
    runtime.track(c.data, { kind: 'decision', question: 'q' }, 'mock');
    await waitFor(() => (runtime.get(c.data.taskId)?.evidence.length ?? 0) > 0);
    const r = await runtime.cancel(c.data.taskId);
    expect(r.ok && r.data.status).toBe('cancelled');
    await new Promise((res) => setTimeout(res, 100));
    expect(runtime.get(c.data.taskId)?.status).toBe('cancelled');
    expect(runtime.get(c.data.taskId)?.evidence.length).toBeGreaterThan(0);
  });

  it('ask-only-answer / ask-only-sources / quota-fallback 独立呈现', async () => {
    for (const [scenario, check] of [
      ['ask-only-answer', (v: TaskView) => v.sourceStatus === 'failed' && v.answer.length > 0],
      ['ask-only-sources', (v: TaskView) => v.answerStatus === 'failed' && v.sources.length > 0],
      ['ask-quota-fallback', (v: TaskView) => v.answerProvider === 'general-model'],
    ] as const) {
      const { client, runtime } = setup(scenario);
      const c = await client.ask({ question: 'RAG 是什么', conversationId: null, sourceContext: 'panel' });
      if (!c.ok) throw new Error();
      runtime.track(c.data, { kind: 'ask', question: 'q' }, 'mock');
      await waitFor(() => runtime.get(c.data.taskId)?.status === 'succeeded');
      expect(check(runtime.get(c.data.taskId)!)).toBe(true);
    }
  });

  it('brief / game 场景：stale、empty、unavailable', async () => {
    const stale = await new MockApiClient({ scenario: () => 'brief-stale', timeScale: 0.001 }).brief(30);
    expect(stale.ok && stale.data.stale).toBe(true);
    const empty = await new MockApiClient({ scenario: () => 'brief-empty', timeScale: 0.001 }).brief(30);
    expect(empty.ok && empty.data.items.length).toBe(0);
    const down = await new MockApiClient({ scenario: () => 'brief-unavailable', timeScale: 0.001 }).brief(30);
    expect(!down.ok && down.error.code).toBe('BRIEF_UNAVAILABLE');
    const pack = await new MockApiClient({ scenario: () => 'game-empty', timeScale: 0.001 }).pack(20);
    expect(pack.ok && pack.data.questions.length).toBe(0);
    expect(stale.ok && stale.meta.dataMode).toBe('mock');
  });
});
