/**
 * 看山颠球物理（画板 11）。纯函数，单位：CSS px 与秒。断网可玩，不发任何请求。
 */
export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

export interface Arena {
  width: number;
  height: number;
}

export interface JuggleState {
  ball: Ball;
  combo: number;
  best: number;
  misses: number;
  /** 已掉落问题卡的连击里程碑（10、20…）。 */
  dropsAt: number[];
  serving: boolean;
}

export const GRAVITY = 1400;
export const HIT_PADDING = 12;
export const RESTITUTION = 0.82;
export const KICK_VY = -900;

export function serve(arena: Arena, from: { x: number; y: number }, best: number): JuggleState {
  return {
    ball: { x: from.x, y: from.y, vx: (from.x > arena.width / 2 ? -1 : 1) * 160, vy: -820, r: 15 },
    combo: 0,
    best,
    misses: 0,
    dropsAt: [],
    serving: true,
  };
}

export interface StepResult {
  state: JuggleState;
  missed: boolean;
}

export function step(s: JuggleState, arena: Arena, dt: number): StepResult {
  const b = { ...s.ball };
  b.vy += GRAVITY * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  if (b.x - b.r < 0) {
    b.x = b.r;
    b.vx = Math.abs(b.vx) * RESTITUTION;
  } else if (b.x + b.r > arena.width) {
    b.x = arena.width - b.r;
    b.vx = -Math.abs(b.vx) * RESTITUTION;
  }
  if (b.y - b.r < 0) {
    b.y = b.r;
    b.vy = Math.abs(b.vy) * RESTITUTION;
  }
  if (b.y + b.r >= arena.height) {
    return { state: { ...s, ball: b, combo: 0, misses: s.misses + 1, serving: true }, missed: true };
  }
  return { state: { ...s, ball: b, serving: false }, missed: false };
}

export const hitTest = (ball: Ball, x: number, y: number, padding = HIT_PADDING): boolean =>
  Math.hypot(x - ball.x, y - ball.y) <= ball.r + padding;

export interface KickResult {
  state: JuggleState;
  hit: boolean;
  /** 本次踢球达到新的 10 连击里程碑。 */
  milestone: number | null;
}

export function kick(s: JuggleState, x: number, y: number): KickResult {
  if (!hitTest(s.ball, x, y)) return { state: s, hit: false, milestone: null };
  const offset = (s.ball.x - x) / (s.ball.r + HIT_PADDING);
  const combo = s.combo + 1;
  const milestone = combo % 10 === 0 && !s.dropsAt.includes(combo) ? combo : null;
  return {
    state: {
      ...s,
      ball: { ...s.ball, vy: KICK_VY - Math.min(combo, 20) * 8, vx: s.ball.vx * 0.5 + offset * 260 },
      combo,
      best: Math.max(s.best, combo),
      dropsAt: milestone ? [...s.dropsAt, milestone] : s.dropsAt,
    },
    hit: true,
    milestone,
  };
}

/** 指针距球多近时提前关闭穿透（INTERACTION_MAP 16 T6）。 */
export const NEAR_BALL_PX = 48;
export const isNearBall = (ball: Ball, x: number, y: number): boolean => Math.hypot(x - ball.x, y - ball.y) <= ball.r + NEAR_BALL_PX;
