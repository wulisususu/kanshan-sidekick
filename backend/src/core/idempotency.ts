/**
 * Idempotency-Key（规范 2.1）：创建任务的 POST 在同一归属（ownerKey）+ 同一路由 + 同一 key 下只执行一次，
 * 重复请求直接返回第一次的响应，避免重复扣额度。只缓存成功响应；记录保留 24 小时。
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from './db.js';
import type { Clock } from './http.js';
import { sessionOf } from './session.js';

const TTL_MS = 24 * 3600_000;

export class IdempotencyStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  get(ownerKey: string, scope: string, key: string): { status: number; body: unknown } | null {
    const row = this.db
      .prepare(`SELECT status_code, body_json, created_at FROM idempotency_keys
                WHERE owner_key = ? AND scope = ? AND idem_key = ? AND json_extract(body_json, '$.meta.dataMode') IS NOT 'mock'`)
      .get(ownerKey, scope, key) as { status_code: number; body_json: string; created_at: number } | undefined;
    if (!row || this.clock.now() - row.created_at > TTL_MS) return null;
    return { status: row.status_code, body: JSON.parse(row.body_json) as unknown };
  }

  put(ownerKey: string, scope: string, key: string, status: number, body: unknown): void {
    this.db
      .prepare(
        `INSERT INTO idempotency_keys (owner_key, scope, idem_key, status_code, body_json, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (owner_key, scope, idem_key)
         DO UPDATE SET status_code = excluded.status_code, body_json = excluded.body_json, created_at = excluded.created_at
         WHERE json_extract(idempotency_keys.body_json, '$.meta.dataMode') = 'mock'`,
      )
      .run(ownerKey, scope, key, status, JSON.stringify(body), this.clock.now());
  }

  purge(): number {
    return Number(this.db.prepare('DELETE FROM idempotency_keys WHERE created_at <= ?').run(this.clock.now() - TTL_MS).changes);
  }
}

function keyOf(req: FastifyRequest): string | null {
  const raw = req.headers['idempotency-key'];
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && /^[A-Za-z0-9._:-]{8,128}$/.test(v) ? v : null;
}

/**
 * 包装创建任务的处理函数：命中 key 时直接回放；否则执行 handler 并记录其 { status, body }。
 * handler 必须返回要发送的状态码与响应体，而不是自己调用 reply.send。
 */
export async function withIdempotency(
  req: FastifyRequest,
  reply: FastifyReply,
  scope: string,
  handler: () => Promise<{ status: number; body: unknown }> | { status: number; body: unknown },
) {
  const key = keyOf(req);
  const ownerKey = sessionOf(req).ownerKey;
  const store = req.server.idempotency;
  if (key) {
    const hit = store.get(ownerKey, scope, key);
    if (hit) return reply.code(hit.status).header('Idempotent-Replayed', 'true').send(hit.body);
  }
  const { status, body } = await handler();
  if (key && status < 300) store.put(ownerKey, scope, key, status, body);
  return reply.code(status).send(body);
}
