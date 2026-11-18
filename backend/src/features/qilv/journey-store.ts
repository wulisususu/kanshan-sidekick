/**
 * 奇旅旅程状态（B3 建旅程，B4/B5 扩展事件表与回应）。
 * 旅程按会话 ownerKey 绑定：跨会话访问一律当作不存在（404），不泄露存在性。
 */
import type { Migration } from '../../core/db.js';
import type { QilvJourneyPlanData } from '../../core/types.js';

export const qilvMigrations: Migration[] = [
  {
    id: 'qilv-001-journeys',
    sql: `
      CREATE TABLE qilv_journeys (
        id TEXT PRIMARY KEY,
        owner_key TEXT NOT NULL,
        origin TEXT NOT NULL,
        destination TEXT NOT NULL,
        transport_raw TEXT NOT NULL,
        transport_category TEXT NOT NULL,
        plan_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX qilv_journeys_owner ON qilv_journeys(owner_key, created_at);
    `,
  },
  {
    id: 'qilv-002-journey-events',
    sql: `
      CREATE TABLE qilv_journey_events (
        id TEXT PRIMARY KEY,
        journey_id TEXT NOT NULL,
        leg_index INTEGER NOT NULL,
        theme TEXT NOT NULL,
        status TEXT NOT NULL,
        narrative_json TEXT,
        options_json TEXT,
        sources_json TEXT,
        answer_kind TEXT,
        answer_text TEXT,
        reply_text TEXT,
        created_at INTEGER NOT NULL,
        answered_at INTEGER
      );
      -- 同一路段同主题只能有一个未作废事件（B4 补充要求：防止意外重复创建；失败行删除后主题可复用）
      CREATE UNIQUE INDEX qilv_events_leg_theme ON qilv_journey_events(journey_id, leg_index, theme);
      CREATE INDEX qilv_events_journey ON qilv_journey_events(journey_id, leg_index);
    `,
  },
  {
    id: 'qilv-003-arrived-at',
    sql: `ALTER TABLE qilv_journeys ADD COLUMN arrived_at INTEGER;`,
  },
];

export interface JourneyRow {
  id: string;
  ownerKey: string;
  status: 'active' | 'arrived';
  plan: QilvJourneyPlanData;
  createdAt: number;
  updatedAt: number;
}

export class JourneyStore {
  constructor(
    private readonly db: { prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown; run(...a: unknown[]): unknown } },
    private readonly newId: (prefix: string) => string,
    private readonly now: () => number,
  ) {}

  create(ownerKey: string, plan: Omit<QilvJourneyPlanData, 'journeyId'>): string {
    const id = this.newId('jny');
    const t = this.now();
    this.db
      .prepare('INSERT INTO qilv_journeys (id, owner_key, origin, destination, transport_raw, transport_category, plan_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, ownerKey, plan.waypoints[0]?.name ?? '', plan.waypoints.at(-1)?.name ?? '', plan.transport.raw, plan.transport.category, JSON.stringify(plan), 'active', t, t);
    return id;
  }

  /** 归属校验一体：不属于该 ownerKey 的旅程与不存在同样返回 undefined。 */
  get(id: string, ownerKey: string): JourneyRow | undefined {
    const row = this.db.prepare('SELECT * FROM qilv_journeys WHERE id = ? AND owner_key = ?').get(id, ownerKey) as
      | { id: string; owner_key: string; status: string; plan_json: string; created_at: number; updated_at: number }
      | undefined;
    if (!row) return undefined;
    const partial = JSON.parse(row.plan_json) as Omit<QilvJourneyPlanData, 'journeyId'>;
    return { id: row.id, ownerKey: row.owner_key, status: row.status === 'arrived' ? 'arrived' : 'active', plan: { ...partial, journeyId: row.id }, createdAt: row.created_at, updatedAt: row.updated_at };
  }

  // ---------- 路上事件（B4） ----------

  /** 该路段已占用的主题（所有未删除事件，含 generating/pending/answered/skipped）。 */
  themesUsed(journeyId: string, legIndex: number): string[] {
    const rows = this.db.prepare('SELECT theme FROM qilv_journey_events WHERE journey_id = ? AND leg_index = ?').all(journeyId, legIndex) as { theme: string }[];
    return rows.map((r) => r.theme);
  }

  /** 占住主题（状态 generating）。同路段同主题已被占用时返回 null（并发唯一约束兜底）。 */
  insertGenerating(id: string, journeyId: string, legIndex: number, theme: string): string | null {
    try {
      this.db.prepare("INSERT INTO qilv_journey_events (id, journey_id, leg_index, theme, status, created_at) VALUES (?, ?, ?, ?, 'generating', ?)").run(id, journeyId, legIndex, theme, this.now());
      return id;
    } catch {
      return null; // UNIQUE 冲突：并发重复创建
    }
  }

  /** generating → pending；只有仍处于 generating 的事件能落地（到达后已收口的事件不会被翻回 pending）。 */
  markPending(id: string, narrative: unknown, options: unknown, sources: unknown): boolean {
    const r = this.db
      .prepare("UPDATE qilv_journey_events SET status = 'pending', narrative_json = ?, options_json = ?, sources_json = ? WHERE id = ? AND status = 'generating'")
      .run(JSON.stringify(narrative), JSON.stringify(options), JSON.stringify(sources), id);
    return Number((r as { changes?: number }).changes ?? 0) === 1;
  }

  /** 生成失败：删除仍在 generating 的行，主题释放可重试（已到达/已收口的行保留原状态）。 */
  removeEvent(id: string): void {
    this.db.prepare("DELETE FROM qilv_journey_events WHERE id = ? AND status = 'generating'").run(id);
  }

  /** 已发生事件引用过的来源 url（引擎用于避开重复来源）。 */
  eventSourceUrls(eventIds: string[]): Set<string> {
    const urls = new Set<string>();
    for (const id of eventIds) {
      const row = this.db.prepare('SELECT sources_json FROM qilv_journey_events WHERE id = ?').get(id) as { sources_json: string | null } | undefined;
      if (!row?.sources_json) continue;
      for (const c of JSON.parse(row.sources_json) as { url: string }[]) urls.add(c.url);
    }
    return urls;
  }

  // ---------- 回应与到达（B5） ----------

  getEvent(eventId: string): { id: string; journeyId: string; legIndex: number; status: string; options: { optionId: string; label: string }[]; narrative: { text: string }[] } | undefined {
    const row = this.db.prepare('SELECT * FROM qilv_journey_events WHERE id = ?').get(eventId) as
      | { id: string; journey_id: string; leg_index: number; status: string; options_json: string | null; narrative_json: string | null }
      | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      journeyId: row.journey_id,
      legIndex: row.leg_index,
      status: row.status,
      options: row.options_json ? (JSON.parse(row.options_json) as { optionId: string; label: string }[]) : [],
      narrative: row.narrative_json ? (JSON.parse(row.narrative_json) as { text: string }[]) : [],
    };
  }

  /** 原子回应：只有 pending 状态能被回答一次（并发重复回应第二个落空）。 */
  answerEvent(eventId: string, kind: 'choice' | 'text', answerText: string): boolean {
    const r = this.db
      .prepare("UPDATE qilv_journey_events SET status = 'answered', answer_kind = ?, answer_text = ?, answered_at = ? WHERE id = ? AND status = 'pending'")
      .run(kind, answerText, this.now(), eventId);
    return Number((r as { changes?: number }).changes ?? 0) === 1;
  }

  setReply(eventId: string, reply: string): void {
    this.db.prepare('UPDATE qilv_journey_events SET reply_text = ? WHERE id = ?').run(reply, eventId);
  }

  /** 快进到达：pending 与生成中的 generating 一并收口为 skipped，旅程标记 arrived（幂等）。 */
  arrive(journeyId: string): { answeredCount: number; skippedCount: number; arrivedAt: number } {
    const t = this.now();
    // 顺序：先锁旅程（之后不能再建事件），再收口事件；统计按库内累计数计算，
    // 重复 / 并发调用都返回同一份结果（V1.3.1），不再用本次 UPDATE 的行数。
    this.db.prepare("UPDATE qilv_journeys SET status = 'arrived', arrived_at = ?, updated_at = ? WHERE id = ? AND arrived_at IS NULL").run(t, t, journeyId);
    this.db.prepare("UPDATE qilv_journey_events SET status = 'skipped', answered_at = ? WHERE journey_id = ? AND status IN ('pending', 'generating')").run(t, journeyId);
    const counts = this.db
      .prepare("SELECT SUM(status = 'answered') AS answered, SUM(status = 'skipped') AS skipped FROM qilv_journey_events WHERE journey_id = ?")
      .get(journeyId) as { answered: number | null; skipped: number | null };
    const row = this.db.prepare('SELECT arrived_at FROM qilv_journeys WHERE id = ?').get(journeyId) as { arrived_at: number | null } | undefined;
    return { answeredCount: Number(counts.answered ?? 0), skippedCount: Number(counts.skipped ?? 0), arrivedAt: row?.arrived_at ?? t };
  }
}

/**
 * 启动恢复（服务重启）：上一个进程遗留的 generating 事件已不可能再生成（对应任务已经被
 * TaskRuntime.recoverInterrupted 标记失败），删除这些行让主题重新可用。
 */
export function releaseStaleGeneratingEvents(db: { prepare(sql: string): { run(...a: unknown[]): unknown } }): number {
  const r = db.prepare("DELETE FROM qilv_journey_events WHERE status = 'generating'").run();
  return Number((r as { changes?: number }).changes ?? 0);
}
