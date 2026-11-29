import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { liveWarnings, loadConfig } from '../../src/core/config.js';
import { expectContract, makeApp } from '../helpers.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const CODE_A = 'judgeA-0123456789abcdefghij';
const CODE_B = 'judgeB-0123456789abcdefghij';
const CODES = `judge-a:${sha(CODE_A)},judge-b:${sha(CODE_B)}`;

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const body = (extra: Record<string, unknown> = {}, deviceId = crypto.randomUUID()) => ({ deviceId, appVersion: '0.1.0', platform: 'windows', ...extra });
const create = (payload: Record<string, unknown>, headers: Record<string, string> = {}) => app!.inject({ method: 'POST', url: '/api/v1/sessions', payload, headers });

describe('体验码访问控制（公网部署）', () => {
  it('开启后没有或错误的体验码领不到会话（403 ACCESS_CODE_REQUIRED），正确的可以', async () => {
    app = await makeApp({ REQUIRE_ACCESS_CODE: 'true', ACCESS_CODES: CODES });
    for (const payload of [body(), body({ accessCode: 'wrong-code-0123456789abcdef' })]) {
      const r = await create(payload);
      expect(r.statusCode).toBe(403);
      expect(r.json().error.code).toBe('ACCESS_CODE_REQUIRED');
      expectContract(app, r);
    }
    const ok = await create(body({ accessCode: CODE_A }));
    expect(ok.statusCode, ok.body).toBe(200);
    expectContract(app, ok, 'SessionData');
  });

  it('生产环境默认公开免码（下载即用）；REQUIRE_ACCESS_CODE=true 是应急开关，体验码列表为空时拒绝所有会话并给出启动警告', async () => {
    const open = loadConfig({ NODE_ENV: 'production', KANSHAN_MODE: 'live', DATABASE_PATH: ':memory:' });
    expect(open.access.required).toBe(false);
    expect(liveWarnings(open).join('\n')).not.toMatch(/REQUIRE_ACCESS_CODE|不适合公网/);
    app = await makeApp({ NODE_ENV: 'production', KANSHAN_MODE: 'live' });
    expect((await create(body())).statusCode).toBe(200);
    await app.close();
    const locked = loadConfig({ NODE_ENV: 'production', KANSHAN_MODE: 'live', REQUIRE_ACCESS_CODE: 'true', DATABASE_PATH: ':memory:' });
    expect(locked.access.required).toBe(true);
    expect(liveWarnings(locked).join('\n')).toContain('ACCESS_CODES 为空');
    app = await makeApp({ NODE_ENV: 'production', KANSHAN_MODE: 'live', REQUIRE_ACCESS_CODE: 'true' });
    expect((await create(body())).statusCode).toBe(403);
  });

  it('同一数据库重启后去掉某个体验码：用它领取的会话返回 403，其他体验码不受影响', async () => {
    const dir = (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'kanshan-ac-'));
    const DATABASE_PATH = `${dir}/db.sqlite`;
    app = await makeApp({ REQUIRE_ACCESS_CODE: 'true', ACCESS_CODES: CODES, DATABASE_PATH });
    const a = (await create(body({ accessCode: CODE_A }))).json().data.sessionToken;
    const b = (await create(body({ accessCode: CODE_B }))).json().data.sessionToken;
    await app.close();
    app = await makeApp({ REQUIRE_ACCESS_CODE: 'true', ACCESS_CODES: `judge-a:${sha(CODE_A)}`, DATABASE_PATH });
    const ua = await app.inject({ method: 'GET', url: '/api/v1/usage', headers: { authorization: `Bearer ${a}` } });
    const ub = await app.inject({ method: 'GET', url: '/api/v1/usage', headers: { authorization: `Bearer ${b}` } });
    expect(ua.statusCode).toBe(200);
    expect(ub.statusCode).toBe(403);
    expect(ub.json().error.code).toBe('ACCESS_CODE_REQUIRED');
  });

  it('设备级额度按体验码计算：同一体验码换 deviceId 不会得到新额度', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live', REQUIRE_ACCESS_CODE: 'true', ACCESS_CODES: CODES, QUOTA_ZHIHU_DIRECT_PER_DEVICE: '2' });
    const tokens = [];
    for (let i = 0; i < 3; i++) tokens.push((await create(body({ accessCode: CODE_A }))).json().data.sessionToken);
    // 用体验码作为计数主体扣两次（模拟两次直答）
    app.quota.consume({ resource: 'zhihuDirectDevice', deviceId: 'code:judge-a' });
    app.quota.consume({ resource: 'zhihuDirectDevice', deviceId: 'code:judge-a' });
    for (const t of tokens) {
      const u = await app.inject({ method: 'GET', url: '/api/v1/usage', headers: { authorization: `Bearer ${t}` } });
      const dev = u.json().data.resources.find((r: { key: string }) => r.key === 'zhihuDirectDevice');
      expect(dev).toMatchObject({ used: 2, remaining: 0 });
    }
    const other = (await create(body({ accessCode: CODE_B }))).json().data.sessionToken;
    const u = await app.inject({ method: 'GET', url: '/api/v1/usage', headers: { authorization: `Bearer ${other}` } });
    expect(u.json().data.resources.find((r: { key: string }) => r.key === 'zhihuDirectDevice')).toMatchObject({ used: 0 });
  });

  it('领取会话单独限流（每 IP 每分钟）', async () => {
    app = await makeApp({ SESSION_RATE_LIMIT_PER_MINUTE: '3' });
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await create(body())).statusCode);
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  it('配置校验：ACCESS_CODES 只接受 标签:sha256，标签不能重复', () => {
    const base = { NODE_ENV: 'test', DATABASE_PATH: ':memory:' };
    expect(() => loadConfig({ ...base, ACCESS_CODES: 'judge-a:plaintextcode' })).toThrow(/sha256/);
    expect(() => loadConfig({ ...base, ACCESS_CODES: `a:${sha('x')},a:${sha('y')}` })).toThrow(/重复/);
  });

  it('未开启时照常可用；带了有效体验码也会按体验码计额度', async () => {
    app = await makeApp({ ACCESS_CODES: CODES });
    expect((await create(body())).statusCode).toBe(200);
    expect((await create(body({ accessCode: 'not-valid-but-ignored-000000' }))).statusCode).toBe(200);
    expect((await create(body({ accessCode: CODE_A }))).statusCode).toBe(200);
  });
});
