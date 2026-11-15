/**
 * 颠球画面效果（DESIGN_SPEC v1.1 §2.4 celebrate / ambient）。只影响绘制，不影响物理。
 *
 * 覆盖窗口是透明的、铺满当前显示器工作区，下面就是用户的桌面和其他窗口，所以冬季氛围只用“轻”的东西：
 * - 两层飘雪：远处密而小、近处少而大；连击越高雪越大，风会把雪吹斜；
 * - 顶部两角淡淡的霜（透明度 ≤ 0.22），底部两层雪堆 + 偶尔闪一下的雪粒；
 * - 都不接收鼠标（窗口只有球体、HUD、卡片附近才可点），不挡桌面操作。
 * 踢球反馈：挤压变形 220ms、两圈渐隐光环、每脚 5 颗雪粒；10 连击里程碑加大光环、14 颗雪粒和一阵风雪。
 * 漏接时球扎进雪堆溅起雪。全部平滑渐隐，不做整屏闪烁。
 * decor=false（设置“动画”不是“正常”或系统减少动态）时以上装饰都不生成、不绘制；球面缝线随旋转始终绘制。
 */
import type { Arena, Ball } from '../../../shared/game/juggle';

interface Ring { x: number; y: number; age: number; life: number; grow: number; width: number; alpha: number }
interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; r: number }
interface Flake { x: number; y: number; vy: number; sway: number; phase: number; size: number; alpha: number; near: boolean }
interface Twinkle { x: number; y: number; age: number; life: number }

export interface Fx {
  trail: { x: number; y: number }[];
  rings: Ring[];
  sparks: Spark[];
  flakes: Flake[];
  twinkles: Twinkle[];
  squash: { k: number; axis: 'x' | 'y' };
  /** 里程碑后的一阵风雪（1 → 0）。 */
  gust: number;
  frost: HTMLCanvasElement | null;
  frostKey: string;
}

export interface Look {
  /** 装饰性动效：设置“动画：正常”且系统没有要求减少动态。 */
  decor: boolean;
  /** 「初雪」主题：飘雪、霜与雪堆。 */
  winter: boolean;
}

export interface FxEnv {
  /** 当前连击（雪量随之增大）。 */
  combo: number;
  /** 当前水平风（px/s²），雪跟着风斜飘。 */
  wind: number;
}

const INK = '#16181d';
const PLAY = '#e8590c';
const FLAKE = '#8fb4da';
const FAR_BASE = 26;
const FAR_MAX = 44;
const NEAR_BASE = 10;
const NEAR_MAX = 16;
const TRAIL = 7;
const MAX_RINGS = 8;
const MAX_SPARKS = 60;
/** 雪堆高度（px），漏接线就在雪堆里。 */
export const DRIFT_H = 30;

export const createFx = (): Fx => ({ trail: [], rings: [], sparks: [], flakes: [], twinkles: [], squash: { k: 0, axis: 'y' }, gust: 0, frost: null, frostKey: '' });

function newFlake(arena: Arena, near: boolean, rng: () => number, y?: number): Flake {
  return {
    x: rng() * arena.width,
    y: y ?? rng() * arena.height,
    vy: near ? 46 + rng() * 30 : 18 + rng() * 22,
    sway: near ? 14 + rng() * 18 : 6 + rng() * 10,
    phase: rng() * Math.PI * 2,
    size: near ? 8 + rng() * 7 : 2 + rng() * 2.5,
    alpha: near ? 0.6 + rng() * 0.3 : 0.35 + rng() * 0.3,
    near,
  };
}

export function seedSnow(fx: Fx, arena: Arena, rng: () => number = Math.random): void {
  fx.flakes = [
    ...Array.from({ length: FAR_MAX }, () => newFlake(arena, false, rng)),
    ...Array.from({ length: NEAR_MAX }, () => newFlake(arena, true, rng)),
  ];
}

/** 连击越高雪越大：0 连击用基础数量，30 连击达到上限。 */
export function snowCounts(combo: number): { far: number; near: number } {
  const t = Math.min(1, Math.max(0, combo) / 30);
  return { far: Math.round(FAR_BASE + (FAR_MAX - FAR_BASE) * t), near: Math.round(NEAR_BASE + (NEAR_MAX - NEAR_BASE) * t) };
}

export function clearFx(fx: Fx): void {
  fx.trail = [];
  fx.rings = [];
  fx.sparks = [];
  fx.twinkles = [];
  fx.squash.k = 0;
  fx.gust = 0;
}

function pushRing(fx: Fx, r: Ring) {
  fx.rings.push(r);
  if (fx.rings.length > MAX_RINGS) fx.rings.splice(0, fx.rings.length - MAX_RINGS);
}

function burst(fx: Fx, x: number, y: number, n: number, speed: [number, number], life: number, rng: () => number, upward = false) {
  for (let i = 0; i < n; i++) {
    const a = upward ? -Math.PI / 2 + (rng() - 0.5) * 1.6 : (i / n) * Math.PI * 2 + rng() * 0.6;
    const v = speed[0] + rng() * (speed[1] - speed[0]);
    fx.sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: life * (0.8 + rng() * 0.4), r: 2 + rng() * 1.6 });
  }
  if (fx.sparks.length > MAX_SPARKS) fx.sparks.splice(0, fx.sparks.length - MAX_SPARKS);
}

/** 每一脚：挤压 + 两圈渐隐光环 + 5 颗雪粒；里程碑再加大光环、14 颗雪粒和一阵风雪。 */
export function onKickFx(fx: Fx, ball: Ball, milestone: boolean, rng: () => number = Math.random): void {
  fx.squash = { k: 1, axis: 'y' };
  pushRing(fx, { x: ball.x, y: ball.y, age: 0, life: 0.5, grow: 30, width: 2.5, alpha: 0.7 });
  pushRing(fx, { x: ball.x, y: ball.y, age: -0.08, life: 0.55, grow: 44, width: 1.5, alpha: 0.35 });
  burst(fx, ball.x, ball.y + ball.r * 0.6, 5, [90, 160], 0.55, rng);
  if (!milestone) return;
  pushRing(fx, { x: ball.x, y: ball.y, age: 0, life: 0.9, grow: 76, width: 3.5, alpha: 0.85 });
  pushRing(fx, { x: ball.x, y: ball.y, age: -0.15, life: 0.9, grow: 104, width: 2, alpha: 0.4 });
  burst(fx, ball.x, ball.y, 14, [140, 240], 0.9, rng);
  fx.gust = 1;
}

export function onBounceFx(fx: Fx, axis: 'x' | 'y'): void {
  fx.squash = { k: 0.75, axis };
}

/** 漏接：球扎进雪堆，溅起一捧雪。 */
export function onMissFx(fx: Fx, x: number, arena: Arena, rng: () => number = Math.random): void {
  fx.trail = [];
  burst(fx, x, arena.height - DRIFT_H * 0.6, 10, [120, 220], 0.7, rng, true);
}

export function updateFx(fx: Fx, dt: number, arena: Arena, ball: Ball, look: Look, env: FxEnv = { combo: 0, wind: 0 }, rng: () => number = Math.random): void {
  if (look.decor) {
    fx.trail.unshift({ x: ball.x, y: ball.y });
    if (fx.trail.length > TRAIL) fx.trail.length = TRAIL;
  } else fx.trail = [];
  fx.squash.k = Math.max(0, fx.squash.k - dt / 0.22);
  fx.gust = Math.max(0, fx.gust - dt / 1.2);
  for (const r of fx.rings) r.age += dt;
  fx.rings = fx.rings.filter((r) => r.age < r.life);
  for (const s of fx.sparks) {
    s.age += dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vx *= Math.pow(0.4, dt);
    s.vy += 260 * dt;
  }
  fx.sparks = fx.sparks.filter((s) => s.age < s.life && s.y < arena.height);
  if (!(look.decor && look.winter)) return;
  const counts = snowCounts(env.combo);
  const drift = env.wind * 0.35 + fx.gust * 120;
  let far = 0;
  let near = 0;
  for (const f of fx.flakes) {
    const on = f.near ? near++ < counts.near : far++ < counts.far;
    if (!on) continue;
    f.phase += dt * (f.near ? 1 : 0.6);
    f.y += f.vy * (1 + fx.gust * 0.8) * dt;
    f.x += (Math.sin(f.phase) * f.sway + drift * (f.near ? 1 : 0.6)) * dt;
    if (f.y > arena.height - DRIFT_H * 0.4) Object.assign(f, newFlake(arena, f.near, rng, -10));
    if (f.x < -20) f.x += arena.width + 40;
    else if (f.x > arena.width + 20) f.x -= arena.width + 40;
  }
  for (const t of fx.twinkles) t.age += dt;
  fx.twinkles = fx.twinkles.filter((t) => t.age < t.life);
  if (fx.twinkles.length < 4 && rng() < dt * 1.5) {
    fx.twinkles.push({ x: rng() * arena.width, y: arena.height - DRIFT_H * (0.35 + rng() * 0.4), age: 0, life: 0.9 });
  }
}

function drawCrystal(ctx: CanvasRenderingContext2D, f: Flake) {
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(f.phase * 0.3);
  ctx.globalAlpha = f.alpha;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(27,43,68,.4)';
  ctx.shadowBlur = 2;
  const s = f.size / 2;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    const cx = Math.cos(a);
    const sy = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(-cx * s, -sy * s);
    ctx.lineTo(cx * s, sy * s);
    ctx.stroke();
  }
  ctx.restore();
}

function drawDot(ctx: CanvasRenderingContext2D, f: Flake) {
  ctx.globalAlpha = f.alpha;
  ctx.beginPath();
  ctx.arc(f.x, f.y, f.size, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.globalAlpha = f.alpha * 0.5;
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = 'rgba(27,43,68,.5)';
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** 顶部两角的霜：画到离屏画布上缓存，尺寸变化才重画。 */
function frostLayer(fx: Fx, arena: Arena): HTMLCanvasElement | null {
  const key = `${arena.width}x${arena.height}`;
  if (fx.frost && fx.frostKey === key) return fx.frost;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = arena.width;
  c.height = 200;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  for (const x of [0, arena.width]) {
    const g = ctx.createRadialGradient(x, 0, 0, x, 0, 190);
    g.addColorStop(0, 'rgba(255,255,255,.22)');
    g.addColorStop(0.55, 'rgba(234,242,250,.10)');
    g.addColorStop(1, 'rgba(234,242,250,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, arena.width, 200);
  }
  fx.frost = c;
  fx.frostKey = key;
  return c;
}

function drawDrift(ctx: CanvasRenderingContext2D, arena: Arena, fx: Fx) {
  const { width: w, height: h } = arena;
  ctx.save();
  // 后层：略带冰蓝，较高
  ctx.fillStyle = 'rgba(232,240,249,.9)';
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, h - DRIFT_H + 6);
  for (let x = 0, i = 0; x < w; x += 220, i++) ctx.quadraticCurveTo(x + 110, h - DRIFT_H - (i % 2 ? 2 : 8), x + 220, h - DRIFT_H + 6 - (i % 3) * 3);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  // 前层：纯白，较矮，带一点投影
  ctx.shadowColor = 'rgba(27,43,68,.2)';
  ctx.shadowBlur = 6;
  ctx.fillStyle = 'rgba(255,255,255,.96)';
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, h - 14);
  for (let x = 0, i = 0; x < w; x += 150, i++) ctx.quadraticCurveTo(x + 75, h - (i % 2 ? 24 : 18), x + 150, h - 14 - (i % 3) * 2);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  for (const t of fx.twinkles) {
    const a = Math.sin((t.age / t.life) * Math.PI);
    ctx.save();
    ctx.globalAlpha = a * 0.9;
    ctx.strokeStyle = FLAKE;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(t.x - 4, t.y);
    ctx.lineTo(t.x + 4, t.y);
    ctx.moveTo(t.x, t.y - 4);
    ctx.lineTo(t.x, t.y + 4);
    ctx.stroke();
    ctx.restore();
  }
}

function drawBall(ctx: CanvasRenderingContext2D, b: Ball, squash: Fx['squash']) {
  // 阻尼回弹：踢中瞬间压扁 18%，随后反向过冲一点再复原（k 从 1 线性降到 0）
  const p = 1 - squash.k;
  const amt = squash.k > 0 ? 0.18 * (1 - p) * Math.cos(p * Math.PI * 1.5) : 0;
  const sx = squash.axis === 'y' ? 1 + amt : 1 - amt;
  const sy = squash.axis === 'y' ? 1 - amt : 1 + amt;
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.arc(0, 0, b.r, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(22,24,29,.22)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = INK;
  ctx.stroke();
  // 墨色缝线：看得出旋转
  ctx.rotate(b.angle);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-b.r + 1, -b.r * 0.3);
  ctx.bezierCurveTo(-b.r * 0.35, -b.r * 0.05, b.r * 0.35, -b.r * 0.05, b.r - 1, -b.r * 0.3);
  ctx.moveTo(-b.r * 0.85, b.r * 0.5);
  ctx.bezierCurveTo(-b.r * 0.3, b.r * 0.25, b.r * 0.3, b.r * 0.25, b.r * 0.85, b.r * 0.5);
  ctx.stroke();
  ctx.restore();
}

export function drawScene(ctx: CanvasRenderingContext2D, arena: Arena, ball: Ball, fx: Fx, look: Look, env: FxEnv = { combo: 0, wind: 0 }): void {
  ctx.clearRect(0, 0, arena.width, arena.height);
  const snow = look.decor && look.winter;
  if (snow) {
    const frost = frostLayer(fx, arena);
    if (frost) ctx.drawImage(frost, 0, 0);
    const counts = snowCounts(env.combo);
    let far = 0;
    for (const f of fx.flakes) if (!f.near && far++ < counts.far) drawDot(ctx, f);
  }
  if (look.winter) drawDrift(ctx, arena, look.decor ? fx : { ...fx, twinkles: [] });
  if (look.decor) {
    fx.trail.slice(1).forEach((p, i) => {
      const a = 0.34 - i * 0.05;
      if (a <= 0) return;
      ctx.beginPath();
      ctx.arc(p.x, p.y, ball.r * (0.94 - i * 0.08), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(22,24,29,${a * 0.35})`;
      ctx.stroke();
    });
    for (const r of fx.rings) {
      if (r.age < 0) continue;
      const p = r.age / r.life;
      const ease = 1 - Math.pow(1 - p, 3);
      ctx.beginPath();
      ctx.arc(r.x, r.y, ball.r + r.grow * ease, 0, Math.PI * 2);
      ctx.lineWidth = r.width * (1 - p * 0.5);
      ctx.strokeStyle = PLAY;
      ctx.globalAlpha = (1 - p) * r.alpha;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const s of fx.sparks) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.globalAlpha = 1 - s.age / s.life;
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = FLAKE;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  drawBall(ctx, ball, look.decor ? fx.squash : { k: 0, axis: 'y' });
  if (snow) {
    const counts = snowCounts(env.combo);
    let near = 0;
    for (const f of fx.flakes) if (f.near && near++ < counts.near) drawCrystal(ctx, f);
  }
}
