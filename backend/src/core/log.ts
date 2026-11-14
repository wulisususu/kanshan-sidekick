/**
 * 日志脱敏：异常的 message / cause / 自定义字段可能含上游请求正文、用户问题或密钥，
 * 一律不进日志。只记录类型、错误码、上游分类，以及去掉首行（首行就是 message）的调用栈帧。
 */
import { AppError, UpstreamError } from './errors.js';

export interface SafeErrorLog {
  type: string;
  code?: string;
  upstream?: string;
  upstreamKind?: string;
  upstreamCode?: string | number | null;
  frames?: string[];
}

export function safeError(err: unknown): SafeErrorLog {
  if (!(err instanceof Error)) return { type: typeof err };
  const out: SafeErrorLog = { type: err.name || 'Error' };
  if (err instanceof AppError) out.code = err.code;
  if (err instanceof UpstreamError) {
    out.upstream = err.upstream;
    out.upstreamKind = err.kind;
    out.upstreamCode = typeof err.upstreamCode === 'number' || typeof err.upstreamCode === 'string' ? String(err.upstreamCode).slice(0, 16) : null;
  }
  const frames = (err.stack ?? '')
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '))
    .slice(0, 8);
  if (frames.length) out.frames = frames;
  return out;
}
