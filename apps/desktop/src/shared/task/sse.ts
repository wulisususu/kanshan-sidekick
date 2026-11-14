/**
 * 增量 SSE 解析器（text/event-stream）。
 * 规范 API-11：每帧 id/event/data；心跳为注释行 `: keep-alive`，不是业务事件。
 */
export interface SseFrame {
  id: string | null;
  event: string;
  data: string;
}

export interface SseHandlers {
  onFrame(frame: SseFrame): void;
  /** 收到注释行（例如 keep-alive）。只用于刷新“最近收到数据”的时间。 */
  onComment?(text: string): void;
}

export class SseParser {
  private buffer = '';
  private id: string | null = null;
  private event = '';
  private dataLines: string[] = [];

  constructor(private readonly handlers: SseHandlers) {}

  push(chunk: string): void {
    this.buffer += chunk;
    let index: number;
    // 逐行处理；兼容 \r\n、\n、\r
    while ((index = this.findLineEnd()) >= 0) {
      const line = this.buffer.slice(0, index);
      const skip = this.buffer[index] === '\r' && this.buffer[index + 1] === '\n' ? 2 : 1;
      this.buffer = this.buffer.slice(index + skip);
      this.processLine(line);
    }
  }

  /** 流结束时调用；未以空行结束的残帧按规范丢弃。 */
  end(): void {
    this.buffer = '';
    this.reset();
  }

  private findLineEnd(): number {
    for (let i = 0; i < this.buffer.length; i++) {
      const c = this.buffer[i];
      if (c === '\n') return i;
      if (c === '\r') {
        // 末尾的 \r 可能是 \r\n 的一半，等待更多数据
        if (i === this.buffer.length - 1) return -1;
        return i;
      }
    }
    return -1;
  }

  private processLine(line: string): void {
    if (line === '') {
      this.dispatch();
      return;
    }
    if (line.startsWith(':')) {
      this.handlers.onComment?.(line.slice(1).trim());
      return;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'id':
        if (!value.includes('\0')) this.id = value;
        break;
      case 'event':
        this.event = value;
        break;
      case 'data':
        this.dataLines.push(value);
        break;
      default:
        break; // retry 与未知字段忽略
    }
  }

  private dispatch(): void {
    if (this.dataLines.length === 0) {
      this.event = '';
      return;
    }
    this.handlers.onFrame({ id: this.id, event: this.event || 'message', data: this.dataLines.join('\n') });
    this.event = '';
    this.dataLines = [];
  }

  private reset(): void {
    this.event = '';
    this.dataLines = [];
  }
}
