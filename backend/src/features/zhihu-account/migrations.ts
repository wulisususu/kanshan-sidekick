import type { Migration } from '../../core/db.js';

/**
 * 知乎账号绑定。按服务端归属 owner_key 隔离；token 只以密文保存（见 crypto.ts）。
 * 绑定尝试只保存一次性凭据的 SHA-256 摘要（浏览器入口 k、关联 Cookie、state），不保存原值。
 */
export const zhihuAccountMigrations: Migration[] = [
  {
    id: 'zhihu-account-001-init',
    sql: `
      CREATE TABLE zhihu_oauth_attempts (
        attempt_id TEXT PRIMARY KEY,
        owner_key TEXT NOT NULL,
        browser_key_hash TEXT NOT NULL UNIQUE,
        cookie_hash TEXT UNIQUE,
        state_hash TEXT,
        status TEXT NOT NULL,
        fail_reason TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        opened_at INTEGER,
        finished_at INTEGER
      );
      CREATE INDEX zhihu_oauth_attempts_owner ON zhihu_oauth_attempts(owner_key, created_at);
      CREATE TABLE zhihu_bindings (
        owner_key TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        token_enc TEXT,
        token_expires_at INTEGER,
        account_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        confirmed_at INTEGER,
        updated_at INTEGER NOT NULL
      );
    `,
  },
];
