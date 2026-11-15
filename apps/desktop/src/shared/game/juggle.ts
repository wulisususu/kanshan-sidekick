/**
 * 看山颠球物理（画板 11；DESIGN_SPEC v1.1）。纯函数，单位：CSS px 与秒。断网可玩，不发任何请求。
 *
 * 随机性都来自注入的 rng（默认 Math.random），测试可传固定序列复现：
 * - 发球：速度、角度在范围内随机，总是朝屏幕中间飞；
 * - 踢球：击中位置决定左右，再叠加少量抖动；连击越高越快（有上限）；
 * - 起风：连击 15 之后每 5 连击换一次水平风，风力随连击增大（有上限），漏接重新发球时风停。
 * 旋转（angle / spin）只影响绘制，不影响轨迹。
 */
export type Rng = () => number;

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  /** 绘制用：当前转角（弧度）与角速度（弧度 / 秒）。 */
  angle: number;
  spin: number;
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
  /** 水平风（px/s²，正 = 向右）；0 = 无风。 */
  wind: number;
}

export const GRAVITY = 1400;
export const HIT_PADDING = 12;
export const RESTITUTION = 0.82;
export const KICK_VY = -900;
export const BALL_R = 15;

/** 发球速度范围（px/s）。峰高 ≈ vy² / 2g ≈ 175–330px。 */
export const SERVE_VX: [number, number] = [120, 340];
export const SERVE_VY: [number, number] = [700, 960];
/** 踢球抖动幅度（px/s）。 */
export const KICK_JITTER_VX = 140;
export const KICK_JITTER_VY = 120;
/** 起风：从第几连击开始、每几连击换一次、最大风力。 */
export const WIND_FROM = 15;
export const WIND_EVERY = 5;
export const WIND_MAX = 160;

const between = (rng: Rng, [lo, hi]: [number, number]) => lo + rng() * (hi - lo);

export function serve(arena: Arena, from: { x: number; y: number }, best: number, rng: Rng = Math.random): JuggleState {
  const towardCenter = from.x > arena.width / 2 ? -1 : 1;
  return {
    ball: {
      x: from.x,
      y: from.y,
      vx: towardCenter * between(rng, SERVE_VX),
      vy: -between(rng, SERVE_VY),
      r: BALL_R,
      angle: 0,
      spin: (rng() - 0.5) * 8,
    },
    combo: 0,
    best,
    misses: 0,
    dropsAt: [],
    serving: true,
    wind: 0,
  };
}

export interface StepResult {
  state: JuggleState;
  missed: boolean;
  /** 本帧撞到左右墙或顶边（用于绘制挤压效果）。 */
  bounced: boolean;
}

export function step(s: JuggleState, arena: Arena, dt: number): StepResult {
  const b = { ...s.ball };
  let bounced = false;
  b.vy += GRAVITY * dt;
  b.vx += s.wind * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.angle += b.spin * dt;
  b.spin *= Math.pow(0.6, dt);
  if (b.x - b.r < 0) {
    b.x = b.r;
    b.vx = Math.abs(b.vx) * RESTITUTION;
    b.spin = -b.spin * 0.8;
    bounced = true;
  } else if (b.x + b.r > arena.width) {
    b.x = arena.width - b.r;
    b.vx = -Math.abs(b.vx) * RESTITUTION;
    b.spin = -b.spin * 0.8;
    bounced = true;
  }
  if (b.y - b.r < 0) {
    b.y = b.r;
    b.vy = Math.abs(b.vy) * RESTITUTION;
    bounced = true;
  }
  if (b.y + b.r >= arena.height) {
    return { state: { ...s, ball: b, combo: 0, misses: s.misses + 1, serving: true, wind: 0 }, missed: true, bounced };
  }
  return { state: { ...s, ball: b, serving: false }, missed: false, bounced };
}

export const hitTest = (ball: Ball, x: number, y: number, padding = HIT_PADDING): boolean =>
  Math.hypot(x - ball.x, y - ball.y) <= ball.r + padding;

export interface KickResult {
  state: JuggleState;
  hit: boolean;
  /** 本次踢球达到新的 10 连击里程碑。 */
  milestone: number | null;
  /** 本次踢球换了风向（用于提示“起风了”）。 */
  windChanged: boolean;
}

export function kick(s: JuggleState, x: number, y: number, rng: Rng = Math.random): KickResult {
  if (!hitTest(s.ball, x, y)) return { state: s, hit: false, milestone: null, windChanged: false };
  const offset = (s.ball.x - x) / (s.ball.r + HIT_PADDING);
  const combo = s.combo + 1;
  const milestone = combo % 10 === 0 && !s.dropsAt.includes(combo) ? combo : null;
  let wind = s.wind;
  let windChanged = false;
  if (combo >= WIND_FROM && (combo - WIND_FROM) % WIND_EVERY === 0) {
    const strength = Math.min(WIND_MAX, 60 + (combo - WIND_FROM) * 6);
    wind = (rng() < 0.5 ? -1 : 1) * strength;
    windChanged = true;
  }
  return {
    state: {
      ...s,
      ball: {
        ...s.ball,
        vy: KICK_VY - Math.min(combo, 20) * 8 + (rng() - 0.5) * KICK_JITTER_VY,
        vx: s.ball.vx * 0.5 + offset * 260 + (rng() - 0.5) * KICK_JITTER_VX,
        spin: -offset * 10 + (rng() - 0.5) * 4,
      },
      combo,
      best: Math.max(s.best, combo),
      dropsAt: milestone ? [...s.dropsAt, milestone] : s.dropsAt,
      wind,
    },
    hit: true,
    milestone,
    windChanged,
  };
}

/** 指针距球多近时提前关闭穿透（INTERACTION_MAP 16 T6）。 */
export const NEAR_BALL_PX = 48;
export const isNearBall = (ball: Ball, x: number, y: number): boolean => Math.hypot(x - ball.x, y - ball.y) <= ball.r + NEAR_BALL_PX;
