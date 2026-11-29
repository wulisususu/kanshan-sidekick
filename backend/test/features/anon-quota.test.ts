/**
 * 公开免码模式的防刷配额：随手问 / 拿主意（计划、分析、深入）/ 心事剧场（复用拿主意）在真实数据下
 * 按「单设备每日 + 单 IP 每日 + 每 IP 每分钟」三层限住；全局硬封顶仍是上游资源（generalModel / zhihuSearch / zhihuDirect）。
 * 演示数据不扣；同一 Idempotency-Key 重放不重复扣；单设备与单 IP 同一事务里扣，任何一层不够都一项不扣。
 */
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { expectContract, makeApp, newSession, type TestSession } from '../helpers.js';

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

const post = (s: TestSession, url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { ...s.auth, ...headers }, payload: payload as Record<string, unknown> });
const ask = (s: TestSession, headers: Record<string, string> = {}) => post(s, '/ask', { question: '下班后怎么学一门新技能？', conversationId: null }, headers);
const plan = (s: TestSession) => post(s, '/decision/plan', { question: '要不要换工作？', sourceContext: 'panel', sourceRef: null });
const decide = (s: TestSession) =>
  post(s, '/decision', { question: '要不要换工作？', planId: 'p', angles: [{ angleId: 'a1', query: '换工作' }, { angleId: 'a2', query: '跳槽后悔' }], depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
const usage = async (s: TestSession) => (await app.inject({ method: 'GET', url: '/api/v1/usage', headers: s.auth })).json().data.resources as { key: string; used: number; remaining: number; scope: string }[];

/** live 模式 + 用演示引擎代替真实上游（只验配额，不碰网络） */
async function liveApp(env: Record<string, string>) {
  const { mockDecisionEngine, mockAskEngine } = await import('../../src/core/engines.js');
  let data!: FastifyInstance['mock'];
  app = await makeApp(
    { KANSHAN_MODE: 'live', ...env },
    {
      liveEngines: {
        decision: {
          plan: async ({ question }) => data.angles(question),
          run: (ctx) => mockDecisionEngine(data, data.profile('default'), 0.01).run(ctx),
          deepen: async () => undefined,
        },
        ask: { run: (ctx, hooks) => mockAskEngine(data, data.profile('default'), 0.01).run(ctx, hooks) },
      },
    },
  );
  data = app.mock;
}

describe('公开免码模式的防刷配额', () => {
  it('不带体验码直接领会话就能用（REQUIRE_ACCESS_CODE 默认关闭）', async () => {
    await liveApp({});
    const s = await newSession(app);
    const r = await ask(s);
    expect(r.statusCode, r.body).toBe(202);
    expect(r.json().meta.dataMode).toBe('live');
  });

  it('随手问：单设备每日上限，用完明确告知；换一台设备照常；/usage 如实给出设备剩余次数', async () => {
    await liveApp({ QUOTA_ASK_PER_DEVICE: '2' });
    const a = await newSession(app);
    expect((await ask(a)).statusCode).toBe(202);
    expect((await ask(a)).statusCode).toBe(202);
    const third = await ask(a);
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('QUOTA_EXHAUSTED');
    expect(third.json().error.message).toContain('随手问次数用完了');
    expectContract(app, third);
    expect((await usage(a)).find((r) => r.key === 'askDevice')).toMatchObject({ used: 2, remaining: 0, scope: 'device' });
    const b = await newSession(app);
    expect((await ask(b)).statusCode).toBe(202);
  });

  it('拿主意：计划与分析各有单设备上限（心事剧场走同一条 plan → decide 链路，一起算）', async () => {
    await liveApp({ QUOTA_PLAN_PER_DEVICE: '1', QUOTA_DECISION_PER_DEVICE: '1' });
    const s = await newSession(app);
    expect((await plan(s)).statusCode).toBe(200);
    const p2 = await plan(s);
    expect(p2.statusCode).toBe(429);
    expect(p2.json().error.message).toContain('帮我拿主意');
    expect((await decide(s)).statusCode).toBe(202);
    const d2 = await decide(s);
    expect(d2.statusCode).toBe(429);
    expect(d2.json().error.code).toBe('QUOTA_EXHAUSTED');
    expectContract(app, d2);
  });

  it('同一 Idempotency-Key 重放不重复扣', async () => {
    await liveApp({ QUOTA_ASK_PER_DEVICE: '1' });
    const s = await newSession(app);
    const h = { 'idempotency-key': 'ask-retry-0001' };
    expect((await ask(s, h)).statusCode).toBe(202);
    const replay = await ask(s, h);
    expect(replay.statusCode).toBe(202);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect((await usage(s)).find((r) => r.key === 'askDevice')).toMatchObject({ used: 1 });
  });

  it('换 deviceId 绕不过：同一出口 IP 每天有总上限；IP 不够时单设备计数也不扣（同一事务）；IP 计数不出现在 /usage', async () => {
    await liveApp({ QUOTA_AI_TASKS_PER_IP: '3' });
    const codes: number[] = [];
    let last: TestSession | null = null;
    for (let i = 0; i < 4; i++) {
      last = await newSession(app); // 每次一个新 deviceId
      const r = await ask(last);
      codes.push(r.statusCode);
      if (r.statusCode === 429) expect(r.json().error.message).toContain('当前网络今天的使用次数到上限了');
    }
    expect(codes).toEqual([202, 202, 202, 429]);
    const res = await usage(last!);
    expect(res.find((r) => r.key === 'askDevice')).toMatchObject({ used: 0 });
    expect(res.some((r) => r.key === 'aiTasksPerIp')).toBe(false);
    expect(res.every((r) => r.scope === 'global' || r.scope === 'device')).toBe(true);
  });

  it('创建 AI 任务的接口每 IP 每分钟单独限流（比全局更紧）', async () => {
    await liveApp({ TASK_RATE_LIMIT_PER_MINUTE: '2' });
    const s = await newSession(app);
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await ask(s)).statusCode);
    expect(codes).toEqual([202, 202, 429]);
    // 读接口不受这条限流影响
    expect((await app.inject({ method: 'GET', url: '/api/v1/usage', headers: s.auth })).statusCode).toBe(200);
  });

  it('演示数据不扣单设备 / 单 IP 配额', async () => {
    app = await makeApp({ QUOTA_ASK_PER_DEVICE: '1', QUOTA_AI_TASKS_PER_IP: '1' });
    const s = await newSession(app);
    for (let i = 0; i < 3; i++) {
      const r = await ask(s);
      expect(r.statusCode).toBe(202);
      expect(r.json().meta.dataMode).toBe('mock');
    }
  });
});
