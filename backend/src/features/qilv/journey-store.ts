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
    private readonly db: { prepare(sql: string): { get(...a: unknown[]): unknown; run(...a: unknown[]): unknown } },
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
}
