/**
 * DeepSeek 通用模型适配器（OpenAI 兼容 /chat/completions，队长维护）。V1.2 §6.1：
 * - 随手问降级：streamText 只产出回答正文，reasoning_content 一律丢弃（规范 0.7 不透传推理）；
 * - 决策台结构化分析：chatJson 使用 response_format=json_object，返回未校验 JSON 文本，由调用方校验；
 * - 密钥只在发请求时取出；异常消息只写分类，不含上游正文。
 */
import type { Secret } from '../config.js';
import { UpstreamError } from '../errors.js';
import { assertUpstreamBase, httpStatusKind, SSE_DONE, sseData, upstreamFetch, type FetchLike } from '../upstream.js';
import type { ModelMessage, ModelPort } from './port.js';

export interface DeepSeekOptions {
  baseUrl: string;
  apiKey: Secret;
  model: string;
  fetch?: FetchLike;
  /** 单次调用超时（默认 120 秒；精简分析实测 18–25 秒，深入 32–51 秒）。 */
  timeoutMs?: number;
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** DeepSeek 402 = 余额不足，与额度耗尽同样处理（停用，不重试）。 */
function kindOf(status: number) {
  return status === 402 ? 'rate_limit' : httpStatusKind(status);
}

export class DeepSeekModel implements ModelPort {
  private readonly base: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(private readonly opts: DeepSeekOptions) {
    this.base = assertUpstreamBase(opts.baseUrl, 'DEEPSEEK_API_BASE');
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  private request(body: Json, signal: AbortSignal | undefined, stream: boolean) {
    return upstreamFetch(
      'deepseek',
      this.fetchImpl,
      `${this.base}/chat/completions`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.opts.apiKey.reveal()}`,
          'Content-Type': 'application/json',
          Accept: stream ? 'text/event-stream' : 'application/json',
        },
        body: JSON.stringify({ model: this.opts.model, ...body, stream }),
      },
      { signal, timeoutMs: this.timeoutMs },
    );
  }

  async chatJson(opts: { messages: ModelMessage[]; maxTokens?: number }, signal?: AbortSignal): Promise<string> {
    const { res, done, timedOut } = await this.request(
      { messages: opts.messages, response_format: { type: 'json_object' }, ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}) },
      signal,
      false,
    );
    try {
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new UpstreamError('deepseek', kindOf(res.status), res.status, `通用模型 HTTP ${res.status}`);
      }
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        if (signal?.aborted) throw signal.reason;
        throw new UpstreamError('deepseek', timedOut() ? 'timeout' : 'invalid_response', null, '通用模型响应无法解析');
      }
      const choice = isObj(json) && Array.isArray(json.choices) ? json.choices[0] : undefined;
      const content = isObj(choice) && isObj(choice.message) ? choice.message.content : undefined;
      // length（max_tokens 截断）/ content_filter 的 JSON 是半截的，不能当完整输出交给调用方校验。
      const reason = isObj(choice) ? choice.finish_reason : undefined;
      if (typeof reason === 'string' && reason && reason !== 'stop') throw new UpstreamError('deepseek', 'invalid_response', null, '通用模型输出没有正常结束');
      if (typeof content !== 'string' || !content.trim()) throw new UpstreamError('deepseek', 'invalid_response', null, '通用模型没有返回内容');
      return content;
    } finally {
      done();
    }
  }

  async *streamText(opts: { messages: ModelMessage[]; maxTokens?: number }, signal?: AbortSignal): AsyncIterable<string> {
    const { res, done, timedOut } = await this.request({ messages: opts.messages, ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}) }, signal, true);
    try {
      if (!res.ok || !res.body) {
        await res.body?.cancel().catch(() => undefined);
        throw new UpstreamError('deepseek', kindOf(res.status), res.status, `通用模型 HTTP ${res.status}`);
      }
      // 正常结束 = 收到 finish_reason=stop 或 [DONE]，收到后立即停止读取（上游可能不马上关连接，
      // 继续等会被误判为超时）。连接在半句话处直接断开时迭代也会结束，这里必须报错，
      // 否则调用方会把半句话当成完整回答（并存进追问上下文）。
      let finished = false;
      try {
        for await (const payload of sseData(res.body)) {
          if (payload === SSE_DONE) {
            finished = true;
            break;
          }
          let json: unknown;
          try {
            json = JSON.parse(payload);
          } catch {
            throw new UpstreamError('deepseek', 'invalid_response', null, '通用模型流数据无法解析');
          }
          if (isObj(json) && isObj(json.error)) throw new UpstreamError('deepseek', 'unavailable', null, '通用模型流中途出错');
          const choice = isObj(json) && Array.isArray(json.choices) ? json.choices[0] : undefined;
          const delta = isObj(choice) && isObj(choice.delta) ? choice.delta : undefined;
          // 只要正文；reasoning_content 不产出、不记录。
          if (delta && typeof delta.content === 'string' && delta.content) yield delta.content;
          const reason = isObj(choice) ? choice.finish_reason : undefined;
          if (typeof reason === 'string' && reason) {
            // length（达到 max_tokens 被截断）、content_filter 等都不是完整回答。
            if (reason !== 'stop') throw new UpstreamError('deepseek', 'invalid_response', null, '通用模型没有正常结束');
            finished = true;
            break;
          }
        }
      } catch (err) {
        if (signal?.aborted || err instanceof UpstreamError) throw err;
        throw new UpstreamError('deepseek', timedOut() ? 'timeout' : 'unavailable', null, '通用模型流中断');
      }
      if (!finished && !signal?.aborted) throw new UpstreamError('deepseek', 'unavailable', null, '通用模型流提前结束');
    } finally {
      done();
    }
  }
}
