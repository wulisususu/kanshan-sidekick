/**
 * 通用模型（DeepSeek，OpenAI 兼容）接口（队长维护）。用于决策台结构化分析与随手问降级（V1.2 §6.1）。
 * - 密钥只在后端；不透传 reasoning_content；
 * - chatJson 返回未校验的 JSON 文本，由调用方按 Schema + evidenceId 校验（最多修复一次）。
 */
import { UpstreamError } from '../errors.js';

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ModelPort {
  /** response_format=json_object 的一次性调用，返回原始 JSON 字符串。 */
  chatJson(opts: { messages: ModelMessage[]; maxTokens?: number }, signal?: AbortSignal): Promise<string>;
  /** 流式文本（随手问降级）；只产出回答正文。只有上游正常结束时迭代才正常完成，提前断流 / 被截断必须抛错。 */
  streamText(opts: { messages: ModelMessage[]; maxTokens?: number }, signal?: AbortSignal): AsyncIterable<string>;
}

export class UnconfiguredModel implements ModelPort {
  async chatJson(): Promise<string> {
    throw new UpstreamError('deepseek', 'not_configured', null, '通用模型尚未接入');
  }
  // eslint-disable-next-line require-yield
  async *streamText(): AsyncIterable<string> {
    throw new UpstreamError('deepseek', 'not_configured', null, '通用模型尚未接入');
  }
}

/** 是否接入了真实通用模型。 */
export function modelConfigured(port: ModelPort): boolean {
  return !(port instanceof UnconfiguredModel);
}
