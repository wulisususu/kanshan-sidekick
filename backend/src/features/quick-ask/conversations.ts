/** 会话归属：conversationId 只能被创建它的应用会话归属（ownerKey）继续追问（规范 API-06）。 */
import type { Db } from '../../core/db.js';
import { validationError } from '../../core/errors.js';
import type { Clock } from '../../core/http.js';
import { newId } from '../../core/ids.js';
import type { AskTurn } from '../../core/engines.js';
import { truncate } from '../../core/text.js';

/** 追问时最多带上最近几轮、每轮截断多长（控制上游输入长度）。 */
export const HISTORY_TURNS = 4;
export const HISTORY_ANSWER_MAX = 1200;
/** 追问上下文保留时长：与任务快照保留期一致量级，过期即清理。 */
export const TURN_RETENTION_MS = 24 * 3600_000;

export class ConversationStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  /**
   * null → 新建；已有 ID → 校验归属与数据模式并刷新时间。
   * 不属于本归属、或数据模式不同（演示会话的上下文不能带进真实模型）的 ID 与不存在一样处理。
   */
  resolve(conversationId: string | null, ownerKey: string, dataMode: 'live' | 'mock'): string {
    const now = this.clock.now();
    if (conversationId === null) {
      const id = newId('conv');
      this.db.prepare('INSERT INTO conversations (conversation_id, owner_key, data_mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, ownerKey, dataMode, now, now);
      return id;
    }
    const row = this.db.prepare('SELECT owner_key, data_mode FROM conversations WHERE conversation_id = ?').get(conversationId) as { owner_key: string; data_mode: string } | undefined;
    if (!row || row.owner_key !== ownerKey || row.data_mode !== dataMode) throw validationError('conversationId', 'not_found', '找不到这个会话，请重新提问');
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE conversation_id = ?').run(now, conversationId);
    return conversationId;
  }

  /** 同一会话已完成的问答（按时间顺序，最多 HISTORY_TURNS 轮，回答已截断）。 */
  history(conversationId: string): AskTurn[] {
    const rows = this.db
      .prepare('SELECT question, answer FROM conversation_turns WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(conversationId, HISTORY_TURNS) as { question: string; answer: string }[];
    return rows.reverse().map((r) => ({ question: r.question, answer: truncate(r.answer, HISTORY_ANSWER_MAX) }));
  }

  /** 记录一轮已完成的问答（同一任务重复记录时覆盖）。 */
  recordTurn(t: { conversationId: string; taskId: string; question: string; answer: string; provider: string }): void {
    this.db
      .prepare(
        `INSERT INTO conversation_turns (conversation_id, task_id, question, answer, provider, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (conversation_id, task_id) DO UPDATE SET answer = excluded.answer, provider = excluded.provider`,
      )
      .run(t.conversationId, t.taskId, t.question, t.answer, t.provider, this.clock.now());
  }

  /** 清理过期的追问上下文与会话记录。 */
  purge(): number {
    const cutoff = this.clock.now() - TURN_RETENTION_MS;
    const turns = Number(this.db.prepare('DELETE FROM conversation_turns WHERE created_at <= ?').run(cutoff).changes);
    this.db.prepare('DELETE FROM conversations WHERE updated_at <= ? AND conversation_id NOT IN (SELECT conversation_id FROM conversation_turns)').run(cutoff);
    return turns;
  }
}
