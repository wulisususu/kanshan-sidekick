import type {SseFrame} from './types';

/**
 * 手工解析 text/event-stream。
 *
 * 必须自己解析，不能用原生 EventSource：契约要求 SSE 带
 * Authorization: Bearer 与断线续传的 Last-Event-ID 请求头，
 * 而 EventSource 无法附加任意 header。
 *
 * 帧之间以空行分隔；以 ':' 开头的是注释帧（心跳 `: keep-alive`），丢弃。
 */
export function parseSseChunk(buffer: string): {frames: SseFrame[]; rest: string} {
  const frames: SseFrame[] = [];
  // 兼容 \r\n：先归一化，避免跨平台时切不开帧
  const normalized = buffer.replace(/\r\n/g, '\n');
  const parts = normalized.split('\n\n');
  // 最后一段可能是半帧，留到下一次 chunk 再拼
  const rest = parts.pop() ?? '';

  for (const part of parts) {
    const frame = parseFrame(part);
    if (frame) frames.push(frame);
  }
  return {frames, rest};
}

function parseFrame(raw: string): SseFrame | null {
  let id: string | undefined;
  let event: string | undefined;
  const dataLines: string[] = [];

  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    // 注释帧（心跳）不是业务事件
    if (line.startsWith(':')) continue;

    const idx = line.indexOf(':');
    const field = idx === -1 ? line : line.slice(0, idx);
    // 规范允许冒号后有一个空格
    let value = idx === -1 ? '' : line.slice(idx + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'id') id = value;
    else if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }

  if (!dataLines.length) return null;
  return {id, event, data: dataLines.join('\n')};
}
