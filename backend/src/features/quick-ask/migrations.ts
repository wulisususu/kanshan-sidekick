import type { Migration } from '../../core/db.js';

/** 随手问追问上下文（队友 C 维护；新增字段请追加新的迁移）。只保存在服务端，按会话归属隔离，不跨用户共享。 */
export const quickAskMigrations: Migration[] = [
  {
    id: 'quick-ask-001-turns',
    sql: `
      CREATE TABLE conversation_turns (
        conversation_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        provider TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (conversation_id, task_id)
      );
      CREATE INDEX conversation_turns_created ON conversation_turns(created_at);
    `,
  },
];
