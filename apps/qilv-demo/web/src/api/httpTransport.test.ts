import {afterEach, describe, expect, it, vi} from 'vitest';
import {createHttpTransport} from './httpTransport';
import {QilvApiError} from './types';

const encoder = new TextEncoder();

/** 把若干 SSE 文本片段做成一个可读流，模拟分块到达 */
const streamOf = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });

const ok = (data: unknown) =>
  new Response(JSON.stringify({data, meta: {}}), {status: 200, headers: {'Content-Type': 'application/json'}});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('httpTransport 请求头', () => {
  it('POST 带 Bearer 与 JSON content-type，返回 data 信封内容', async () => {
    const fetchMock = vi.fn(async () => ok({taskId: 'tsk_1'}));
    vi.stubGlobal('fetch', fetchMock);

    const t = createHttpTransport({token: 'tk_abc'});
    const res = await t.post<{taskId: string}>('/api/v1/qilv/narrate', {sceneId: 'hz-bridge'});

    expect(res).toEqual({taskId: 'tsk_1'});
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tk_abc');
    expect(init.body).toBe(JSON.stringify({sceneId: 'hz-bridge'}));
  });

  it('错误响应解析出契约错误码', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({error: {code: 'QUOTA_EXHAUSTED', message: '额度不足'}}), {
            status: 429,
            headers: {'Content-Type': 'application/json'},
          }),
      ),
    );
    const t = createHttpTransport({token: 'tk'});
    await expect(t.post('/api/v1/qilv/narrate', {})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
      status: 429,
      retryable: false,
    });
  });

  it('5xx 标记为可重试', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('oops', {status: 503})));
    const t = createHttpTransport({token: 'tk'});
    await expect(t.get('/api/v1/tasks/x')).rejects.toMatchObject({status: 503, retryable: true});
  });
});

describe('httpTransport 会话与错误归一化（I1）', () => {
  const authErr = () =>
    new Response(JSON.stringify({error: {code: 'AUTH_REQUIRED', message: '需要会话', retryable: false}}), {
      status: 401,
      headers: {'Content-Type': 'application/json'},
    });
  const fakeSession = () => {
    const tokens = ['tok_session_aaaaaaaa', 'tok_session_bbbbbbbb'];
    let i = 0;
    return {
      token: vi.fn(async () => tokens[i]),
      invalidate: vi.fn(() => {
        i += 1;
      }),
    };
  };

  it('Bearer 来自 SessionManager，而不是写死的 token', async () => {
    const fetchMock = vi.fn(async () => ok({x: 1}));
    vi.stubGlobal('fetch', fetchMock);
    const s = fakeSession();
    await createHttpTransport({session: s}).post('/api/v1/qilv/journey/plan', {});
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok_session_aaaaaaaa');
  });

  it('401 → 作废当前 token、重新领取并只重试一次', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(authErr()).mockResolvedValueOnce(ok({x: 2}));
    vi.stubGlobal('fetch', fetchMock);
    const s = fakeSession();
    const res = await createHttpTransport({session: s}).post<{x: number}>('/api/v1/qilv/journey/plan', {});
    expect(res).toEqual({x: 2});
    expect(s.invalidate).toHaveBeenCalledWith('tok_session_aaaaaaaa');
    const [, init2] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect((init2.headers as Record<string, string>).Authorization).toBe('Bearer tok_session_bbbbbbbb');
  });

  it('重试后仍 401 → 抛 AUTH_REQUIRED，不无限重试', async () => {
    const fetchMock = vi.fn(async () => authErr());
    vi.stubGlobal('fetch', fetchMock);
    await expect(createHttpTransport({session: fakeSession()}).get('/api/v1/tasks/t')).rejects.toMatchObject({code: 'AUTH_REQUIRED', status: 401});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('会话申请失败直接抛出（scope=session），不发业务请求', async () => {
    const fetchMock = vi.fn(async () => ok({}));
    vi.stubGlobal('fetch', fetchMock);
    const session = {
      token: vi.fn(async () => {
        throw new QilvApiError('ACCESS_CODE_REQUIRED', 403, '需要体验码', {scope: 'session', fromServer: true});
      }),
      invalidate: vi.fn(),
    };
    await expect(createHttpTransport({session}).post('/api/v1/qilv/narrate', {})).rejects.toMatchObject({code: 'ACCESS_CODE_REQUIRED', scope: 'session'});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Idempotency-Key 透传为请求头', async () => {
    const fetchMock = vi.fn(async () => ok({}));
    vi.stubGlobal('fetch', fetchMock);
    await createHttpTransport({token: 'tk_abcdefgh'}).post('/api/v1/qilv/journey/reply', {}, {idempotencyKey: 'reply-evt_1-1'});
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('reply-evt_1-1');
  });

  it('响应 meta 交给 onMeta（界面据此标注 mock / live / cache）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({data: {}, meta: {dataMode: 'mock', requestId: 'r'}}), {status: 200})));
    const onMeta = vi.fn();
    await createHttpTransport({token: 'tk_abcdefgh', onMeta}).get('/api/v1/tasks/t');
    expect(onMeta).toHaveBeenCalledWith(expect.objectContaining({dataMode: 'mock'}));
  });

  it('fetch 失败 → NETWORK_ERROR（status 0，非服务端响应）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(createHttpTransport({token: 'tk_abcdefgh'}).post('/x', {})).rejects.toMatchObject({code: 'NETWORK_ERROR', status: 0, fromServer: false});
  });

  it('代理错误页（非 JSON 的 502）→ HTTP_502，标记为非服务端业务响应', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Bad Gateway', {status: 502})));
    await expect(createHttpTransport({token: 'tk_abcdefgh'}).post('/x', {})).rejects.toMatchObject({code: 'HTTP_502', fromServer: false});
  });

  it('后端业务错误保留服务端 retryable 与 fromServer=true', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({error: {code: 'UPSTREAM_UNAVAILABLE', message: '模型不可用', retryable: true}}), {status: 503})),
    );
    await expect(createHttpTransport({token: 'tk_abcdefgh'}).post('/x', {})).rejects.toMatchObject({code: 'UPSTREAM_UNAVAILABLE', fromServer: true, retryable: true});
  });

  it('SSE 401 → 换新 token 重连一次', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(authErr())
      .mockResolvedValueOnce(new Response(streamOf(['id: t:1\nevent: task.done\ndata: {}\n\n']), {status: 200}));
    vi.stubGlobal('fetch', fetchMock);
    const s = fakeSession();
    const frames: unknown[] = [];
    await new Promise<void>((resolve) => {
      createHttpTransport({session: s}).openStream('/api/v1/tasks/t/events', undefined, {
        onFrame: (f) => frames.push(f),
        onClose: () => resolve(),
        onError: () => resolve(),
      });
    });
    expect(frames).toHaveLength(1);
    const [, init2] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect((init2.headers as Record<string, string>).Authorization).toBe('Bearer tok_session_bbbbbbbb');
  });
});

describe('httpTransport SSE', () => {
  it('用 fetch 流式读取而非 EventSource，并带 Accept: text/event-stream', async () => {
    const fetchMock = vi.fn(
      async () => new Response(streamOf(['id: e1\nevent: task.done\ndata: {"status":"succeeded"}\n\n']), {status: 200}),
    );
    vi.stubGlobal('fetch', fetchMock);
    // 若实现偷用 EventSource，这个桩会被调用
    const esSpy = vi.fn();
    vi.stubGlobal('EventSource', esSpy);

    const t = createHttpTransport({token: 'tk_abc'});
    const frames: unknown[] = [];
    await new Promise<void>((resolve) => {
      t.openStream('/api/v1/tasks/tsk_1/events', undefined, {
        onFrame: (f) => frames.push(f),
        onClose: () => resolve(),
        onError: () => resolve(),
      });
    });

    expect(esSpy, '不得使用原生 EventSource（无法附加 Bearer 与 Last-Event-ID）').not.toHaveBeenCalled();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer tk_abc');
    expect(h.Accept).toBe('text/event-stream');
    expect(frames).toHaveLength(1);
  });

  it('重连时带上 Last-Event-ID', async () => {
    const fetchMock = vi.fn(async () => new Response(streamOf([': keep-alive\n\n']), {status: 200}));
    vi.stubGlobal('fetch', fetchMock);

    const t = createHttpTransport({token: 'tk'});
    await new Promise<void>((resolve) => {
      t.openStream('/api/v1/tasks/tsk_1/events', 'evt-7', {
        onFrame: () => {},
        onClose: () => resolve(),
        onError: () => resolve(),
      });
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['Last-Event-ID']).toBe('evt-7');
  });

  it('跨 chunk 的半截帧能拼回来', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(streamOf(['id: e1\nevent: qilv.line\ndata: {"ind', 'ex":2}\n\n']), {status: 200})),
    );
    const t = createHttpTransport({token: 'tk'});
    const frames: {data: string}[] = [];
    await new Promise<void>((resolve) => {
      t.openStream('/api/v1/tasks/t/events', undefined, {
        onFrame: (f) => frames.push(f as {data: string}),
        onClose: () => resolve(),
        onError: () => resolve(),
      });
    });
    expect(frames).toHaveLength(1);
    expect(JSON.parse(frames[0].data)).toEqual({index: 2});
  });

  it('409 游标过期以错误码上报，交给客户端转查快照', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({error: {code: 'EVENT_CURSOR_EXPIRED'}}), {
            status: 409,
            headers: {'Content-Type': 'application/json'},
          }),
      ),
    );
    const t = createHttpTransport({token: 'tk'});
    const err = await new Promise<unknown>((resolve) => {
      t.openStream('/api/v1/tasks/t/events', 'evt-1', {
        onFrame: () => {},
        onClose: () => resolve(null),
        onError: resolve,
      });
    });
    expect(err).toBeInstanceOf(QilvApiError);
    expect((err as QilvApiError).code).toBe('EVENT_CURSOR_EXPIRED');
  });

  it('主动中止不上报错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }),
      ),
    );
    const t = createHttpTransport({token: 'tk'});
    const onError = vi.fn();
    const stop = t.openStream('/api/v1/tasks/t/events', undefined, {
      onFrame: () => {},
      onClose: () => {},
      onError,
    });
    stop();
    await new Promise((r) => setTimeout(r, 30));
    expect(onError).not.toHaveBeenCalled();
  });
});
