import {describe, expect, it} from 'vitest';
import {parseSseChunk} from './sseParser';

/**
 * 必须手工解析 text/event-stream：契约要求 SSE 带 Bearer 与
 * Last-Event-ID 请求头，原生 EventSource 附加不了任意 header。
 */
describe('parseSseChunk', () => {
  it('解析一帧完整事件', () => {
    const {frames, rest} = parseSseChunk('id: evt-1\nevent: qilv.line\ndata: {"index":0}\n\n');
    expect(frames).toHaveLength(1);
    expect(frames[0]).toEqual({id: 'evt-1', event: 'qilv.line', data: '{"index":0}'});
    expect(rest).toBe('');
  });

  it('丢弃注释心跳帧 : keep-alive', () => {
    const {frames} = parseSseChunk(': keep-alive\n\nid: e1\nevent: task.done\ndata: {"status":"succeeded"}\n\n');
    expect(frames).toHaveLength(1);
    expect(frames[0].event).toBe('task.done');
  });

  it('半截帧留在 rest 里，等下一个 chunk 拼起来', () => {
    const first = parseSseChunk('id: e1\nevent: qilv.line\ndata: {"inde');
    expect(first.frames).toHaveLength(0);
    const second = parseSseChunk(first.rest + 'x":0}\n\n');
    expect(second.frames).toHaveLength(1);
    expect(second.frames[0].data).toBe('{"index":0}');
  });

  it('一个 chunk 里的多帧都能解析出来', () => {
    const payload = ['id: a\nevent: qilv.line\ndata: 1', 'id: b\nevent: qilv.line\ndata: 2', ''].join('\n\n');
    const {frames} = parseSseChunk(payload);
    expect(frames.map((f) => f.id)).toEqual(['a', 'b']);
  });

  it('兼容 CRLF 换行', () => {
    const {frames} = parseSseChunk('id: e1\r\nevent: task.done\r\ndata: {"status":"ok"}\r\n\r\n');
    expect(frames).toHaveLength(1);
    expect(frames[0].data).toBe('{"status":"ok"}');
  });

  it('多行 data 按换行拼接', () => {
    const {frames} = parseSseChunk('event: x\ndata: line1\ndata: line2\n\n');
    expect(frames[0].data).toBe('line1\nline2');
  });

  it('冒号后无空格也能解析', () => {
    const {frames} = parseSseChunk('id:e1\nevent:task.done\ndata:{"status":"ok"}\n\n');
    expect(frames[0]).toEqual({id: 'e1', event: 'task.done', data: '{"status":"ok"}'});
  });

  it('没有 data 的帧被忽略（不产生空事件）', () => {
    const {frames} = parseSseChunk('id: e1\nevent: ping\n\n');
    expect(frames).toHaveLength(0);
  });

  it('data 里含冒号不会被截断（URL 场景）', () => {
    const {frames} = parseSseChunk('event: qilv.sources\ndata: {"url":"https://zhihu.com/a/1"}\n\n');
    expect(frames[0].data).toBe('{"url":"https://zhihu.com/a/1"}');
  });

  it('空输入不报错', () => {
    expect(() => parseSseChunk('')).not.toThrow();
    expect(parseSseChunk('').frames).toEqual([]);
  });
});
