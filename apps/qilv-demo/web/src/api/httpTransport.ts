import {QilvApiError, errorFromResponse, networkError} from './types';
import {parseSseChunk} from './sseParser';
import type {ApiMeta, QilvTransport, RequestOptions, StreamHandlers} from './transport';

/** 会话提供方：SessionManager 满足这个接口 */
export type SessionProvider = {
  token(): Promise<string>;
  invalidate(token: string): void;
};

type Options = {
  /** 部署时的 API 源（同源部署留空，走 /api/v1 相对路径；本地开发由 Vite 代理转发） */
  baseUrl?: string;
  /** 真实会话：每个请求向它要 token，401 时作废并重领一次 */
  session?: SessionProvider;
  /** 固定 token：仅测试使用 */
  token?: string;
  /** 每个成功响应的 meta（dataMode 等），界面据此标注数据来源 */
  onMeta?: (meta: ApiMeta) => void;
};

const isAuthError = (e: QilvApiError) => e.status === 401 && e.code === 'AUTH_REQUIRED';

/**
 * 真实 HTTP 传输层。
 *
 * SSE 用 fetch + ReadableStream 手工读取，**不使用原生 EventSource**：
 * 契约要求事件流携带 Authorization: Bearer 与断线续传的 Last-Event-ID，
 * 而 EventSource 无法附加任意请求头。
 */
export function createHttpTransport({baseUrl = '', session, token, onMeta}: Options): QilvTransport {
  if (!session && !token) throw new Error('createHttpTransport 需要 session 或 token');

  const currentToken = (): Promise<string> => (session ? session.token() : Promise.resolve(token!));

  /** 发请求；会话失效（401 AUTH_REQUIRED）时作废 token、重领一次再试 */
  const withAuth = async (send: (tk: string) => Promise<Response>): Promise<Response> => {
    for (let attempt = 0; ; attempt++) {
      const tk = await currentToken(); // 会话申请失败在这里抛出（scope=session）
      let res: Response;
      try {
        res = await send(tk);
      } catch (err) {
        if ((err as {name?: string})?.name === 'AbortError') throw err;
        throw networkError(err);
      }
      if (res.status === 401 && session && attempt === 0) {
        const e = await errorFromResponse(res.clone());
        if (isAuthError(e)) {
          session.invalidate(tk);
          continue;
        }
      }
      return res;
    }
  };

  const readData = async <T,>(res: Response): Promise<T> => {
    if (!res.ok) throw await errorFromResponse(res);
    if (res.status === 204) return undefined as T;
    const json = (await res.json()) as {data: T; meta?: ApiMeta};
    if (json.meta) onMeta?.(json.meta);
    return json.data;
  };

  const post = async <T,>(path: string, body: unknown, opts: RequestOptions = {}): Promise<T> => {
    const res = await withAuth((tk) =>
      fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tk}`,
          ...(opts.idempotencyKey ? {'Idempotency-Key': opts.idempotencyKey} : {}),
        },
        body: JSON.stringify(body),
      }),
    );
    return readData<T>(res);
  };

  const get = async <T,>(path: string): Promise<T> => {
    const res = await withAuth((tk) => fetch(`${baseUrl}${path}`, {headers: {Authorization: `Bearer ${tk}`}}));
    return readData<T>(res);
  };

  const openStream = (path: string, lastEventId: string | undefined, handlers: StreamHandlers) => {
    const ac = new AbortController();

    (async () => {
      try {
        const res = await withAuth((tk) =>
          fetch(`${baseUrl}${path}`, {
            headers: {
              Authorization: `Bearer ${tk}`,
              Accept: 'text/event-stream',
              ...(lastEventId ? {'Last-Event-ID': lastEventId} : {}),
            },
            signal: ac.signal,
          }),
        );

        if (!res.ok) {
          // 409 游标过期由客户端转查快照，不在这里重试
          handlers.onError(await errorFromResponse(res));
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
          for (const f of frames) {
            if (ac.signal.aborted) return;
            handlers.onFrame(f);
          }
        }
        if (!ac.signal.aborted) handlers.onClose();
      } catch (err) {
        // 主动中止不算异常
        if (ac.signal.aborted) return;
        handlers.onError(networkError(err));
      }
    })();

    return () => ac.abort();
  };

  return {post, get, openStream};
}
