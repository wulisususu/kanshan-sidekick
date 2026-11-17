import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { AppError } from '../../src/core/errors.js';
import { FakeClock, expectContract, makeApp, newSession, testConfig } from '../helpers.js';

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

describe('健康检查（API-02）', () => {
  it('无需登录，返回 ok / 版本 / 时间，不含路径或密钥', async () => {
    app = await makeApp({ ZHIHU_ACCESS_SECRET: 'zh-secret-value-xyz', DATABASE_PATH: ':memory:' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expectContract(app, res, 'HealthData');
    expect(res.json().data.status).toBe('ok');
    expect(res.body).not.toContain('zh-secret-value-xyz');
    expect(res.body).not.toMatch(/memory|\.db|\/opt\//);
  });

  it('live 模式缺少上游密钥时为 degraded（不说明缺哪个）', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.json().data.status).toBe('degraded');
    expect(res.json().meta.dataMode).toBe('live');
  });
});

describe('统一错误包装（规范 2.2）', () => {
  it('缺少或伪造 Authorization → 401 AUTH_REQUIRED', async () => {
    app = await makeApp();
    for (const headers of [{}, { authorization: 'Bearer not-a-real-session-token-000' }, { authorization: 'Basic abc' }]) {
      const res = await app.inject({ method: 'GET', url: '/api/v1/usage', headers });
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toEqual({ code: 'AUTH_REQUIRED', message: expect.any(String), retryable: false });
      expectContract(app, res);
    }
  });

  it('会话过期后 401，客户端可重新领取', async () => {
    const clock = new FakeClock();
    app = await makeApp({ SESSION_TTL_MINUTES: '5' }, { clock });
    const s = await newSession(app);
    expect((await app.inject({ method: 'GET', url: '/api/v1/usage', headers: s.auth })).statusCode).toBe(200);
    clock.advance(5 * 60_000 + 1);
    expect((await app.inject({ method: 'GET', url: '/api/v1/usage', headers: s.auth })).statusCode).toBe(401);
  });

  it('X-Request-Id 回显到 meta.requestId；非法值被替换', async () => {
    app = await makeApp();
    const ok = await app.inject({ method: 'GET', url: '/api/v1/health', headers: { 'x-request-id': 'client-req-42' } });
    expect(ok.json().meta.requestId).toBe('client-req-42');
    const bad = await app.inject({ method: 'GET', url: '/api/v1/health', headers: { 'x-request-id': 'bad id\nINJECT' } });
    expect(bad.json().meta.requestId).toMatch(/^req_/);
  });

  it('非法 JSON / 字段校验失败 → 400 VALIDATION_ERROR，details 定位字段', async () => {
    app = await makeApp();
    const broken = await app.inject({ method: 'POST', url: '/api/v1/sessions', headers: { 'content-type': 'application/json' }, payload: '{oops' });
    expect(broken.statusCode).toBe(400);
    expect(broken.json().error.code).toBe('VALIDATION_ERROR');
    expectContract(app, broken);

    const missing = await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { appVersion: '0.1.0', platform: 'windows' } });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.details).toContainEqual({ field: 'deviceId', reason: 'required' });

    const extra = await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { deviceId: crypto.randomUUID(), appVersion: '1', platform: 'windows', hack: 1 } });
    expect(extra.json().error.details).toContainEqual({ field: 'hack', reason: 'unknown_field' });
  });

  it('未知异常脱敏为 500 INTERNAL_ERROR，不返回堆栈', async () => {
    // buildApp 返回时尚未 ready，可以追加测试路由。
    app = await buildApp({ config: testConfig() });
    app.get('/api/v1/__boom', { config: { public: true } }, async () => {
      throw new Error('db password=hunter2 at /opt/secret/path');
    });
    app.get('/api/v1/__app_error', { config: { public: true } }, async () => {
      throw new AppError('RATE_LIMITED', { retryAfterSec: 7 });
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/__boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toEqual({ code: 'INTERNAL_ERROR', message: '服务内部错误', retryable: false });
    expect(res.body).not.toMatch(/hunter2|\/opt\/secret|at /);
    const limited = await app.inject({ method: 'GET', url: '/api/v1/__app_error' });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('7');
  });

  it('频率限制 → 429 RATE_LIMITED + Retry-After', async () => {
    app = await makeApp({ RATE_LIMIT_PER_MINUTE: '3' });
    const codes: number[] = [];
    let last;
    for (let i = 0; i < 4; i++) {
      last = await app.inject({ method: 'GET', url: '/api/v1/health' });
      codes.push(last.statusCode);
    }
    expect(codes).toEqual([200, 200, 200, 429]);
    expect(last!.json().error.code).toBe('RATE_LIMITED');
    expect(last!.json().error.retryable).toBe(true);
    expect(Number(last!.headers['retry-after'])).toBeGreaterThan(0);
    expectContract(app, last!);
  });
});

describe('可信代理与限流', () => {
  it('生产环境默认不信任客户端伪造的转发 IP', async () => {
    app = await makeApp({ NODE_ENV: 'production', KANSHAN_MODE: 'live', RATE_LIMIT_PER_MINUTE: '1' });
    const request = (ip: string) => app.inject({
      method: 'GET', url: '/api/v1/health', remoteAddress: '203.0.113.10', headers: { 'x-forwarded-for': ip },
    });
    expect((await request('198.51.100.1')).statusCode).toBe(200);
    expect((await request('198.51.100.2')).statusCode).toBe(429);
  });

  it('仅来自明确配置的可信代理时使用转发 IP', async () => {
    app = await makeApp({ NODE_ENV: 'production', KANSHAN_MODE: 'live', RATE_LIMIT_PER_MINUTE: '1', TRUSTED_PROXIES: '127.0.0.1, ::1' });
    const request = (remoteAddress: string, ip: string) => app.inject({
      method: 'GET', url: '/api/v1/health', remoteAddress, headers: { 'x-forwarded-for': ip },
    });
    expect((await request('127.0.0.1', '198.51.100.1')).statusCode).toBe(200);
    expect((await request('127.0.0.1', '198.51.100.2')).statusCode).toBe(200);
    expect((await request('127.0.0.1', '198.51.100.1')).statusCode).toBe(429);
    // 代理附加了实际客户端地址时，客户端提供的左侧伪造地址不能改变限流身份。
    expect((await request('127.0.0.1', '192.0.2.1, 198.51.100.10')).statusCode).toBe(200);
    expect((await request('127.0.0.1', '192.0.2.2, 198.51.100.10')).statusCode).toBe(429);
    expect((await request('203.0.113.10', '198.51.100.3')).statusCode).toBe(200);
    expect((await request('203.0.113.10', '198.51.100.4')).statusCode).toBe(429);
  });
});

describe('匿名会话（API-01）', () => {
  it('签发不可预测的 token，功能开关如实反映 mock 能力', async () => {
    app = await makeApp();
    const a = await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { deviceId: crypto.randomUUID(), appVersion: '0.1.0', platform: 'macos' } });
    const b = await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { deviceId: crypto.randomUUID(), appVersion: '0.1.0', platform: 'windows' } });
    expectContract(app, a, 'SessionData');
    expect(a.json().data.sessionToken).not.toBe(b.json().data.sessionToken);
    expect(a.json().data.sessionToken.length).toBeGreaterThanOrEqual(40);
    expect(a.json().data.features).toEqual({ dailyBrief: true, highVote: true, quickAsk: true, decision: true, oauth: true, qilv: true });
    expect(a.json().meta.dataMode).toBe('mock');
  });

  it('platform 只接受契约中的 windows|macos|linux（linux 用于开发测试）', async () => {
    app = await makeApp();
    const linux = await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { deviceId: crypto.randomUUID(), appVersion: '0.1.0', platform: 'linux' } });
    expect(linux.statusCode).toBe(200);
    const res = await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { deviceId: crypto.randomUUID(), appVersion: '0.1.0', platform: 'freebsd' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toContainEqual({ field: 'platform', reason: 'invalid_value' });
  });

  it('live 服务默认拒绝演示会话；允许后演示会话拿到 mock 数据', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' });
    const denied = await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { deviceId: crypto.randomUUID(), appVersion: '0.1.0', platform: 'windows', demoMode: true } });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('FEATURE_DISABLED');
    const live = await newSession(app);
    const features = (await app.inject({ method: 'POST', url: '/api/v1/sessions', payload: { deviceId: live.deviceId, appVersion: '0.1.0', platform: 'windows' } })).json().data.features;
    // 没有配置知乎 / DeepSeek：随手问与决策台在 live 下如实关闭。
    expect(features).toEqual({ dailyBrief: true, highVote: true, quickAsk: false, decision: false, oauth: false, qilv: false });
    await app.close();

    app = await makeApp({ KANSHAN_MODE: 'live', ALLOW_DEMO_SESSIONS: 'true' });
    const demo = await newSession(app, { demoMode: true });
    const brief = await app.inject({ method: 'GET', url: '/api/v1/brief', headers: demo.auth });
    expect(brief.json().meta.dataMode).toBe('mock');
  });
});

describe('Mock 场景请求头 X-Kanshan-Mock-Scenario', () => {
  const usage = (s: { auth: Record<string, string> }, scenario: string) =>
    app.inject({ method: 'GET', url: '/api/v1/usage', headers: { ...s.auth, 'x-kanshan-mock-scenario': scenario } });

  it('非生产环境的 Mock 数据请求可切换场景，未知场景名 400', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live', ALLOW_DEMO_SESSIONS: 'true' });
    const demo = await newSession(app, { demoMode: true });
    expect((await usage(demo, 'service-quota-exhausted')).json().data.resources[0].remaining).toBe(0);
    const bad = await usage(demo, 'no-such-scenario');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details).toContainEqual({ field: 'x-kanshan-mock-scenario', reason: 'invalid_value' });
  });

  it('生产环境忽略请求头：演示会话只能用配置的默认场景', async () => {
    app = await makeApp({ NODE_ENV: 'production', KANSHAN_MODE: 'live', ALLOW_DEMO_SESSIONS: 'true', REQUIRE_ACCESS_CODE: 'false' });
    const demo = await newSession(app, { demoMode: true });
    const switched = await usage(demo, 'service-quota-exhausted');
    expect(switched.statusCode).toBe(200);
    expect(switched.json().meta.dataMode).toBe('mock');
    expect(switched.json().data.resources[0].remaining).toBeGreaterThan(0);
    expect((await usage(demo, 'no-such-scenario')).statusCode).toBe(200);
  });

  it('真实数据请求不受请求头影响', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' });
    const live = await newSession(app);
    const res = await usage(live, 'service-quota-exhausted');
    expect(res.json().meta.dataMode).toBe('live');
    expect(res.json().data.resources.find((r: { key: string }) => r.key === 'zhihuDirect').remaining).toBeGreaterThan(0);
  });
});

describe('未知路由', () => {
  it('404 VALIDATION_ERROR，消息为“接口不存在”；/api/v1/ 下先鉴权再匹配路由', async () => {
    app = await makeApp();
    // 未登录时 /api/v1/ 下的任何路径都先返回 401，不暴露哪些路径存在。
    expect((await app.inject({ method: 'GET', url: '/api/v1/nope' })).statusCode).toBe(401);
    const s = await newSession(app);
    for (const url of ['/api/v1/nope', '/api/v2/health', '/']) {
      const res = await app.inject({ method: 'GET', url, headers: s.auth });
      expect(res.statusCode).toBe(404);
      expectContract(app, res);
      expect(res.json().error).toMatchObject({ code: 'VALIDATION_ERROR', message: '接口不存在', details: [{ field: 'path', reason: 'not_found' }] });
    }
  });
});
