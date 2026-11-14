/**
 * 统一响应包装（规范 2.2）：成功 { data, meta }，错误 { error, meta }。
 * meta.requestId 取自 X-Request-Id（服务端未收到时自行生成），meta.servedAt 为 ISO 8601。
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DataMode } from './types.js';
import type { AppError } from './errors.js';

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function successMeta(req: FastifyRequest, dataMode: DataMode, clock: Clock) {
  return { requestId: String(req.id), dataMode, servedAt: iso(clock.now()) };
}

export function sendOk<T>(req: FastifyRequest, reply: FastifyReply, data: T, dataMode: DataMode, status = 200) {
  return reply.code(status).send({ data, meta: successMeta(req, dataMode, req.server.clock) });
}

export function errorPayload(req: FastifyRequest, err: AppError, clock: Clock) {
  return { error: err.toBody(), meta: { requestId: String(req.id), servedAt: iso(clock.now()) } };
}

/** X-Request-Id：只接受安全字符，避免日志注入。 */
export function requestIdFrom(header: string | string[] | undefined, gen: () => string): string {
  const v = Array.isArray(header) ? header[0] : header;
  if (v && /^[A-Za-z0-9._:-]{1,128}$/.test(v)) return v;
  return gen();
}
