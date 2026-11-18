/**
 * 奇旅联调回归（AI-6 I1）：前后端真正接通时暴露的契约一致性问题。
 * - 共享 Mock 的逐句溯源：sourceIds 必须是本任务来源卡的 url（前端按 url 建索引）；
 * - 回应可带 Idempotency-Key：响应丢失后重试拿到同一个回应，而不是 409；
 * - 快进到达并发 / 重复调用：每次返回同一份统计。
 */
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { expectContract, makeApp, newSession, waitForTask, type TestSession } from '../helpers.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const post = (s: TestSession, url: string, payload: object, headers: Record<string, string> = {}) =>
  app!.inject({ method: 'POST', url: `/api/v1${url}`, headers: { ...s.auth, ...headers }, payload });

async function mockJourneyWithEvent(s: TestSession) {
  const plan = await post(s, '/qilv/journey/plan', { origin: '南京', destination: '杭州', transport: '骑行' });
  expect(plan.statusCode, plan.body).toBe(200);
  const journeyId = plan.json().data.journeyId as string;
  const created = await post(s, '/qilv/journey/event', { journeyId, legIndex: 0 });
  expect(created.statusCode, created.body).toBe(202);
  const snap = await waitForTask(app!, s, created.json().data.taskId, (t) => t.status === 'succeeded');
  return { journeyId, event: snap.qilvEvent as { eventId: string; options: { optionId: string }[]; narrative: { kind: string; sourceIds: string[] }[]; sources: { url: string }[] } };
}

describe('共享 Mock 的逐句溯源（前端按来源 url 建索引）', () => {
  it('讲解：每句 sourceIds 都能在 qilv.sources 的 url 中找到；fact/story 必须有来源', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const res = await post(s, '/qilv/narrate', { sceneId: 'monkey' });
    expect(res.statusCode).toBe(202);
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    const urls = new Set((snap.sources as { url: string }[]).map((c) => c.url));
    expect(snap.qilvNarration.lines.length).toBeGreaterThan(0);
    for (const l of snap.qilvNarration.lines as { kind: string; sourceIds: string[] }[]) {
      for (const id of l.sourceIds) expect(urls.has(id), `sourceId ${id} 不是来源卡 url`).toBe(true);
      if (l.kind === 'fact' || l.kind === 'story') expect(l.sourceIds.length, `${l.kind} 句没有来源`).toBeGreaterThan(0);
      if (l.kind === 'staged' || l.kind === 'link') expect(l.sourceIds).toEqual([]);
    }
  });

  it('路上事件：narrative 的 sourceIds 都能在事件 sources 的 url 中找到', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const { event } = await mockJourneyWithEvent(s);
    const urls = new Set(event.sources.map((c) => c.url));
    for (const n of event.narrative) {
      for (const id of n.sourceIds) expect(urls.has(id), `sourceId ${id} 不是来源卡 url`).toBe(true);
      if (n.kind === 'fact' || n.kind === 'story') expect(n.sourceIds.length).toBeGreaterThan(0);
    }
  });
});

describe('回应幂等（Idempotency-Key）', () => {
  it('同一 key 重试返回第一次的回应（Idempotent-Replayed），不是 409', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const { journeyId, event } = await mockJourneyWithEvent(s);
    const body = { journeyId, eventId: event.eventId, choiceId: event.options[0]!.optionId };
    const key = { 'idempotency-key': `reply-${event.eventId}-1` };
    const first = await post(s, '/qilv/journey/reply', body, key);
    expect(first.statusCode, first.body).toBe(200);
    expectContract(app, first, 'QilvReplyData');
    const retry = await post(s, '/qilv/journey/reply', body, key);
    expect(retry.statusCode).toBe(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.json().data).toEqual(first.json().data);
    // 没带 key 的重复回应仍然 409（一次有效回应的规则不变）
    const dup = await post(s, '/qilv/journey/reply', body);
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('QILV_EVENT_ANSWERED');
  });

  it('幂等记录按会话归属隔离：别人用同一个 key 拿不到回应', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const { journeyId, event } = await mockJourneyWithEvent(s);
    const body = { journeyId, eventId: event.eventId, choiceId: event.options[0]!.optionId };
    const key = { 'idempotency-key': `reply-${event.eventId}-x` };
    expect((await post(s, '/qilv/journey/reply', body, key)).statusCode).toBe(200);
    const other = await newSession(app);
    const res = await post(other, '/qilv/journey/reply', body, key);
    expect(res.statusCode).toBe(404);
  });
});

describe('快进到达：并发与重复调用返回同一份结果', () => {
  it('两个并发到达请求的统计与到达时间完全一致', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const { journeyId } = await mockJourneyWithEvent(s);
    const [a, b] = await Promise.all([post(s, '/qilv/journey/arrive', { journeyId }), post(s, '/qilv/journey/arrive', { journeyId })]);
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
    expect(a.json().data).toEqual(b.json().data);
    expect(a.json().data.skippedCount).toBe(1);
    const again = await post(s, '/qilv/journey/arrive', { journeyId });
    expect(again.json().data).toEqual(a.json().data);
  });
});
