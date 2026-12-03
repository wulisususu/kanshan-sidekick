import { describe, expect, it } from 'vitest';
import { MockApiClient } from '../../../tests/fixtures/mock-client';
import askScript from '../../../../../contracts/mock/streams/ask-success.json';
import decisionScript from '../../../../../contracts/mock/streams/decision-evidence-first.json';

describe('shared event scripts', () => {
  it('replays the shared ask event sequence and payload', async () => {
    const client = new MockApiClient({ scenario: () => 'ask-stream-success', timeScale: 0.001 });
    const task = await client.ask({ question: '测试问题', conversationId: null, sourceContext: 'panel' });
    if (!task.ok) throw new Error('task creation failed');
    const events: { type: string; data: unknown }[] = [];
    await client.streamEvents(task.data.taskId, null, new AbortController().signal, {
      onEvent: (event) => events.push({ type: event.type, data: event.data }), onActivity: () => undefined,
    });
    expect(events.map((e) => e.type)).toEqual(askScript.map((e) => e.type));
    expect(events.filter((e) => e.type === 'ask.answer.delta').map((e) => e.data))
      .toEqual(askScript.filter((e) => e.type === 'ask.answer.delta').map((e) => e.data));
  });

  it('replays the shared decision event sequence', async () => {
    const client = new MockApiClient({ scenario: () => 'decision-evidence-first', timeScale: 0.001 });
    const task = await client.decide({ question: '测试问题', planId: 'p', angles: [{ angleId: 'a1', query: '测试' }], depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
    if (!task.ok) throw new Error('task creation failed');
    const events: string[] = [];
    await client.streamEvents(task.data.taskId, null, new AbortController().signal, {
      onEvent: (event) => events.push(event.type), onActivity: () => undefined,
    });
    expect(events).toEqual(decisionScript.map((e) => e.type));
  });

  it('keeps analysis-failure behavior when deepening a task', async () => {
    const client = new MockApiClient({ scenario: () => 'decision-analysis-fail', timeScale: 0.001 });
    const parent = await client.decide({ question: '测试问题', planId: 'p', angles: [{ angleId: 'a1', query: '测试' }], depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
    if (!parent.ok) throw new Error('task creation failed');
    const task = await client.deepen(parent.data.taskId, 'full');
    if (!task.ok) throw new Error('deepening failed');
    const events: string[] = [];
    await client.streamEvents(task.data.taskId, null, new AbortController().signal, {
      onEvent: (event) => events.push(event.type), onActivity: () => undefined,
    });
    expect(events).toContain('decision.evidence');
    expect(events).toContain('task.error');
    expect(events).not.toContain('decision.report');
  });
});
