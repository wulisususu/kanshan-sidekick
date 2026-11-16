/**
 * 匿名应用会话（API-01）。token 只保存 SHA-256 摘要。
 *
 * 归属模型：
 * - deviceId 是客户端自报的，只用于体验与软额度，**不是身份凭证**；
 * - 每个会话带一个服务端随机生成、不下发的 ownerKey，任务、追问会话、幂等记录都归属 ownerKey。
 *
 * 续期（跨会话恢复任务）：POST /sessions 时在 Authorization 中携带上一个会话 token。
 * - 条件：同一 deviceId、未吊销、过期后仍在宽限期内 → 新会话继承 ownerKey，并记录 renewed_from；
 * - **旧 token 在新会话首次被使用时才吊销**：续期响应丢失时，客户端用旧 token 重试仍能拿到继承归属的新会话，
 *   之前从这个 token 续出、从未使用过的整棵继任子树随之作废（同一时刻只有一条有效继任链）；
 * - 续期可以连续发生（A → B → C，B 未使用就又续成 C）。某个会话**首次被使用**时，同一归属下除它自己和它的后代
 *   以外的会话全部吊销：整条祖先链（B、A）和其他未使用的分支都失效，更早的凭据不能再续期或访问任务；
 *   它自己的未使用后代保留，以便续期响应丢失后仍可安全重试；
 * - 携带的 token 不满足条件 → 401 AUTH_REQUIRED（reason=renewal_rejected），明确告诉客户端旧任务无法恢复，
 *   而不是悄悄发一个新归属的会话；客户端应丢弃旧 token、不带 Authorization 重新领取，并把旧任务视为结果未知。
 * - 不携带 Authorization：签发全新归属。知道别人的 deviceId 和 taskId 也无法访问其任务。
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
  /** 领取会话时用的体验码标签；未用体验码为 null。 */
  accessLabel: string | null;
  /** 设备级额度的计数主体：有体验码按体验码，否则按 deviceId（只是体验辅助）。 */
  quotaKey: string;
}

const quotaKeyOf = (accessLabel: string | null, deviceId: string) => (accessLabel ? `code:${accessLabel}` : deviceId);

interface SessionRow {
  token_hash: string;
  session_id: string;
  owner_key: string;
  device_id: string;
  platform: string;
  app_version: string;
  demo: number;
  expires_at: number;
  revoked_at: number | null;
  renewed_from: string | null;
  used_at: number | null;
  access_label: string | null;
}

export const renewalRejected = () =>
  new AppError('AUTH_REQUIRED', {
    message: '无法续期：上一个会话已失效，原有任务无法恢复，请不带旧凭据重新连接',
    details: [{ field: 'authorization', reason: 'renewal_rejected' }],
  });

/** 递归 CTE：从某个 token_hash（第一个绑定参数）续出的全部后代会话。 */
const DESCENDANTS = `descendants(h) AS (
  SELECT token_hash FROM sessions WHERE renewed_from = ?
  UNION
  SELECT s.token_hash FROM sessions s JOIN descendants d ON s.renewed_from = d.h
)`;

export class SessionStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly ttlMs: number,
    /** 过期 token 仍可用于续期（继承 ownerKey）的时长。 */
    private readonly renewGraceMs: number,
  ) {}

  /**
   * 创建会话。previousToken 为 null 时签发新归属；否则按续期规则继承归属，不满足条件抛 renewal_rejected。
   */
  create(req: SessionRequest, demo: boolean, previousToken: string | null = null, accessLabel: string | null = null): { token: string; session: AppSession; renewed: boolean } {
    const now = this.clock.now();
    return transaction(this.db, () => {
      let ownerKey: string | null = null;
      let renewedFrom: string | null = null;
      if (previousToken !== null) {
        const prev = this.row(sha256(previousToken));
        if (!prev || prev.revoked_at !== null || prev.device_id !== req.deviceId || prev.expires_at + this.renewGraceMs <= now) throw renewalRejected();
        ownerKey = prev.owner_key;
        renewedFrom = prev.token_hash;
        // 重试续期：作废之前从它续出的整棵继任子树（含 B 未使用又续出的 C 等），保证只有一条有效继任链。
        // prev 未被吊销，说明它的后代都还没被使用过（否则 prev 已在后代首次使用时被吊销）。
        this.db
          .prepare(`WITH RECURSIVE ${DESCENDANTS} UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL AND token_hash IN (SELECT h FROM descendants)`)
          .run(renewedFrom, now);
      }
      const token = newToken();
      const session: AppSession = {
        sessionId: newId('ses'),
        ownerKey: ownerKey ?? newId('own'),
        deviceId: req.deviceId,
        platform: req.platform,
        appVersion: req.appVersion,
        demo,
        expiresAt: now + this.ttlMs,
        accessLabel,
        quotaKey: quotaKeyOf(accessLabel, req.deviceId),
      };
      this.db
        .prepare(
          `INSERT INTO sessions (token_hash, session_id, owner_key, device_id, platform, app_version, demo, created_at, expires_at, renewed_from, access_label)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(sha256(token), session.sessionId, session.ownerKey, session.deviceId, session.platform, session.appVersion, demo ? 1 : 0, now, session.expiresAt, renewedFrom, accessLabel);
      return { token, session, renewed: renewedFrom !== null };
    });
  }

  /**
   * 校验 token。会话首次被使用时完成轮换：吊销同一归属下除自己和自己后代以外的所有会话
   * （整条祖先链 + 其他未使用分支）。自己的未使用后代保留，供续期响应丢失后重试。
   */
  verify(token: string): AppSession | null {
    const now = this.clock.now();
    const hash = sha256(token);
    const row = this.row(hash);
    if (!row || row.revoked_at !== null || row.expires_at <= now) return null;
    if (row.used_at === null) {
      transaction(this.db, () => {
        this.db.prepare('UPDATE sessions SET used_at = ? WHERE token_hash = ? AND used_at IS NULL').run(now, hash);
        if (row.renewed_from) {
          this.db
            .prepare(
              `WITH RECURSIVE ${DESCENDANTS}
               UPDATE sessions SET revoked_at = ?
               WHERE owner_key = ? AND token_hash <> ? AND revoked_at IS NULL AND token_hash NOT IN (SELECT h FROM descendants)`,
            )
            .run(hash, now, row.owner_key, hash);
        }
      });
    }
    return {
      sessionId: row.session_id,
      ownerKey: row.owner_key,
      deviceId: row.device_id,
      platform: row.platform,
      appVersion: row.app_version,
      demo: row.demo === 1,
      expiresAt: row.expires_at,
      accessLabel: row.access_label,
      quotaKey: quotaKeyOf(row.access_label, row.device_id),
    };
  }

  /** 删除超过续期宽限期的会话记录（之后不能再用来续期）。 */
  purgeExpired(): number {
    return Number(this.db.prepare('DELETE FROM sessions WHERE expires_at + ? <= ?').run(this.renewGraceMs, this.clock.now()).changes);
  }

  private row(hash: string): SessionRow | undefined {
    return this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(hash) as SessionRow | undefined;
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

/** 体验码 → 标签；没有匹配返回 null。比较的是摘要，配置里不保存体验码原文。 */
export function accessLabelFor(code: string | undefined, codes: readonly { label: string; hash: string }[]): string | null {
  if (!code) return null;
  const h = sha256(code);
  return codes.find((c) => c.hash === h)?.label ?? null;
}

export const accessRequired = () =>
  new AppError('ACCESS_CODE_REQUIRED', { message: '需要有效的体验码（缺失、错误或已停用）' });
