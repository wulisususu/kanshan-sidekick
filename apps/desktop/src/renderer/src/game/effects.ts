/**
 * 颠球画面效果（DESIGN_SPEC v1.1 §2.4 celebrate / ambient）：拖尾、踢中光环、里程碑雪粒、挤压变形、飘雪、雪堆。
 * 只影响绘制，不影响物理。装饰性效果（decor=false 时）全部不生成、不绘制；球面缝线随旋转始终绘制。
 */
import type { Arena, Ball } from '../../../shared/game/juggle';

interface Ring { x: number; y: number; age: number; life: number; big: boolean }
interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number }
interface Flake { x: number; y: number; vy: number; sway: number; phase: number; size: number; alpha: number }

export interface Fx {
  trail: { x: number; y: number }[];
  rings: Ring[];
  sparks: Spark[];
  flakes: Flake[];
  squash: { k: number; axis: 'x' | 'y' };
}

export interface Look {
  /** 装饰性动效：设置“动画：正常”且系统没有要求减少动态。 */
  decor: boolean;
  /** 「初雪」主题：飘雪与雪堆。 */
  winter: boolean;
}

const INK = '#16181d';
const PLAY = '#e8590c';
const FLAKE = '#8fb4da';
const MAX_FLAKES = 12;
const TRAIL = 5;

export const createFx = (): Fx => ({ trail: [], rings: [], sparks: [], flakes: [], squash: { k: 0, axis: 'y' } });

export function seedSnow(fx: Fx, arena: Arena, rng: () => number = Math.random): void {
  fx.flakes = Array.from({ length: MAX_FLAKES }, () => ({
    x: rng() * arena.width,
    y: rng() * arena.height,
    vy: 18 + rng() * 26,
    sway: 10 + rng() * 18,
    phase: rng() * Math.PI * 2,
    size: 6 + rng() * 8,
    alpha: 0.45 + rng() * 0.35,
  }));
}

export function clearFx(fx: Fx): void {
  fx.trail = [];
  fx.rings = [];
  fx.sparks = [];
  fx.squash.k = 0;
}

export function onKickFx(fx: Fx, ball: Ball, milestone: boolean, rng: () => number = Math.random): void {
  fx.squash = { k: 1, axis: 'y' };
  fx.rings.push({ x: ball.x, y: ball.y, age: 0, life: 0.35, big: false });
  if (!milestone) return;
  fx.rings.push({ x: ball.x, y: ball.y, age: 0, life: 0.7, big: true });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng() * 0.5;
    const v = 120 + rng() * 80;
    fx.sparks.push({ x: ball.x, y: ball.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: 0.7 });
  }
}

export function onBounceFx(fx: Fx, axis: 'x' | 'y'): void {
  fx.squash = { k: 0.7, axis };
}

export function updateFx(fx: Fx, dt: number, arena: Arena, ball: Ball, look: Look): void {
  if (look.decor) {
    fx.trail.unshift({ x: ball.x, y: ball.y });
    if (fx.trail.length > TRAIL) fx.trail.length = TRAIL;
  } else fx.trail = [];
  fx.squash.k = Math.max(0, fx.squash.k - dt / 0.15);
  for (const r of fx.rings) r.age += dt;
  fx.rings = fx.rings.filter((r) => r.age < r.life);
  for (const s of fx.sparks) {
    s.age += dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vy += 200 * dt;
  }
  fx.sparks = fx.sparks.filter((s) => s.age < s.life);
  if (look.decor && look.winter) {
    for (const f of fx.flakes) {
      f.phase += dt * 0.8;
      f.y += f.vy * dt;
      f.x += Math.sin(f.phase) * f.sway * dt;
      if (f.y > arena.height + 10) {
        f.y = -10;
        f.x = Math.random() * arena.width;
      }
    }
  }
}

function drawFlake(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(27,43,68,.35)';
  ctx.shadowBlur = 2;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(-Math.cos(a) * size / 2, -Math.sin(a) * size / 2);
    ctx.lineTo(Math.cos(a) * size / 2, Math.sin(a) * size / 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawDrift(ctx: CanvasRenderingContext2D, arena: Arena) {
  const { width: w, height: h } = arena;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,.88)';
  ctx.shadowColor = 'rgba(27,43,68,.18)';
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, h - 12);
  const seg = 160;
  for (let x = 0, i = 0; x < w; x += seg, i++) {
    const peak = i % 2 === 0 ? 22 : 16;
    ctx.quadraticCurveTo(x + seg / 2, h - peak, x + seg, h - 12 - (i % 3) * 2);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawBall(ctx: CanvasRenderingContext2D, b: Ball, squash: Fx['squash']) {
  const k = squash.k * 0.14;
  const sx = squash.axis === 'y' ? 1 + k : 1 - k;
  const sy = squash.axis === 'y' ? 1 - k : 1 + k;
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

export function drawScene(ctx: CanvasRenderingContext2D, arena: Arena, ball: Ball, fx: Fx, look: Look): void {
  ctx.clearRect(0, 0, arena.width, arena.height);
  if (look.decor && look.winter) for (const f of fx.flakes) drawFlake(ctx, f.x, f.y, f.size, f.alpha);
  if (look.winter) drawDrift(ctx, arena);
  if (look.decor) {
    fx.trail.slice(1).forEach((p, i) => {
      const a = 0.32 - i * 0.07;
      if (a <= 0) return;
      ctx.beginPath();
      ctx.arc(p.x, p.y, ball.r * (0.92 - i * 0.1), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(22,24,29,${a * 0.35})`;
      ctx.stroke();
    });
    for (const r of fx.rings) {
      const p = r.age / r.life;
      const ease = 1 - Math.pow(1 - p, 3);
      ctx.beginPath();
      ctx.arc(r.x, r.y, ball.r + (r.big ? 52 : 22) * ease, 0, Math.PI * 2);
      ctx.lineWidth = r.big ? 3 : 2;
      ctx.strokeStyle = PLAY;
      ctx.globalAlpha = (1 - p) * (r.big ? 0.85 : 0.6);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const s of fx.sparks) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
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
}
