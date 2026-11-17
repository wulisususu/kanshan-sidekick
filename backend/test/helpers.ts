import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';
import { buildApp, type BuildOptions } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/core/config.js';

export const CONTRACTS_DIR = resolve(import.meta.dirname, '../../contracts');

export function testConfig(env: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_PATH: ':memory:',
    KANSHAN_CONTRACTS_DIR: CONTRACTS_DIR,
    KANSHAN_MOCK_TIME_SCALE: '0.01',
    RATE_LIMIT_PER_MINUTE: '10000',
    SESSION_RATE_LIMIT_PER_MINUTE: '10000',
    ...env,
  });
}

export async function makeApp(env: Record<string, string> = {}, extra: Omit<BuildOptions, 'config'> = {}): Promise<FastifyInstance> {
  const app = await buildApp({ config: testConfig(env), ...extra });
  await app.ready();
  return app;
}

export interface TestSession {
  token: string;
  deviceId: string;
  auth: { authorization: string };
}

export async function newSession(app: FastifyInstance, opts: Record<string, unknown> & { headers?: Record<string, string> } = {}): Promise<TestSession> {
  const { headers, ...body } = opts;
  const deviceId = (body.deviceId as string | undefined) ?? randomUUID();
  const res = await app.inject({ method: 'POST', url: '/api/v1/sessions', headers: headers ?? {}, payload: { deviceId, appVersion: '0.1.0', platform: 'windows', ...body } });
  expect(res.statusCode, res.body).toBe(200);
  const token = res.json().data.sessionToken as string;
  return { token, deviceId, auth: { authorization: `Bearer ${token}` } };
}

/** 用 OpenAPI 组件校验响应体：成功 { data: <schema>, meta: SuccessMeta }，错误 ApiErrorResponse。 */
export function expectContract(app: FastifyInstance, res: LightMyRequestResponse | { statusCode: number; json(): unknown }, dataSchema?: string): void {
  const body = res.json() as Record<string, unknown>;
  if (res.statusCode < 400) {
    if (dataSchema) {
      const r = app.contract.validate(dataSchema, body.data);
      expect(r, `${dataSchema}: ${JSON.stringify(r)}`).toEqual({ ok: true });
    }
    expect(app.contract.validate('SuccessMeta', body.meta)).toEqual({ ok: true });
  } else {
    expect(app.contract.validate('ApiErrorResponse', body)).toEqual({ ok: true });
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 轮询任务快照直到满足条件。 */
export async function waitForTask(app: FastifyInstance, s: TestSession, taskId: string, done: (snap: Record<string, any>) => boolean, timeoutMs = 5000) {
  const start = Date.now();
  for (;;) {
    const res = await app.inject({ method: 'GET', url: `/api/v1/tasks/${taskId}`, headers: s.auth });
    const snap = res.json().data;
    if (snap && done(snap)) return snap;
    if (Date.now() - start > timeoutMs) throw new Error(`task ${taskId} timeout: ${res.body}`);
    await sleep(20);
  }
}

export class FakeClock {
  constructor(public t = Date.parse('2026-11-14T06:00:00Z')) {}
  now = () => this.t;
  advance(ms: number) {
    this.t += ms;
  }
}
