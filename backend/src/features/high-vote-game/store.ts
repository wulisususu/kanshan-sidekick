/**
 * 题包存储：GET 只读这里，绝不触发在线知乎搜索（规范 API-05）。
 * 写入由每日调度调用 buildQuestionPack() 后 save()；客户端断网时使用本地已保存的题包。
 */
import type { Db } from '../../core/db.js';
import type { Clock } from '../../core/http.js';
import type { GamePack, GameQuestion } from '../../core/types.js';

export interface StoredPack {
  packId: string;
  generatedAt: string;
  capturedAt: string;
  questions: GameQuestion[];
}

export class PackStore {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  latest(): StoredPack | null {
    const row = this.db.prepare('SELECT pack_id, generated_at, captured_at, questions_json FROM game_packs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as
      | { pack_id: string; generated_at: string; captured_at: string; questions_json: string }
      | undefined;
    if (!row) return null;
    return { packId: row.pack_id, generatedAt: row.generated_at, capturedAt: row.captured_at, questions: JSON.parse(row.questions_json) as GameQuestion[] };
  }

  save(pack: StoredPack): void {
    this.db
      .prepare('INSERT INTO game_packs (pack_id, generated_at, captured_at, questions_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(pack.packId, pack.generatedAt, pack.capturedAt, JSON.stringify(pack.questions), this.clock.now());
  }

  /** 只保留最近 keep 个题包（按写入顺序），返回删除的数量。 */
  prune(keep: number): number {
    const k = Math.max(1, Math.floor(keep));
    return Number(
      this.db
        .prepare('DELETE FROM game_packs WHERE pack_id NOT IN (SELECT pack_id FROM game_packs ORDER BY created_at DESC, rowid DESC LIMIT ?)')
        .run(k).changes,
    );
  }
}

export const EMPTY_PACK: GamePack = { packId: null, generatedAt: null, capturedAt: null, questions: [] };

/** 按 limit 裁剪，只返回 qualityStatus=valid 的题。 */
export function toGamePack(pack: StoredPack | null, limit: number): GamePack {
  if (!pack) return { ...EMPTY_PACK, questions: [] };
  return { packId: pack.packId, generatedAt: pack.generatedAt, capturedAt: pack.capturedAt, questions: pack.questions.filter((q) => q.qualityStatus === 'valid').slice(0, limit) };
}
