/**
 * SQLite（Node 内置 node:sqlite，无原生编译依赖）。单实例部署（V1.2 §7.5），多实例前需改造。
 * 迁移按 id 记录在 schema_migrations；功能模块可以提供自己的迁移（见 features/high-vote-game/migrations.ts），
 * 由 app.ts 统一注册，避免各模块互相修改同一个文件。
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

export interface Migration {
  /** 全局唯一且永不修改，例如 'core-001-init'、'high-vote-001-packs'。 */
  id: string;
  sql: string;
}

export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  return db;
}

export function runMigrations(db: Db, migrations: Migration[]): string[] {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const done = new Set((db.prepare('SELECT id FROM schema_migrations').all() as { id: string }[]).map((r) => r.id));
  const applied: string[] = [];
  const ids = new Set<string>();
  for (const m of migrations) {
    if (ids.has(m.id)) throw new Error(`重复的迁移 id：${m.id}`);
    ids.add(m.id);
    if (done.has(m.id)) continue;
    transaction(db, () => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(m.id, Date.now());
    });
    applied.push(m.id);
  }
  return applied;
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const coreMigrations: Migration[] = [
  {
    id: 'core-001-init',
    sql: `
      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        session_id TEXT NOT NULL UNIQUE,
        -- 服务端随机生成的归属凭据：任务 / 会话 / 幂等记录都归属它，而不是客户端自报的 deviceId。
        owner_key TEXT NOT NULL,
        device_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        app_version TEXT NOT NULL,
        demo INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        revoked_at INTEGER,
        -- 续期链：前一个会话的 token 摘要；本会话首次被使用时才吊销前一个会话（响应丢失可安全重试）。
        renewed_from TEXT,
        used_at INTEGER
      );
      CREATE INDEX sessions_renewed_from ON sessions(renewed_from);
      CREATE INDEX sessions_expires ON sessions(expires_at);
      CREATE INDEX sessions_owner ON sessions(owner_key);

      CREATE TABLE usage_counters (
        day TEXT NOT NULL,
        resource TEXT NOT NULL,
        scope_key TEXT NOT NULL,
        used INTEGER NOT NULL,
        calibrated_at INTEGER,
        PRIMARY KEY (day, resource, scope_key)
      );

      CREATE TABLE tasks (
        task_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        owner_key TEXT NOT NULL,
        device_id TEXT NOT NULL,
        status TEXT NOT NULL,
        data_mode TEXT NOT NULL,
        parent_task_id TEXT,
        conversation_id TEXT,
        input_json TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        last_seq INTEGER NOT NULL DEFAULT 0,
        -- 检索是否完整（search.progress completed>=total，或深入分析继承自完整的父任务）。
        evidence_complete INTEGER NOT NULL DEFAULT 0,
        first_seq INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        finished_at INTEGER
      );
      CREATE INDEX tasks_owner ON tasks(owner_key);
      CREATE INDEX tasks_finished ON tasks(finished_at);

      CREATE TABLE task_events (
        task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (task_id, seq)
      );

      CREATE TABLE conversations (
        conversation_id TEXT PRIMARY KEY,
        owner_key TEXT NOT NULL,
        data_mode TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE idempotency_keys (
        owner_key TEXT NOT NULL,
        scope TEXT NOT NULL,
        idem_key TEXT NOT NULL,
        status_code INTEGER NOT NULL,
        body_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (owner_key, scope, idem_key)
      );

      CREATE TABLE snapshots (
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        stored_at INTEGER NOT NULL,
        PRIMARY KEY (namespace, key)
      );
    `,
  },
  {
    // 体验码标签：会话用哪个体验码领取（不存体验码本身）。停用体验码后其会话立即失效；设备级额度按体验码计算。
    id: 'core-002-session-access-label',
    sql: 'ALTER TABLE sessions ADD COLUMN access_label TEXT;',
  },
];
