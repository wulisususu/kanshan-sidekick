import {describe, expect, it} from 'vitest';
import {buildRoute, pointAt, type Pt} from './routes';

const A: Pt = {x: 0.2, y: 0.5};
const B: Pt = {x: 0.8, y: 0.5};

/** 路径总长的粗略积分，用于验证"弯道比直线长" */
const polylineLength = (pts: Pt[]) =>
  pts.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);
const sample = (route: ReturnType<typeof buildRoute>, n = 64) =>
  Array.from({length: n + 1}, (_, i) => pointAt(route, i / n));

describe('buildRoute 几何', () => {
  it('起点与终点就是给定的两点', () => {
    const r = buildRoute(A, B, 0.2);
    expect(r.from).toEqual(A);
    expect(r.to).toEqual(B);
    expect(pointAt(r, 0)).toEqual(A);
    expect(pointAt(r, 1)).toEqual(B);
  });

  it('curve 为 0 时退化成直线：中点就是两端中点', () => {
    const r = buildRoute(A, B, 0);
    const mid = pointAt(r, 0.5);
    expect(mid.x).toBeCloseTo(0.5, 6);
    expect(mid.y).toBeCloseTo(0.5, 6);
  });

  it('curve 不为 0 时中点偏离直线（真的是弯道）', () => {
    const r = buildRoute(A, B, 0.2);
    const mid = pointAt(r, 0.5);
    expect(Math.abs(mid.y - 0.5)).toBeGreaterThan(0.01);
  });

  it('curve 正负决定弯向两侧', () => {
    const up = pointAt(buildRoute(A, B, 0.2), 0.5);
    const down = pointAt(buildRoute(A, B, -0.2), 0.5);
    expect(Math.sign(up.y - 0.5)).toBe(-Math.sign(down.y - 0.5));
    expect(up.y).not.toBeCloseTo(down.y, 3);
  });

  it('curve 越大越弯：采样总长单调增加', () => {
    const l0 = polylineLength(sample(buildRoute(A, B, 0)));
    const l1 = polylineLength(sample(buildRoute(A, B, 0.15)));
    const l2 = polylineLength(sample(buildRoute(A, B, 0.3)));
    expect(l1).toBeGreaterThan(l0);
    expect(l2).toBeGreaterThan(l1);
  });

  it('弯道长度不短于直线距离', () => {
    const straight = Math.hypot(B.x - A.x, B.y - A.y);
    expect(polylineLength(sample(buildRoute(A, B, 0.25)))).toBeGreaterThanOrEqual(straight - 1e-9);
  });

  it('控制点垂直于 AB 连线偏移（弯道对称）', () => {
    const r = buildRoute(A, B, 0.2);
    // A、B 等高时控制点应在水平中点正上/正下方
    expect(r.control.x).toBeCloseTo(0.5, 6);
    expect(r.control.y).not.toBeCloseTo(0.5, 3);
  });

  it('斜向路线也能正确垂直偏移', () => {
    const P: Pt = {x: 0.42, y: 0.46};
    const Q: Pt = {x: 0.52, y: 0.58};
    const r = buildRoute(P, Q, 0.2);
    const mx = (P.x + Q.x) / 2;
    const my = (P.y + Q.y) / 2;
    // 控制点到中点的向量应与 PQ 垂直
    const dx = Q.x - P.x;
    const dy = Q.y - P.y;
    const vx = r.control.x - mx;
    const vy = r.control.y - my;
    expect(dx * vx + dy * vy).toBeCloseTo(0, 6);
  });
});

describe('pointAt 取样', () => {
  it('t 在 [0,1] 之外被夹紧，不会跑出路线', () => {
    const r = buildRoute(A, B, 0.2);
    expect(pointAt(r, -5)).toEqual(pointAt(r, 0));
    expect(pointAt(r, 9)).toEqual(pointAt(r, 1));
  });

  it('t 单调推进时 x 也单调推进（不会来回跳）', () => {
    const r = buildRoute(A, B, 0.2);
    const xs = sample(r, 20).map((p) => p.x);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]).toBeGreaterThanOrEqual(xs[i - 1] - 1e-9);
    }
  });

  it('同一个 t 多次求值结果一致（纯函数）', () => {
    const r = buildRoute(A, B, 0.2);
    expect(pointAt(r, 0.37)).toEqual(pointAt(r, 0.37));
  });

  it('两点重合时不产生 NaN', () => {
    const r = buildRoute(A, A, 0.2);
    const p = pointAt(r, 0.5);
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
  });
});

describe('路线的 SVG 路径串', () => {
  it('输出可直接用于 <path d>（二次贝塞尔）', () => {
    const r = buildRoute(A, B, 0.2);
    expect(r.d).toMatch(/^M [\d.-]+ [\d.-]+ Q [\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+$/);
    expect(r.d).not.toContain('NaN');
  });

  it('坐标按给定视口尺寸缩放（几何与视觉分离）', () => {
    const r = buildRoute(A, B, 0.2, {width: 1000, height: 500});
    // 起点 0.2*1000=200, 0.5*500=250
    expect(r.d.startsWith('M 200 250')).toBe(true);
  });
});
