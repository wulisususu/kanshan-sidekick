/**
 * API-11 SSE 输出：每帧 id / event / data，data 为 TaskEventEnvelope JSON；心跳为注释帧 `: keep-alive`。
 * - 先订阅再重放，避免重放与实时事件之间漏帧；按 seq 去重；
 * - 发出终态事件后结束响应；客户端断开只退订，绝不取消任务；
 * - 游标过期（事件日志已清理，或游标格式不对 / 超前）由路由在 hijack 之前返回 409。
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../errors.js';
import type { TaskRuntime } from './runtime.js';
import { TERMINAL_EVENTS, parseEventId, type StoredEvent, type TaskRecordMeta } from './types.js';

export interface StreamOptions {
  keepAliveMs: number;
  /** 仅 Mock 断线演示使用：本连接发送 N 个业务帧后主动断开。 */
  dropAfterFrames?: number;
}

/** 根据 Last-Event-ID 计算重放起点；不可续传时抛 409 EVENT_CURSOR_EXPIRED。 */
export function resolveCursor(meta: TaskRecordMeta, lastEventId: string | undefined): number {
  if (lastEventId === undefined || lastEventId === '') {
    // 首次连接需要完整事件序列；日志已清理则无法提供，改查快照。
    if (meta.firstSeq > 1) throw new AppError('EVENT_CURSOR_EXPIRED');
    return 0;
  }
  const seq = parseEventId(meta.taskId, lastEventId);
  if (seq === null || seq > meta.lastSeq || seq < meta.firstSeq - 1) throw new AppError('EVENT_CURSOR_EXPIRED');
  return seq;
}

export function frame(runtime: TaskRuntime, taskId: string, e: StoredEvent): string {
  const env = runtime.envelope(taskId, e);
  return `id: ${env.eventId}\nevent: ${env.type}\ndata: ${JSON.stringify(env)}\n\n`;
}

export function streamTask(req: FastifyRequest, reply: FastifyReply, runtime: TaskRuntime, meta: TaskRecordMeta, afterSeq: number, opts: StreamOptions): void {
  const taskId = meta.taskId;
  const res = reply.raw;
  reply.hijack();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Request-Id': String(req.id),
  });
  res.flushHeaders?.();

  let lastSent = afterSeq;
  let frames = 0;
  let closed = false;
  const pending: StoredEvent[] = [];
  let replaying = true;

  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(keepAlive);
    unsubscribe();
    if (!res.writableEnded) res.end();
  };

  const send = (e: StoredEvent): void => {
    if (closed || e.seq <= lastSent) return;
    res.write(frame(runtime, taskId, e));
    lastSent = e.seq;
    frames++;
    if (TERMINAL_EVENTS.has(e.type)) return close();
    // 模拟网络中断：在非终态处提前结束响应，客户端应带 Last-Event-ID 重连（任务本身继续运行）。
    if (opts.dropAfterFrames !== undefined && frames >= opts.dropAfterFrames) close();
  };

  const unsubscribe = runtime.subscribe(taskId, (e) => {
    if (replaying) pending.push(e);
    else send(e);
  });
  const keepAlive = setInterval(() => {
    if (!closed) res.write(': keep-alive\n\n');
  }, opts.keepAliveMs);
  req.raw.on('close', close);

  for (const e of runtime.eventsAfter(taskId, afterSeq)) send(e);
  replaying = false;
  for (const e of pending.splice(0)) send(e);

  // 任务早已结束且终态事件在游标之前：没有更多事件，直接结束。
  if (!closed && !runtime.isRunning(taskId) && meta.finishedAt !== null && lastSent >= meta.lastSeq) close();
}
