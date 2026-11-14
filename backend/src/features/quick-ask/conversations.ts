/** 会话归属：conversationId 只能被创建它的应用会话归属（ownerKey）继续追问（规范 API-06）。 */
import type { Db } from '../../core/db.js';
import { validationError } from '../../core/errors.js';
import type { Clock } from '../../core/http.js';
import { newId } from '../../core/ids.js';

export class ConversationStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  /** null → 新建；已有 ID → 校验归属并刷新时间。不属于本归属的 ID 与不存在一样处理。 */
  resolve(conversationId: string | null, ownerKey: string): string {
    const now = this.clock.now();
    if (conversationId === null) {
      const id = newId('conv');
      this.db.prepare('INSERT INTO conversations (conversation_id, owner_key, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, ownerKey, now, now);
      return id;
    }
    const row = this.db.prepare('SELECT owner_key FROM conversations WHERE conversation_id = ?').get(conversationId) as { owner_key: string } | undefined;
    if (!row || row.owner_key !== ownerKey) throw validationError('conversationId', 'not_found', '找不到这个会话，请重新提问');
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE conversation_id = ?').run(now, conversationId);
    return conversationId;
  }
}
