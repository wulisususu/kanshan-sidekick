/**
 * 绑定尝试与绑定记录（只在服务端，按 owner_key 隔离）。
 *
 * 一次绑定尝试的生命周期：
 *   created（发起，桌面端拿到一次性浏览器入口 k）
 *   → opened（浏览器打开入口：作废 k，下发关联 Cookie，记录 state 摘要）
 *   → exchanging（回调关联成功：原子地从 opened 改过来，同一 Cookie 只能成功一次；正在换 token / 读账号）
 *   → completed（保存结果时仍是 exchanging 才写入绑定）/ failed / cancelled
 * 发起新尝试、解除绑定会把同一归属下未结束的尝试（含 exchanging）标为 cancelled；
 * 晚到的授权结果发现尝试已不是 exchanging 就丢弃，不会把 token 写回、也不会覆盖后来确认的账号。
 *
 * 请求关联默认要求回调带回与本次尝试一致的 state（协议级校验）；知乎实测不回传 state，
 * 只有运维显式设置 ZHIHU_OAUTH_ALLOW_MISSING_STATE=true（接受风险）时才退回“Cookie + 用户确认账号”。
 *
 * 绑定记录：awaiting_confirm（回调成功，等用户在客户端确认账号）→ bound；token 到期或被知乎拒绝 → expired（删掉 token）。
 */
import type { Db } from '../../core/db.js';
import { transaction } from '../../core/db.js';
import { newId, newToken, sha256 } from '../../core/ids.js';
import type { TokenCipher } from './crypto.js';

export const ATTEMPT_TTL_MS = 10 * 60_000;
/** 回调成功后等用户确认账号的时长；超过后丢弃 token，需要重新绑定。 */
export const CONFIRM_TTL_MS = 30 * 60_000;

export type FailReason = 'denied' | 'mismatch' | 'expired' | 'exchange_failed' | 'profile_failed';

export interface StoredAccount {
  /** 知乎用户字符串标识，只用于服务端判断是否同一账号，不下发。 */
  hashId: string | null;
  name: string;
  headline: string | null;
  avatarUrl: string | null;
}

const OPEN_STATUSES = "('created', 'opened', 'exchanging')";

interface AttemptRow {
  attempt_id: string;
  owner_key: string;
  browser_key_hash: string;
  cookie_hash: string | null;
  state_hash: string | null;
  status: 'created' | 'opened' | 'exchanging' | 'completed' | 'failed' | 'cancelled';
  fail_reason: FailReason | null;
  created_at: number;
  expires_at: number;
  opened_at: number | null;
  finished_at: number | null;
}

interface BindingRow {
  owner_key: string;
  status: 'awaiting_confirm' | 'bound' | 'expired';
  attempt_id: string;
  token_enc: string | null;
  token_expires_at: number | null;
  account_json: string;
  created_at: number;
  confirmed_at: number | null;
  updated_at: number;
}

export interface AccountView {
  status: 'unbound' | 'pending' | 'awaiting_confirm' | 'bound' | 'expired';
  account: StoredAccount | null;
  boundAt: number | null;
  tokenExpiresAt: number | null;
  attempt: { attemptId: string; expiresAt: number } | null;
  lastFailure: { reason: FailReason; at: number } | null;
}

export class AccountStore {
  constructor(
    private readonly db: Db,
    private readonly cipher: TokenCipher,
    private readonly now: () => number,
  ) {}

  /** 发起绑定：作废同一归属未完成的旧尝试，返回 attemptId 与一次性浏览器入口 k（原值只返回这一次）。 */
  startAttempt(ownerKey: string): { attemptId: string; browserKey: string; expiresAt: number } {
    const now = this.now();
    return transaction(this.db, () => {
      this.db
        .prepare(`UPDATE zhihu_oauth_attempts SET status = 'cancelled', finished_at = ? WHERE owner_key = ? AND status IN ${OPEN_STATUSES}`)
        .run(now, ownerKey);
      const attemptId = newId('zat');
      const browserKey = newToken();
      const expiresAt = now + ATTEMPT_TTL_MS;
      this.db
        .prepare('INSERT INTO zhihu_oauth_attempts (attempt_id, owner_key, browser_key_hash, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(attemptId, ownerKey, sha256(browserKey), 'created', now, expiresAt);
      return { attemptId, browserKey, expiresAt };
    });
  }

  /**
   * 浏览器打开入口：k 必须对应 created 且未过期的尝试；成功后 k 作废（只能打开一次），
   * 返回要写进 Cookie 的关联值和要放进授权地址的 state（原值只在这里出现一次）。
   */
  openAttempt(browserKey: string): { cookie: string; state: string } | null {
    const now = this.now();
    const cookie = newToken();
    const state = newToken();
    const changed = this.db
      .prepare(
        "UPDATE zhihu_oauth_attempts SET status = 'opened', opened_at = ?, cookie_hash = ?, state_hash = ? WHERE browser_key_hash = ? AND status = 'created' AND expires_at > ?",
      )
      .run(now, sha256(cookie), sha256(state), sha256(browserKey), now).changes;
    return Number(changed) === 1 ? { cookie, state } : null;
  }

  /**
   * 回调关联：按 Cookie 找到 opened 且未过期的尝试，原子地改为 exchanging（重放、并发回调只有一个能成功）。
   * state：回调带了就必须与这次尝试一致；没带时只有 allowMissingState=true 才接受（默认拒绝）。
   */
  claimAttempt(
    cookie: string | null,
    state: string | null,
    allowMissingState = false,
  ): { attemptId: string; ownerKey: string } | { failed: FailReason; detail: 'no_cookie' | 'unknown' | 'expired' | 'state_missing' | 'state_mismatch'; attemptId: string | null } {
    const now = this.now();
    if (!cookie) return { failed: 'mismatch', detail: 'no_cookie', attemptId: null };
    return transaction(this.db, () => {
      const row = this.db.prepare('SELECT * FROM zhihu_oauth_attempts WHERE cookie_hash = ?').get(sha256(cookie)) as AttemptRow | undefined;
      if (!row || row.status !== 'opened') return { failed: 'mismatch' as const, detail: 'unknown' as const, attemptId: null };
      if (row.expires_at <= now) {
        this.fail(row.attempt_id, 'expired');
        return { failed: 'expired' as const, detail: 'expired' as const, attemptId: row.attempt_id };
      }
      if (state === null && !allowMissingState) {
        this.fail(row.attempt_id, 'mismatch');
        return { failed: 'mismatch' as const, detail: 'state_missing' as const, attemptId: row.attempt_id };
      }
      if (state !== null && sha256(state) !== row.state_hash) {
        this.fail(row.attempt_id, 'mismatch');
        return { failed: 'mismatch' as const, detail: 'state_mismatch' as const, attemptId: row.attempt_id };
      }
      this.db.prepare("UPDATE zhihu_oauth_attempts SET status = 'exchanging' WHERE attempt_id = ? AND status = 'opened'").run(row.attempt_id);
      return { attemptId: row.attempt_id, ownerKey: row.owner_key };
    });
  }

  /** 记录尝试失败（用户取消、换 token 失败等）。 */
  fail(attemptId: string, reason: FailReason): void {
    // 已被取消（解绑 / 新尝试）的不改成失败：用户看到的应是取消后的状态
    this.db
      .prepare("UPDATE zhihu_oauth_attempts SET status = 'failed', fail_reason = ?, finished_at = ? WHERE attempt_id = ? AND status IN ('opened', 'exchanging')")
      .run(reason, this.now(), attemptId);
  }

  /** 进程在换 token 中途退出时留下的 exchanging：启动时标为失败，避免一直显示“等待授权”。 */
  recoverInterrupted(): number {
    return Number(
      this.db.prepare("UPDATE zhihu_oauth_attempts SET status = 'failed', fail_reason = 'exchange_failed', finished_at = ? WHERE status = 'exchanging'").run(this.now()).changes,
    );
  }

  /** 按 Cookie 把还在进行的尝试标为失败（用户在知乎取消授权时，回调没有授权码）。 */
  failByCookie(cookie: string | null, reason: FailReason): void {
    if (!cookie) return;
    this.db
      .prepare("UPDATE zhihu_oauth_attempts SET status = 'failed', fail_reason = ?, finished_at = ? WHERE cookie_hash = ? AND status = 'opened'")
      .run(reason, this.now(), sha256(cookie));
  }

  /**
   * 回调成功：只有这次尝试仍是 exchanging（期间没有解绑、没有发起新尝试）才保存（替换）该归属的绑定，状态为待确认。
   * 返回 false 表示结果已作废，调用方丢弃 token。
   */
  saveAuthorized(ownerKey: string, attemptId: string, token: string, expiresInSec: number, account: StoredAccount): boolean {
    const now = this.now();
    return transaction(this.db, () => {
      const claimed = this.db
        .prepare("UPDATE zhihu_oauth_attempts SET status = 'completed', finished_at = ? WHERE attempt_id = ? AND owner_key = ? AND status = 'exchanging'")
        .run(now, attemptId, ownerKey).changes;
      if (Number(claimed) !== 1) return false;
      this.db
        .prepare(
          `INSERT INTO zhihu_bindings (owner_key, status, attempt_id, token_enc, token_expires_at, account_json, created_at, confirmed_at, updated_at)
           VALUES (?, 'awaiting_confirm', ?, ?, ?, ?, ?, NULL, ?)
           ON CONFLICT(owner_key) DO UPDATE SET status = 'awaiting_confirm', attempt_id = excluded.attempt_id, token_enc = excluded.token_enc,
             token_expires_at = excluded.token_expires_at, account_json = excluded.account_json, created_at = excluded.created_at, confirmed_at = NULL, updated_at = excluded.updated_at`,
        )
        .run(ownerKey, attemptId, this.cipher.encrypt(token, ownerKey), now + expiresInSec * 1000, JSON.stringify(account), now, now);
      return true;
    });
  }

  /** 用户确认 / 拒绝。只对本归属、待确认、attemptId 一致的绑定生效。 */
  confirm(ownerKey: string, attemptId: string, accept: boolean): boolean {
    const now = this.now();
    const row = this.binding(ownerKey);
    if (!row || row.status !== 'awaiting_confirm' || row.attempt_id !== attemptId || row.created_at + CONFIRM_TTL_MS <= now) return false;
    if (!accept) {
      this.unbind(ownerKey);
      return true;
    }
    this.db.prepare("UPDATE zhihu_bindings SET status = 'bound', confirmed_at = ?, updated_at = ? WHERE owner_key = ? AND status = 'awaiting_confirm'").run(now, now, ownerKey);
    return true;
  }

  /** 解除绑定：删除 token 与账号信息，作废进行中的尝试。 */
  unbind(ownerKey: string): void {
    const now = this.now();
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM zhihu_bindings WHERE owner_key = ?').run(ownerKey);
      this.db
        .prepare(`UPDATE zhihu_oauth_attempts SET status = 'cancelled', finished_at = ? WHERE owner_key = ? AND status IN ${OPEN_STATUSES}`)
        .run(now, ownerKey);
    });
  }

  /** token 到期或被知乎拒绝：删掉 token，保留账号名用于提示重新授权。 */
  markExpired(ownerKey: string): void {
    this.db
      .prepare("UPDATE zhihu_bindings SET status = 'expired', token_enc = NULL, updated_at = ? WHERE owner_key = ? AND status = 'bound'")
      .run(this.now(), ownerKey);
  }

  /**
   * 读取可用于调用用户数据接口的 token：必须是已确认、未过期、能解密的绑定。
   * 其他情况返回原因，调用方据此返回 409，绝不改用 Access Secret 本人身份。
   */
  usableToken(ownerKey: string): { token: string } | { reason: 'not_bound' | 'expired' } {
    const row = this.binding(ownerKey);
    if (!row || row.status === 'awaiting_confirm') return { reason: 'not_bound' };
    if (row.status === 'expired' || !row.token_enc) return { reason: 'expired' };
    if (row.token_expires_at !== null && row.token_expires_at <= this.now()) {
      this.markExpired(ownerKey);
      return { reason: 'expired' };
    }
    const token = this.cipher.decrypt(row.token_enc, ownerKey);
    if (!token) {
      this.markExpired(ownerKey);
      return { reason: 'expired' };
    }
    return { token };
  }

  view(ownerKey: string): AccountView {
    const now = this.now();
    let row = this.binding(ownerKey);
    if (row?.status === 'awaiting_confirm' && row.created_at + CONFIRM_TTL_MS <= now) {
      this.unbind(ownerKey);
      row = undefined;
    }
    if (row?.status === 'bound' && row.token_expires_at !== null && row.token_expires_at <= now) {
      this.markExpired(ownerKey);
      row = this.binding(ownerKey);
    }
    const latest = this.db
      .prepare('SELECT * FROM zhihu_oauth_attempts WHERE owner_key = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(ownerKey) as AttemptRow | undefined;
    const active = latest && (latest.status === 'exchanging' || ((latest.status === 'created' || latest.status === 'opened') && latest.expires_at > now)) ? latest : null;
    const failedAt = latest?.status === 'failed' ? latest.finished_at ?? latest.created_at : latest && active === null && (latest.status === 'created' || latest.status === 'opened') ? latest.expires_at : null;
    const failReason: FailReason | null = latest?.status === 'failed' ? latest.fail_reason ?? 'mismatch' : failedAt !== null ? 'expired' : null;
    const lastFailure = failReason && failedAt !== null && (!row || failedAt > row.updated_at) ? { reason: failReason, at: failedAt } : null;
    const account = row ? (JSON.parse(row.account_json) as StoredAccount) : null;

    if (active) {
      return { status: 'pending', account: null, boundAt: null, tokenExpiresAt: null, attempt: { attemptId: active.attempt_id, expiresAt: active.expires_at }, lastFailure: null };
    }
    if (!row) return { status: 'unbound', account: null, boundAt: null, tokenExpiresAt: null, attempt: null, lastFailure };
    if (row.status === 'awaiting_confirm') {
      return { status: 'awaiting_confirm', account, boundAt: null, tokenExpiresAt: row.token_expires_at, attempt: { attemptId: row.attempt_id, expiresAt: row.created_at + CONFIRM_TTL_MS }, lastFailure: null };
    }
    return { status: row.status, account, boundAt: row.confirmed_at, tokenExpiresAt: row.status === 'bound' ? row.token_expires_at : null, attempt: null, lastFailure };
  }

  /** 定期清理：结束超过 1 天的尝试记录。 */
  purge(): number {
    return Number(this.db.prepare("DELETE FROM zhihu_oauth_attempts WHERE expires_at + 86400000 <= ?").run(this.now()).changes);
  }

  private binding(ownerKey: string): BindingRow | undefined {
    return this.db.prepare('SELECT * FROM zhihu_bindings WHERE owner_key = ?').get(ownerKey) as BindingRow | undefined;
  }
}
