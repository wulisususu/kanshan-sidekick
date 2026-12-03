import { copyFileSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTRACTS_DIR, makeApp, newSession } from '../helpers.js';

describe('真实服务启动', () => {
  it('部署只有 OpenAPI 时可启动，未配置的上游明确返回不可用', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'kanshan-contract-'));
    try {
      copyFileSync(join(CONTRACTS_DIR, 'openapi.yaml'), join(directory, 'openapi.yaml'));
      const app = await makeApp({ NODE_ENV: 'production', KANSHAN_CONTRACTS_DIR: directory });
      try {
        const health = await app.inject('/api/v1/health');
        expect(health.json()).toMatchObject({ data: { status: 'degraded' }, meta: { dataMode: 'live' } });
        const { auth } = await newSession(app, { demoMode: false });
        const brief = await app.inject({ url: '/api/v1/brief', headers: auth });
        expect(brief.statusCode).toBe(503);
        expect(brief.json().error.code).toBe('BRIEF_UNAVAILABLE');
      } finally {
        await app.close();
      }
    } finally {
      rmSync(join(directory, 'openapi.yaml'), { force: true });
      rmdirSync(directory);
    }
  });
});
