/**
 * 上游 HTTP 公共工具（队长维护）：知乎适配器与 DeepSeek 适配器共用。
 * - 超时与取消：调用方的 signal（任务取消）与本次请求的超时合并；
 * - 流式响应：按行解析 OpenAI 兼容的 SSE（`data: {...}`、`data: [DONE]`），跳过 `: keep-alive` 等注释行；
 * - 错误分类：HTTP 状态码 → UpstreamKind。异常消息只写分类，不写上游正文、请求参数或密钥。
 */
import { UpstreamError, type UpstreamKind, type UpstreamName } from './errors.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** 只允许 https；为了本机测试替身，回环地址（127.0.0.1 / localhost / ::1）允许 http。 */
export function assertUpstreamBase(raw: string, name: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} 不是合法的 URL`);
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error(`${name} 必须使用 https（仅本机回环地址允许 http）`);
  if (url.username || url.password) throw new Error(`${name} 不能包含账号信息`);
  return url.toString().replace(/\/+$/, '');
}

export function httpStatusKind(status: number): UpstreamKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status === 400 || status === 404 || status === 422) return 'bad_request';
  return 'unavailable';
}

/** 合并调用方取消与超时；返回的 cleanup 必须在请求结束后调用。 */
export function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; timedOut: () => boolean; cleanup: () => void } {
  const timeout = new AbortController();
  let fired = false;
  const t = setTimeout(() => {
    fired = true;
    timeout.abort();
  }, timeoutMs);
  const merged = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
  return { signal: merged, timedOut: () => fired, cleanup: () => clearTimeout(t) };
}

/**
 * 发请求并把网络层异常翻译成 UpstreamError（调用方取消时原样抛出 AbortError，交给任务运行时丢弃）。
 */
export async function upstreamFetch(
  upstream: UpstreamName,
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  opts: { signal?: AbortSignal; timeoutMs: number },
): Promise<{ res: Response; done: () => void; signal: AbortSignal; timedOut: () => boolean }> {
  const t = withTimeout(opts.signal, opts.timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: t.signal });
    return { res, done: t.cleanup, signal: t.signal, timedOut: t.timedOut };
  } catch (err) {
    t.cleanup();
    if (opts.signal?.aborted) throw err;
    if (t.timedOut()) throw new UpstreamError(upstream, 'timeout', null, `${upstream} 请求超时`);
    throw new UpstreamError(upstream, 'unavailable', null, `${upstream} 网络错误`);
  }
}

/**
 * 逐条产出 SSE `data:` 负载（不含前缀）。注释行（`: keep-alive`）、event/id 行、空行跳过；
 * 多行 data 按 SSE 规范用 \n 拼接。遇到 `[DONE]` 时产出 SSE_DONE 后结束，
 * 让调用方能区分“上游正常结束”和“连接提前断开”（后者只是迭代结束，不会产出 SSE_DONE）。
 */
export const SSE_DONE = '[DONE]';

export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buf = '';
  let data: string[] = [];
  const flush = function* () {
    if (data.length) {
      const payload = data.join('\n');
      data = [];
      yield payload;
    }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buf += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.search(/\r?\n/)) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(buf[idx] === '\r' ? idx + 2 : idx + 1);
        if (line === '') {
          for (const p of flush()) {
            if (p.trim() === SSE_DONE) {
              yield SSE_DONE;
              return;
            }
            yield p;
          }
          continue;
        }
        if (line.startsWith(':')) continue;
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (done) break;
    }
    if (buf.startsWith('data:')) data.push(buf.slice(5).replace(/^ /, ''));
    for (const p of flush()) {
      if (p.trim() === SSE_DONE) {
        yield SSE_DONE;
        return;
      }
      yield p;
    }
  } finally {
    reader.releaseLock();
    await body.cancel().catch(() => undefined);
  }
}
