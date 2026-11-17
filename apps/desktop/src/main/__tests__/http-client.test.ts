import { expect, it } from 'vitest';
import { HttpApiClient } from '../api/http-client';

it('会话失效后重新领取时携带上一个 token，用于继承任务归属（API-01 V1.0.1）', async () => {
  const calls: { url: string; auth: string | null }[] = [];
  let n = 0;
  const meta = { requestId: 'r', dataMode: 'live', servedAt: '2026-11-14T06:00:00Z' };
  const fetchFn = async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url, auth: headers.get('Authorization') });
    if (url.endsWith('/sessions')) {
      n++;
      const body = { data: { sessionToken: `token-${n}-abcdefghijklmnop`, expiresAt: '2099-01-01T00:00:00Z', features: {} }, meta };
      return new Response(JSON.stringify(body), { status: 200 });
    }
    // 第一次业务请求返回 401，模拟会话过期
    if (calls.filter((c) => c.url.endsWith('/usage')).length === 1) {
      return new Response(JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'x', retryable: false }, meta }), { status: 401 });
    }
    return new Response(JSON.stringify({ data: { ok: true }, meta }), { status: 200 });
  };
  const client = new HttpApiClient({
    baseUrl: 'http://backend.test',
    fetch: fetchFn,
    sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false }),
  });
  const r = await client.usage();
  expect(r.ok).toBe(true);
  const sessions = calls.filter((c) => c.url.endsWith('/sessions'));
  expect(sessions.map((c) => c.auth)).toEqual([null, 'Bearer token-1-abcdefghijklmnop']);
});

it('服务端拒绝续期（401 renewal_rejected）时丢弃旧 token，不带 Authorization 重新领取', async () => {
  const sessionAuth: (string | null)[] = [];
  let usageCalls = 0;
  const meta = { requestId: 'r', dataMode: 'live', servedAt: '2026-11-14T06:00:00Z' };
  const fetchFn = async (url: string, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get('Authorization');
    if (url.endsWith('/sessions')) {
      sessionAuth.push(auth);
      if (auth) {
        const error = { code: 'AUTH_REQUIRED', message: 'x', retryable: false, details: [{ field: 'authorization', reason: 'renewal_rejected' }] };
        return new Response(JSON.stringify({ error, meta }), { status: 401 });
      }
      const body = { data: { sessionToken: `token-${sessionAuth.length}-abcdefghijklmnop`, expiresAt: '2099-01-01T00:00:00Z', features: {} }, meta };
      return new Response(JSON.stringify(body), { status: 200 });
    }
    usageCalls++;
    if (usageCalls === 1) return new Response(JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'x', retryable: false }, meta }), { status: 401 });
    return new Response(JSON.stringify({ data: { ok: true }, meta }), { status: 200 });
  };
  const client = new HttpApiClient({
    baseUrl: 'http://backend.test',
    fetch: fetchFn,
    sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false }),
  });
  expect((await client.usage()).ok).toBe(true);
  expect(sessionAuth).toEqual([null, 'Bearer token-1-abcdefghijklmnop', null]);
});

it('ask/decide 支持复用同一个 Idempotency-Key（网络失败后重试不重复建任务）；不传则每次随机', async () => {
  const keys: (string | null)[] = [];
  const meta = { requestId: 'r', dataMode: 'live', servedAt: '2026-11-18T00:00:00Z' };
  const fetchFn = async (_url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    keys.push(headers.get('Idempotency-Key'));
    if (_url.endsWith('/sessions')) {
      return new Response(JSON.stringify({ data: { sessionToken: 'token-abcdefghijklmnop', expiresAt: '2099-01-01T00:00:00Z', features: {} }, meta }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: { taskId: 'tsk_1', status: 'submitting', kind: 'ask', createdAt: '2026-11-18T00:00:00Z' }, meta }), { status: 200 });
  };
  const client = new HttpApiClient({ baseUrl: 'http://backend.test', fetch: fetchFn, sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false }) });
  const req = { question: '同一个问题', conversationId: null, sourceContext: 'panel' } as const;
  await client.ask(req, 'reuse-key-1');
  await client.ask(req, 'reuse-key-1');
  await client.ask(req);
  await client.ask(req);
  // 会话请求不带幂等键；两次复用同键；两次未传键各自随机且互不相同
  const askKeys = keys.slice(1);
  expect(askKeys[0]).toBe('reuse-key-1');
  expect(askKeys[1]).toBe('reuse-key-1');
  expect(askKeys[2]).not.toBe(askKeys[3]);
  expect(askKeys[2]).not.toBe('reuse-key-1');
});
