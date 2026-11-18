import {QilvApiError} from './types';
import {parseSseChunk} from './sseParser';
import type {QilvTransport, StreamHandlers} from './transport';

type Options = {
  baseUrl?: string;
  /** Bearer token；SSE 也要带，所以不能用原生 EventSource */
  token: string;
};

const errorFrom = async (res: Response): Promise<QilvApiError> => {
  let code = `HTTP_${res.status}`;
  let message: string | undefined;
  try {
    const body = (await res.json()) as {error?: {code?: string; message?: string}};
    if (body?.error?.code) code = body.error.code;
    message = body?.error?.message;
  } catch {
    // 非 JSON 错误体：保留 HTTP 状态即可
  }
  return new QilvApiError(code, res.status, message);
};

/**
 * 真实 HTTP 传输层。
 *
 * SSE 用 fetch + ReadableStream 手工读取，**不使用原生 EventSource**：
 * 契约要求事件流携带 Authorization: Bearer 与断线续传的 Last-Event-ID，
 * 而 EventSource 无法附加任意请求头。
 */
export function createHttpTransport({baseUrl = '', token}: Options): QilvTransport {
  const headers = () => ({
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  });

  const post = async <T,>(path: string, body: unknown): Promise<T> => {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await errorFrom(res);
    if (res.status === 204) return undefined as T;
    const json = (await res.json()) as {data: T};
    return json.data;
  };

  const get = async <T,>(path: string): Promise<T> => {
    const res = await fetch(`${baseUrl}${path}`, {headers: headers()});
    if (!res.ok) throw await errorFrom(res);
    const json = (await res.json()) as {data: T};
    return json.data;
  };

  const openStream = (path: string, lastEventId: string | undefined, handlers: StreamHandlers) => {
    const ac = new AbortController();

    (async () => {
      try {
        const res = await fetch(`${baseUrl}${path}`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
            ...(lastEventId ? {'Last-Event-ID': lastEventId} : {}),
          },
          signal: ac.signal,
        });

        if (!res.ok) {
          // 409 游标过期由客户端转查快照，不在这里重试
          handlers.onError(await errorFrom(res));
          return;
        }
        if (!res.body) {
          handlers.onError(new QilvApiError('NO_STREAM_BODY', 0));
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        for (;;) {
          const {done, value} = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, {stream: true});
          const {frames, rest} = parseSseChunk(buffer);
          buffer = rest;
          for (const f of frames) handlers.onFrame(f);
        }
        handlers.onClose();
      } catch (err) {
        // 主动中止不算异常
        if (ac.signal.aborted) return;
        handlers.onError(err);
      }
    })();

    return () => ac.abort();
  };

  return {post, get, openStream};
}
