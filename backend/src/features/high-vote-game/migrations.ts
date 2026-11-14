import type { Migration } from '../../core/db.js';

/** 题包存储（队友 B 维护；新增字段请追加新的迁移，不要修改已发布的迁移）。 */
export const highVoteMigrations: Migration[] = [
  {
    id: 'high-vote-001-packs',
    sql: `
      CREATE TABLE game_packs (
        pack_id TEXT PRIMARY KEY,
        generated_at TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        questions_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX game_packs_created ON game_packs(created_at);
    `,
  },
];
