import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HttpApiClient } from '../api/http-client';
import { AccessCodeStore } from '../store/access-code-store';

const CODE = 'ks_abcdefghijklmnopqrstuvwxyz012345';
const xor = (s: string) => Buffer.from(s, 'utf8').map((b) => b ^ 0x5a);
const cipher = (available = true) => ({
  available: () => available,
  encrypt: (s: string) => Buffer.from(xor(s)),
  decrypt: (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8'),
});

describe('体验码本机保存', () => {
  it('加密保存、能读回、清除后没有；文件里没有原文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-ac-'));
    const s = new AccessCodeStore(dir, cipher());
    expect(s.save(CODE)).toBe(true);
    expect(readFileSync(join(dir, 'access-code.bin')).toString('utf8')).not.toContain(CODE);
    expect(new AccessCodeStore(dir, cipher()).load()).toBe(CODE);
    s.clear();
    expect(new AccessCodeStore(dir, cipher()).load()).toBeNull();
  });

  it('安全存储不可用时只在内存里保留，不写文件；格式不对拒绝', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-ac-'));
    const s = new AccessCodeStore(dir, cipher(false));
    expect(s.save(CODE)).toBe(false);
    expect(s.load()).toBe(CODE);
    expect(readdirSync(dir)).toEqual([]);
    expect(() => s.save('short')).toThrow();
  });
});

describe('HttpApiClient 与体验码', () => {
  const meta = { requestId: 'r', dataMode: 'live', servedAt: '2026-11-16T06:00:00Z' };
  it('领取会话时带上体验码；被停用（403）后丢掉会话，换体验码后重新领取', async () => {
    const sent: (string | undefined)[] = [];
    let valid = CODE;
    let usage = 0;
    const fetchFn = async (url: string, init?: RequestInit) => {
      if (url.endsWith('/sessions')) {
        const body = JSON.parse(String(init?.body)) as { accessCode?: string };
        sent.push(body.accessCode);
        if (body.accessCode !== valid) return new Response(JSON.stringify({ error: { code: 'ACCESS_CODE_REQUIRED', message: 'x', retryable: false }, meta }), { status: 403 });
        return new Response(JSON.stringify({ data: { sessionToken: `tok-${sent.length}-abcdefghijklmnop`, expiresAt: '2099-01-01T00:00:00Z', features: {} }, meta }), { status: 200 });
      }
      usage++;
      if (usage === 2) return new Response(JSON.stringify({ error: { code: 'ACCESS_CODE_REQUIRED', message: 'revoked', retryable: false }, meta }), { status: 403 });
      return new Response(JSON.stringify({ data: { ok: true }, meta }), { status: 200 });
    };
    let code: string | undefined = CODE;
    const client = new HttpApiClient({
      baseUrl: 'http://backend.test',
      fetch: fetchFn,
      sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false, ...(code ? { accessCode: code } : {}) }),
    });
    expect((await client.usage()).ok).toBe(true);
    // 服务端停用了这个体验码
    valid = 'ks_newcode_abcdefghijklmnopqrstuv';
    const revoked = await client.usage();
    expect(!revoked.ok && revoked.error.code).toBe('ACCESS_CODE_REQUIRED');
    const stillOld = await client.usage();
    expect(!stillOld.ok && stillOld.error.code).toBe('ACCESS_CODE_REQUIRED'); // 旧体验码领不到新会话，不会无限重试
    code = valid;
    client.resetSession();
    expect((await client.usage()).ok).toBe(true);
    expect(sent).toEqual([CODE, CODE, valid]);
  });
});
