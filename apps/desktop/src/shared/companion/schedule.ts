/**
 * 主动陪伴的节奏（纯函数，可单测）：勿扰时段、每天的随机时间窗、门控、连续婉拒退避。
 *
 * - 每天在非勿扰时段里随机规划 dailyLimit 个时间点，相邻至少 2.5 小时；到点后在「轻度空闲」时才真正搭话，
 *   没赶上（用户在忙）就一直等到下一个合适的时机，但两次搭话之间始终至少隔 2.5 小时；
 * - 主进程每 60 秒只比较一次内存里的 nextTriggerAt，没到点直接返回：零 I/O、零网络；
 * - 用户连续两次点「先不用」，当天收手。
 */
import { localDay } from '../memory';
import type { CompanionPrefs } from './types';

export const MIN_GAP_MS = 2.5 * 3600_000;
/** 「轻度空闲」上限：离开电脑超过 45 分钟视为没人看，不白推。 */
export const IDLE_MAX_SEC = 45 * 60;
export const DISMISS_STOP_STREAK = 2;
export const SEED_COOLDOWN_MS = 7 * 86400_000;
export const UPDATE_COOLDOWN_MS = 72 * 3600_000;

export interface CompanionState {
  /** 本地日期 YYYY-MM-DD。 */
  day: string;
  /** 规划依据（日期 + 次数 + 勿扰），偏好变化时据此重新规划剩下的时间窗。 */
  planKey: string;
  /** 今天还没用掉的时间点（毫秒，升序）。 */
  windows: number[];
  sentToday: number;
  lastSentAt: number | null;
  /** 连续「先不用」次数；点「聊聊这个」清零。 */
  dismissStreak: number;
  /** 已聊过的收藏（规范化 URL / 去重键 → 时间），7 天内不再拿来当种子。 */
  recommended: Record<string, number>;
}

export const emptyState = (day = ''): CompanionState => ({ day, planKey: '', windows: [], sentToday: 0, lastSentAt: null, dismissStreak: 0, recommended: {} });

/** 勿扰判断：start === end 表示不设勿扰；跨午夜（如 23→8）时 [23, 24) ∪ [0, 8) 都算勿扰。 */
export function inQuietHours(hour: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** 某一天里不在勿扰时段的区间（毫秒，按小时切分后合并）。 */
export function activeSpans(dayStart: number, start: number, end: number): [number, number][] {
  const spans: [number, number][] = [];
  for (let h = 0; h < 24; h++) {
    if (inQuietHours(h, start, end)) continue;
    // 用 Date 计算每个整点，夏令时切换日也不会错位
    const d = new Date(dayStart);
    const from = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime();
    const to = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h + 1).getTime();
    const last = spans[spans.length - 1];
    if (last && last[1] === from) last[1] = to;
    else spans.push([from, to]);
  }
  return spans;
}

/**
 * 在 [from, 当天结束) 的非勿扰时段里随机规划 count 个时间点，相邻至少 gapMs。
 * 做法：把可用时段首尾相接成一条“可用时间轴”，放不下 count 个就减少个数；
 * 在剩余松弛量里取 count 个均匀随机数排序，第 i 个加上 i 个间隔——保证间隔、均匀分布、全部落在可用时段。
 */
export function planWindows(opts: { now: number; count: number; quietStartHour: number; quietEndHour: number; rng: () => number; gapMs?: number; notBefore?: number | null }): number[] {
  const gap = opts.gapMs ?? MIN_GAP_MS;
  const d = new Date(opts.now);
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const from = Math.max(opts.now, opts.notBefore ?? 0);
  const spans = activeSpans(dayStart, opts.quietStartHour, opts.quietEndHour)
    .map(([a, b]) => [Math.max(a, from), b] as [number, number])
    .filter(([a, b]) => b > a);
  const total = spans.reduce((s, [a, b]) => s + (b - a), 0);
  if (opts.count <= 0 || total <= 0) return [];
  let count = opts.count;
  while (count > 1 && (count - 1) * gap > total - 1) count--;
  const slack = Math.max(0, total - 1 - (count - 1) * gap);
  const offsets = Array.from({ length: count }, () => Math.floor(opts.rng() * slack))
    .sort((a, b) => a - b)
    .map((r, i) => r + i * gap);
  return offsets.map((off) => {
    let left = off;
    for (const [a, b] of spans) {
      if (left < b - a) return a + left;
      left -= b - a;
    }
    return spans[spans.length - 1][1] - 1;
  });
}

const planKeyOf = (day: string, p: Pick<CompanionPrefs, 'dailyLimit' | 'quietStartHour' | 'quietEndHour'>) => `${day}|${p.dailyLimit}|${p.quietStartHour}|${p.quietEndHour}`;

/**
 * 跨天重置 / 偏好变化时重新规划。跨天：计数清零、退避清零；同一天改了偏好：保留已发次数，只重排剩下的时间窗。
 * 7 天前的「已聊过」记录顺手清掉。
 */
export function refreshPlan(state: CompanionState, now: number, prefs: CompanionPrefs, rng: () => number): CompanionState {
  const day = localDay(new Date(now));
  const key = planKeyOf(day, prefs);
  if (state.day === day && state.planKey === key) return state;
  const fresh = state.day !== day;
  const base: CompanionState = fresh ? { ...state, day, sentToday: 0, dismissStreak: 0 } : { ...state };
  const remaining = Math.max(0, prefs.dailyLimit - base.sentToday);
  const notBefore = base.lastSentAt !== null ? base.lastSentAt + MIN_GAP_MS : null;
  const recommended = Object.fromEntries(Object.entries(state.recommended).filter(([, at]) => now - at < SEED_COOLDOWN_MS));
  return {
    ...base,
    planKey: key,
    recommended,
    windows: planWindows({ now, count: remaining, quietStartHour: prefs.quietStartHour, quietEndHour: prefs.quietEndHour, rng, notBefore }),
  };
}

/** 下一次值得醒来看一眼的时间（内存里比较即可）；今天没有了返回 null。 */
export function nextTriggerAt(state: CompanionState): number | null {
  if (!state.windows.length) return null;
  const gapReady = state.lastSentAt !== null ? state.lastSentAt + MIN_GAP_MS : 0;
  return Math.max(state.windows[0], gapReady);
}

export interface GateInput {
  now: number;
  prefs: CompanionPrefs;
  reminderBubbles: boolean;
  /** 面板打开 / 菜单展开 / 颠球进行中 / 水彩小岛在前台。 */
  busyUi: boolean;
  /** 有进行中的 AI 任务。 */
  taskRunning: boolean;
  /** 服务离线或不可用。 */
  serviceDown: boolean;
  /** powerMonitor.getSystemIdleTime()（秒）。 */
  idleSec: number;
  state: CompanionState;
}

export type GateReason = 'disabled' | 'limit' | 'quiet' | 'stopped' | 'not-yet' | 'busy' | 'task' | 'offline' | 'active' | 'away';

/** 是否现在主动搭话；不满足时给出第一条不满足的原因（便于单测与诊断）。 */
export function gate(i: GateInput): { ok: true } | { ok: false; reason: GateReason } {
  const p = i.prefs;
  if (!p.enabled || !i.reminderBubbles || p.dailyLimit <= 0) return { ok: false, reason: 'disabled' };
  if (i.state.sentToday >= p.dailyLimit) return { ok: false, reason: 'limit' };
  if (i.state.dismissStreak >= DISMISS_STOP_STREAK) return { ok: false, reason: 'stopped' };
  if (inQuietHours(new Date(i.now).getHours(), p.quietStartHour, p.quietEndHour)) return { ok: false, reason: 'quiet' };
  const due = nextTriggerAt(i.state);
  if (due === null || i.now < due) return { ok: false, reason: 'not-yet' };
  if (i.busyUi) return { ok: false, reason: 'busy' };
  if (i.taskRunning) return { ok: false, reason: 'task' };
  if (i.serviceDown) return { ok: false, reason: 'offline' };
  if (i.idleSec < p.idleMinutes * 60) return { ok: false, reason: 'active' };
  if (i.idleSec > IDLE_MAX_SEC) return { ok: false, reason: 'away' };
  return { ok: true };
}

/** 发出一次搭话：用掉一个已到点的时间窗，记下种子（7 天内不再重复拿它当种子）。 */
export function recordSent(state: CompanionState, now: number, seedKey: string | null): CompanionState {
  const idx = state.windows.findIndex((w) => w <= now);
  const windows = idx >= 0 ? state.windows.filter((_, i) => i !== idx) : state.windows.slice(1);
  return {
    ...state,
    windows,
    sentToday: state.sentToday + 1,
    lastSentAt: now,
    recommended: seedKey ? { ...state.recommended, [seedKey]: now } : state.recommended,
  };
}

/** 手动「现在让看山来找我」：不占用每日次数和时间窗，只记种子冷却。 */
export function recordManual(state: CompanionState, now: number, seedKey: string | null): CompanionState {
  return seedKey ? { ...state, recommended: { ...state.recommended, [seedKey]: now } } : state;
}

export function recordFeedback(state: CompanionState, action: 'chat' | 'later' | 'open' | 'expired'): CompanionState {
  if (action === 'later') return { ...state, dismissStreak: state.dismissStreak + 1 };
  if (action === 'chat' || action === 'open') return { ...state, dismissStreak: 0 };
  return state;
}

/** 读回的持久化状态做一次形状校验，坏数据当作空状态。 */
export function sanitizeState(v: unknown): CompanionState {
  const s = v as Partial<CompanionState> | null;
  if (!s || typeof s !== 'object') return emptyState();
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const recommended: Record<string, number> = {};
  if (s.recommended && typeof s.recommended === 'object') {
    for (const [k, at] of Object.entries(s.recommended).slice(-500)) if (typeof k === 'string' && num(at) !== null) recommended[k] = at as number;
  }
  return {
    day: typeof s.day === 'string' ? s.day : '',
    planKey: typeof s.planKey === 'string' ? s.planKey : '',
    windows: Array.isArray(s.windows) ? s.windows.filter((w): w is number => num(w) !== null).slice(0, 3).sort((a, b) => a - b) : [],
    sentToday: Math.max(0, Math.min(10, num(s.sentToday) ?? 0)),
    lastSentAt: num(s.lastSentAt),
    dismissStreak: Math.max(0, Math.min(10, num(s.dismissStreak) ?? 0)),
    recommended,
  };
}
