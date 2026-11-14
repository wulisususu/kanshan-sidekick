/**
 * 匿名应用会话（API-01）。token 只保存 SHA-256 摘要；deviceId 只用于体验与软额度，不是防刷身份。
 * 任务与会话归属按 deviceId 判断：客户端会话过期重领后仍能恢复自己的任务（按 taskId 恢复，规范 §8）。
 */
import type { FastifyRequest } from 'fastify';
import type { Db } from './db.js';
import { AppError } from './errors.js';
import { newId, newToken, sha256 } from './ids.js';
import type { Clock } from './http.js';
import type { DataMode, FeatureFlags, SessionRequest } from './types.js';

export interface AppSession {
  sessionId: string;
  deviceId: string;
  platform: string;
  appVersion: string;
  demo: boolean;
  expiresAt: number;
}

export class SessionStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly ttlMs: number,
  ) {}

  create(req: SessionRequest, demo: boolean): { token: string; session: AppSession } {
    const now = this.clock.now();
    const token = newToken();
    const session: AppSession = {
      sessionId: newId('ses'),
      deviceId: req.deviceId,
      platform: req.platform,
      appVersion: req.appVersion,
      demo,
      expiresAt: now + this.ttlMs,
    };
    this.db
      .prepare('INSERT INTO sessions (token_hash, session_id, device_id, platform, app_version, demo, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(sha256(token), session.sessionId, session.deviceId, session.platform, session.appVersion, demo ? 1 : 0, now, session.expiresAt);
    return { token, session };
  }

  verify(token: string): AppSession | null {
    const row = this.db
      .prepare('SELECT session_id, device_id, platform, app_version, demo, expires_at FROM sessions WHERE token_hash = ?')
      .get(sha256(token)) as
      | { session_id: string; device_id: string; platform: string; app_version: string; demo: number; expires_at: number }
      | undefined;
    if (!row || row.expires_at <= this.clock.now()) return null;
    return {
      sessionId: row.session_id,
      deviceId: row.device_id,
      platform: row.platform,
      appVersion: row.app_version,
      demo: row.demo === 1,
      expiresAt: row.expires_at,
    };
  }

  purgeExpired(): number {
    return Number(this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(this.clock.now()).changes);
  }
}

export function bearerToken(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{16,256})$/.exec(h.trim());
  return m?.[1] ?? null;
}

/** 当前请求的会话；路由在 auth 钩子之后调用。 */
export function sessionOf(req: FastifyRequest): AppSession {
  if (!req.appSession) throw new AppError('AUTH_REQUIRED');
  return req.appSession;
}

/** 本次请求实际使用的数据模式：mock 服务全部 mock；live 服务仅允许的演示会话使用 mock。 */
export function dataModeOf(req: FastifyRequest): Extract<DataMode, 'live' | 'mock'> {
  if (req.server.config.mode === 'mock') return 'mock';
  return req.appSession?.demo ? 'mock' : 'live';
}

export type FeatureKey = Exclude<keyof FeatureFlags, 'oauth'>;

export function requireFeature(req: FastifyRequest, key: FeatureKey): void {
  if (!req.server.features(dataModeOf(req))[key]) throw new AppError('FEATURE_DISABLED');
}
