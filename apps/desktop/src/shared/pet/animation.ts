/**
 * 刘看山动画状态机（INTERACTION_MAP 第 8 节、8.1、9.6）。
 * 动作优先级沿用 V1.2 第 10 章：错误/额度提示 > 用户主动交互 > AI 任务中 > 庆祝反馈 > 闲逛 > 待机。
 * 抢占只作用于动作显示；本模块只读任务信号，绝不写任务状态。
 */
import type { PetTaskSignal } from '../task/model';

export type PetAction = 'idle' | 'greeting' | 'wander' | 'working' | 'sleepy' | 'celebrate';
export const PET_ACTIONS: readonly PetAction[] = ['idle', 'greeting', 'wander', 'working', 'sleepy', 'celebrate'];

export type ServiceStatus = 'available' | 'degraded' | 'quota_exhausted' | 'offline' | 'unavailable';
export type AnimationMode = 'normal' | 'reduced' | 'off';

export interface OneShot {
  kind: 'greeting' | 'celebrate';
  /** 毫秒时间戳，到期后自动结束。 */
  until: number;
  /** greeting 由用户唤醒时属于第 2 级（用户主动交互）。 */
  fromInteraction: boolean;
}

export interface AnimationInput {
  now: number;
  /** 本地小时（0–23），用于夜间瞌睡判断。 */
  hour: number;
  service: ServiceStatus;
  tasks: PetTaskSignal;
  oneShot: OneShot | null;
  dragging: boolean;
  gameActive: boolean;
  lastInteractionAt: number;
  wanderEnabled: boolean;
  mode: AnimationMode;
  /** 窗口不可见或被全屏应用覆盖：只暂停渲染。 */
  hidden: boolean;
}

export interface AnimationOutput {
  action: PetAction;
  /** true = 定格在当前帧（拖动、动画关闭、窗口隐藏）。 */
  paused: boolean;
  level: 1 | 2 | 3 | 4 | 5 | 6;
}

export const WANDER_AFTER_MS = 3 * 60_000;
export const WANDER_MAX_MS = 20_000;
export const SLEEPY_IDLE_MS = 15 * 60_000;
export const NIGHT_SLEEPY_IDLE_MS = 5 * 60_000;
export const ONESHOT_MS = 4_000;

export const serviceBlocked = (s: ServiceStatus): boolean =>
  s === 'quota_exhausted' || s === 'offline' || s === 'unavailable';

const isNight = (hour: number): boolean => hour >= 23 || hour < 6;

export function computeAnimation(input: AnimationInput): AnimationOutput {
  const paused = input.dragging || input.mode === 'off' || input.hidden;
  const shot = input.oneShot && input.oneShot.until > input.now ? input.oneShot : null;

  // 1 错误 / 额度提示：服务不可用时为 sleepy（任务照常运行，只影响显示）
  if (serviceBlocked(input.service)) return { action: 'sleepy', paused, level: 1 };

  // 2 用户主动交互：唤醒问候、游戏中的运球；拖动只定格不切动作
  if (shot && shot.kind === 'greeting' && shot.fromInteraction) return { action: 'greeting', paused, level: 2 };
  if (input.gameActive) return { action: 'celebrate', paused, level: 2 };

  // 3 AI 任务中
  if (input.tasks.working) return { action: 'working', paused, level: 3 };

  // 4 庆祝反馈（greeting 同级）
  if (shot) return { action: shot.kind, paused, level: 4 };

  // 5 闲逛：空闲 / 夜间瞌睡同级，瞌睡优先
  const idleFor = input.now - input.lastInteractionAt;
  if (idleFor >= SLEEPY_IDLE_MS || (isNight(input.hour) && idleFor >= NIGHT_SLEEPY_IDLE_MS)) {
    return { action: 'sleepy', paused, level: 5 };
  }
  if (input.wanderEnabled && input.mode === 'normal' && idleFor >= WANDER_AFTER_MS) {
    const phase = (idleFor - WANDER_AFTER_MS) % (WANDER_AFTER_MS + WANDER_MAX_MS);
    if (phase < WANDER_MAX_MS) return { action: 'wander', paused, level: 5 };
  }

  // 6 待机
  return { action: 'idle', paused, level: 6 };
}

// ---------- 气泡 ----------

export type BubbleKind = 'warn' | 'progress' | 'info';

/** 气泡里的小按钮（请帖「赴约 / 今晚不了」、回访「好多了 / 还那样 / 别提了」） */
export interface BubbleAction {
  id: string;
  label: string;
}

export interface Bubble {
  id: string;
  kind: BubbleKind;
  text: string;
  /** 有按钮的气泡：点气泡本身不跳转，只响应按钮 */
  actions?: BubbleAction[];
  /** 回访气泡对应的记忆 */
  memoryId?: string;
  /** 主动陪伴气泡对应的推荐 */
  nudgeId?: string;
  /** 同级气泡里的先后（默认 0）：主动陪伴为 -1，同为信息级时让位于记忆回访、请帖、任务完成等。 */
  rank?: number;
  /** 点击后打开的面板页面；警告气泡点击关闭。 */
  target?: PanelRoute;
  createdAt: number;
  /** 信息气泡自动消失时间；警告需手动关闭（null）。 */
  expiresAt: number | null;
}

const BUBBLE_RANK: Record<BubbleKind, number> = { warn: 3, progress: 2, info: 1 };

/** 同一时间只显示一个：服务警告 / 任务失败 > 任务进度 > 信息提示；同级先比 rank（主动陪伴最低），再取最新。 */
export function pickBubble(candidates: Bubble[], now: number): Bubble | null {
  let best: Bubble | null = null;
  for (const b of candidates) {
    if (b.expiresAt !== null && b.expiresAt <= now) continue;
    if (!best) {
      best = b;
      continue;
    }
    const kind = BUBBLE_RANK[b.kind] - BUBBLE_RANK[best.kind];
    const rank = (b.rank ?? 0) - (best.rank ?? 0);
    if (kind > 0 || (kind === 0 && (rank > 0 || (rank === 0 && b.createdAt > best.createdAt)))) best = b;
  }
  return best;
}

export type PanelRoute =
  | 'quick-ask'
  | 'decision'
  | 'daily-brief'
  | 'playground'
  | 'high-vote'
  | 'memory'
  | 'settings'
  | 'favorites';
