/**
 * 匿名应用会话（API-01）。token 只保存 SHA-256 摘要。
 *
 * 归属模型：
 * - deviceId 是客户端自报的，只用于体验与软额度，**不是身份凭证**；
 * - 每个会话带一个服务端随机生成的 ownerKey，任务、追问会话、幂等记录都归属 ownerKey；
 * - 跨会话恢复（会话过期、应用重启）：客户端在 POST /sessions 时用 Authorization 携带上一个会话 token。
 *   该 token 在续期宽限期内、属于同一 deviceId、且未被吊销时，新会话继承 ownerKey，旧 token 立即吊销（轮换）。
 *   拿不出旧 token 的请求只会得到全新的 ownerKey，知道别人的 deviceId 和 taskId 也无法访问其任务。
 */
import type { FastifyRequest } from 'fastify';
import type { Db } from './db.js';
import { transaction } from './db.js';
import { AppError } from './errors.js';
import { newId, newToken, sha256 } from './ids.js';
import type { Clock } from './http.js';
import type { DataMode, FeatureFlags, SessionRequest } from './types.js';

export interface AppSession {
  sessionId: string;
  /** 服务端签发的归属凭据（不下发给客户端）。 */
  ownerKey: string;
  deviceId: string;
  platform: string;
  appVersion: string;
  demo: boolean;
  expiresAt: number;
}

interface SessionRow {
  session_id: string;
  owner_key: string;
  device_id: string;
  platform: string;
  app_version: string;
  demo: number;
  expires_at: number;
  revoked_at: number | null;
}

export class SessionStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly ttlMs: number,
    /** 过期 token 仍可用于续期（继承 ownerKey）的时长。 */
    private readonly renewGraceMs: number,
  ) {}

  /**
   * 创建会话。previousToken 可选：满足续期条件时继承其 ownerKey 并吊销它；否则签发新 ownerKey。
   * 返回 renewed 便于记录，不影响响应结构。
   */
  create(req: SessionRequest, demo: boolean, previousToken: string | null = null): { token: string; session: AppSession; renewed: boolean } {
    const now = this.clock.now();
    return transaction(this.db, () => {
      let ownerKey: string | null = null;
      if (previousToken) {
        const prev = this.row(previousToken);
        if (prev && prev.revoked_at === null && prev.device_id === req.deviceId && prev.expires_at + this.renewGraceMs > now) {
          ownerKey = prev.owner_key;
          this.db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(now, sha256(previousToken));
        }
      }
      const renewed = ownerKey !== null;
      const token = newToken();
      const session: AppSession = {
        sessionId: newId('ses'),
        ownerKey: ownerKey ?? newId('own'),
        deviceId: req.deviceId,
        platform: req.platform,
        appVersion: req.appVersion,
        demo,
        expiresAt: now + this.ttlMs,
      };
      this.db
        .prepare(
          'INSERT INTO sessions (token_hash, session_id, owner_key, device_id, platform, app_version, demo, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(sha256(token), session.sessionId, session.ownerKey, session.deviceId, session.platform, session.appVersion, demo ? 1 : 0, now, session.expiresAt);
      return { token, session, renewed };
    });
  }

  verify(token: string): AppSession | null {
    const row = this.row(token);
    if (!row || row.revoked_at !== null || row.expires_at <= this.clock.now()) return null;
    return {
      sessionId: row.session_id,
      ownerKey: row.owner_key,
      deviceId: row.device_id,
      platform: row.platform,
      appVersion: row.app_version,
      demo: row.demo === 1,
      expiresAt: row.expires_at,
    };
  }

  /** 删除超过续期宽限期的会话记录（之后不能再用来续期）。 */
  purgeExpired(): number {
    return Number(this.db.prepare('DELETE FROM sessions WHERE expires_at + ? <= ?').run(this.renewGraceMs, this.clock.now()).changes);
  }

  private row(token: string): SessionRow | undefined {
    return this.db
      .prepare('SELECT session_id, owner_key, device_id, platform, app_version, demo, expires_at, revoked_at FROM sessions WHERE token_hash = ?')
      .get(sha256(token)) as SessionRow | undefined;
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
