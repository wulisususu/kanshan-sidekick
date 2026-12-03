import { expect, it } from 'vitest';
import { HttpApiClient } from '../api/http-client';

it('只接受标明实时或缓存的响应，也拒绝来自旧示意服务的会话', async () => {
  const token = { sessionToken: 'token-abcdefghijklmnop', expiresAt: '2099-01-01T00:00:00Z', features: {} };
  const clientFor = (sessionMode: string, briefMode: string | undefined) => new HttpApiClient({
    baseUrl: 'http://backend.test',
    fetch: async (url) => {
      const session = url.endsWith('/sessions');
      return Response.json({
        data: session ? token : { items: [] },
        meta: { requestId: 'r', dataMode: session ? sessionMode : briefMode, servedAt: '2026-11-29T00:00:00Z' },
      });
    },
    sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false }),
  });
  expect(await clientFor('mock', 'live').ensureSession()).toMatchObject({ ok: false });
  expect(await clientFor('live', 'mock').brief(20)).toMatchObject({ ok: false });
  expect(await clientFor('live', undefined).brief(20)).toMatchObject({ ok: false });
  expect(await clientFor('live', 'cache').brief(20)).toMatchObject({ ok: true, meta: { dataMode: 'cache' } });
});

it('已声明为示意的事件流和事件都不会交给渲染端', async () => {
  const envelope = { type: 'ask.answer.delta', eventId: 't:1', meta: { dataMode: 'mock' }, data: { delta: '不应显示' } };
  const frames: unknown[] = [];
  const clientFor = (declaredMode: string) => new HttpApiClient({
    baseUrl: 'http://backend.test',
    fetch: async (url) => url.endsWith('/sessions')
      ? Response.json({
          data: { sessionToken: 'token-abcdefghijklmnop', expiresAt: '2099-01-01T00:00:00Z', features: {} },
          meta: { requestId: 'r', dataMode: 'live', servedAt: '2026-11-29T00:00:00Z' },
        })
      : new Response(`data: ${JSON.stringify(envelope)}\n\n`, { headers: { 'X-Data-Mode': declaredMode } }),
    sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false }),
  });
  const handlers = { onActivity() {}, onEvent: (event: unknown) => frames.push(event) };
  const signal = new AbortController().signal;
  expect(await clientFor('mock').streamEvents('t', null, signal, handlers)).toMatchObject({ kind: 'error' });
  expect(await clientFor('live').streamEvents('t', null, signal, handlers)).toMatchObject({ kind: 'error' });
  expect(frames).toEqual([]);
});

it.each(['[示意]', '［示意］'])('拒绝带有旧标签的随手问正文，即使服务把数据模式标为实时 (%s)', async (prefix) => {
  const text = `${prefix}RAG（检索增强生成）`;
  const source = { title: `${prefix}普通原文标题` };
  const events = [
    { type: 'ask.sources', eventId: 't:1', data: { sources: [source] } },
    { type: 'ask.answer.delta', eventId: 't:2', data: { text } },
  ];
  const meta = { requestId: 'r', dataMode: 'live', servedAt: '2026-11-29T00:00:00Z' };
  const client = new HttpApiClient({
    baseUrl: 'http://backend.test',
    fetch: async (url) => {
      if (url.endsWith('/sessions')) return Response.json({
        meta, data: { sessionToken: 'token-abcdefghijklmnop', expiresAt: '2099-01-01T00:00:00Z', features: {} },
      });
      if (url.endsWith('/events')) return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
      return Response.json({ meta, data: { kind: 'ask', answer: text, question: `${prefix}用户输入` } });
    },
    sessionRequest: () => ({ deviceId: 'd', appVersion: '0.1.0', platform: 'linux', demoMode: false }),
  });
  expect(await client.getTask('t')).toMatchObject({ ok: false });
  const received: unknown[] = [];
  const end = await client.streamEvents('t', null, new AbortController().signal, { onActivity() {}, onEvent: (event) => received.push(event) });
  expect(end.kind).toBe('error');
  expect(received).toEqual([events[0]]);
});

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
