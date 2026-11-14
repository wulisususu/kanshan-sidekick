import { describe, expect, it } from 'vitest';
import { SseParser, type SseFrame } from '../task/sse';

describe('SSE 解析', () => {
  it('解析多帧、跨 chunk、CRLF 与注释心跳', () => {
    const frames: SseFrame[] = [];
    let comments = 0;
    const p = new SseParser({ onFrame: (f) => frames.push(f), onComment: () => comments++ });
    p.push('id: t:1\r\nevent: decision.evidence\r\nda');
    p.push('ta: {"a":1}\r\n\r\n: keep-alive\n\n');
    p.push('id: t:2\nevent: task.done\ndata: line1\ndata: line2\n\n');
    expect(frames).toEqual([
      { id: 't:1', event: 'decision.evidence', data: '{"a":1}' },
      { id: 't:2', event: 'task.done', data: 'line1\nline2' },
    ]);
    expect(comments).toBe(1);
  });

  it('未以空行结束的残帧不派发', () => {
    const frames: SseFrame[] = [];
    const p = new SseParser({ onFrame: (f) => frames.push(f) });
    p.push('event: x\ndata: half');
    p.end();
    expect(frames).toHaveLength(0);
  });
});
