/**
 * 日志脱敏：异常的 message / cause / 自定义字段可能含上游请求正文、用户问题或密钥，一律不进日志。
 * 只记录类型、错误码、上游分类，以及经过核验的调用栈帧。
 *
 * 调用栈的核验方式（不从原始文本里“挑看起来像栈帧的行”，因为多行 message 可以伪造这种行）：
 * 1. V8 的 stack 以 `${name}: ${message}` 开头，先按当前 name / message 精确切掉这段头部；
 *    对不上（message 被改过、自定义 stack 等）就整段放弃，不输出任何帧；
 * 2. 剩余每一行都必须严格符合 V8 栈帧格式，且位置是绝对路径 / file:// / node: 内部模块；任何一行不符合也整段放弃。
 */
import { AppError, UpstreamError } from './errors.js';

export interface SafeErrorLog {
  type: string;
  code?: string;
  upstream?: string;
  upstreamKind?: string;
  upstreamCode?: string | null;
  frames?: string[];
}

const MAX_FRAMES = 8;
// 例：at fn (/opt/app/dist/x.js:12:34) | at new Promise (<anonymous>) | at async Promise.all (index 0) | at /opt/app/x.js:1:2 | at node:internal/foo:1:2
const LOCATION = String.raw`(?:file:\/\/)?\/[A-Za-z0-9_@.\/+-]{1,300}:\d{1,7}:\d{1,7}|node:[A-Za-z0-9_\/.-]{1,120}:\d{1,7}:\d{1,7}`;
const SPECIAL = String.raw`<anonymous>|native|index \d{1,4}`;
const FRAME = new RegExp(String.raw`^at (?:(?:async |new )?[A-Za-z0-9_$.<>\[\] ]{1,120} \((?:${LOCATION}|${SPECIAL})\)|(?:async )?(?:${LOCATION}))$`);

function headerCandidates(err: Error): string[] {
  const names = new Set([err.name, err.constructor?.name, 'Error'].filter((n): n is string => typeof n === 'string'));
  const out: string[] = [];
  for (const name of names) {
    if (err.message === '') out.push(name);
    else if (name === '') out.push(err.message);
    else out.push(`${name}: ${err.message}`);
  }
  return out;
}

export function verifiedFrames(err: Error): string[] | undefined {
  const stack = typeof err.stack === 'string' ? err.stack : '';
  if (!stack) return undefined;
  const header = headerCandidates(err).find((h) => stack === h || stack.startsWith(`${h}\n`));
  if (header === undefined) return undefined;
  const lines = stack.slice(header.length).split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length || !lines.every((l) => FRAME.test(l))) return undefined;
  return lines.slice(0, MAX_FRAMES);
}

export function safeError(err: unknown): SafeErrorLog {
  if (!(err instanceof Error)) return { type: typeof err };
  const out: SafeErrorLog = { type: /^[A-Za-z0-9_$]{1,64}$/.test(err.name) ? err.name : 'Error' };
  if (err instanceof AppError) out.code = err.code;
  if (err instanceof UpstreamError) {
    out.upstream = err.upstream;
    out.upstreamKind = err.kind;
    const c = err.upstreamCode;
    out.upstreamCode = (typeof c === 'number' && Number.isInteger(c)) || (typeof c === 'string' && /^[A-Za-z0-9_-]{1,16}$/.test(c)) ? String(c) : null;
  }
  const frames = verifiedFrames(err);
  if (frames) out.frames = frames;
  return out;
}
