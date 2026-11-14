/** 看山记得（画板 13；V1.2 §9 KanshanMemory）。只存本机，经 safeStorage 加密，不上传。 */
export type MemoryStatus = 'active' | 'muted';

export interface KanshanMemory {
  memoryId: string;
  topic: string;
  choice: string;
  concerns: string;
  nextStep: string;
  /** ISO 日期（YYYY-MM-DD）；null = 不提醒。 */
  revisitAt: string | null;
  status: MemoryStatus;
  sourceTaskId: string | null;
  createdAt: string;
  updatedAt: string;
  /** 同一条记忆一天最多提示一次。 */
  lastRemindedOn: string | null;
}

export type MemoryDraft = Pick<KanshanMemory, 'topic' | 'choice' | 'concerns' | 'nextStep' | 'revisitAt' | 'sourceTaskId'>;

export type MemoryFailure = 'storage-unavailable' | 'not-found' | 'io-error' | 'invalid';
export type MemoryResult<T> = { ok: true; data: T } | { ok: false; reason: MemoryFailure };

export type MemoryGroup = 'due' | 'upcoming' | 'muted';

export function groupOf(m: KanshanMemory, today: string): MemoryGroup {
  if (m.status === 'muted' || m.revisitAt === null) return 'muted';
  return m.revisitAt <= today ? 'due' : 'upcoming';
}

export const localDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return localDay(dt);
}

/** 到期且今天还没提醒过的记忆。 */
export function dueReminders(list: KanshanMemory[], today: string): KanshanMemory[] {
  return list.filter((m) => groupOf(m, today) === 'due' && m.lastRemindedOn !== today);
}
