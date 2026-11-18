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
