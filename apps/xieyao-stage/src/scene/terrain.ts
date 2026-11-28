/**
 * 主岛地形（M2）：多层台地 + 穿岛溪流河床 + 阶梯岩崖。
 *
 * 布局（岛坐标，+z 朝默认镜头 = "南/前"，-z = "北/后"）：
 *   低台（南沿，y≈0）       水岸、瀑布口
 *   中台（y≈1.25）          小镇主街：看山小广场、同路人小屋、热榜码头
 *   高台（北，y≈2.5）       分岔剧场、溪流源头的泉
 *   西北高丘（y≈3.75）      观景坡、松林
 * 台地之间是带岩色的陡坎（坎线用噪声扭一扭，不是规整的同心圆）。
 * 溪流从东北高台的泉眼出发，向西南穿过三层台地（过坎处自然成小跌水），在西南岛沿落成瀑布。
 * 建筑和广场下面有"垫子"（pads）：局部压平，保证屋子站在平地上。
 */
import * as THREE from 'three';

export const R = 14.5;
export const LEVEL = 1.25;
export const BOTTOM = -0.32;
export const CLIFF_DEPTH = 13.5;

const ss = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const rimR = (a: number) =>
  R * (1 + 0.06 * Math.sin(3 * a + 1.0) + 0.04 * Math.sin(5 * a + 2.1) + 0.02 * Math.sin(11 * a + 0.4));

/** 台地级数（未压平、未刻河床），单位：米 */
export function levelsAt(x: number, z: number) {
  const w = 0.45 * Math.sin(x * 0.35 + 1.3) + 0.3 * Math.sin(x * 0.8 + z * 0.2); // 坎线扭动
  const mid = 1 - ss(5.0, 6.4, z + w);
  const high = 1 - ss(-4.6, -3.4, z - 0.18 * x + w);
  const knoll = ss(4.4, 2.8, Math.hypot(x + 6.5, z + 7.2) + w * 0.5);
  return LEVEL * (mid + high + knoll);
}

const undulate = (x: number, z: number) => 0.09 * Math.sin(x * 0.55 + 0.6) * Math.cos(z * 0.47) + 0.05 * Math.sin(x * 1.3 + z * 1.1);

// ---------- 溪流 ----------
const RIVER_CTRL: [number, number][] = [
  [8.0, -8.8], [5.8, -6.2], [3.8, -3.0], [0.8, -1.0], [-2.4, -0.6], [-5.6, 0.4], [-8.0, 3.2], [-9.6, 6.8], [-10.6, 10.4],
];
/** 溪流中线（xz），已延伸到岛沿外一点点，末端就是瀑布口 */
export const river: { pts: THREE.Vector2[]; exit: THREE.Vector2; out: THREE.Vector2; source: THREE.Vector2 } = (() => {
  const curve = new THREE.CatmullRomCurve3(RIVER_CTRL.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'catmullrom', 0.5);
  const pts = curve.getSpacedPoints(160).map((p) => new THREE.Vector2(p.x, p.z));
  // 沿最后一段方向延伸到岛沿
  const a = pts[pts.length - 2], b = pts[pts.length - 1];
  const dir = b.clone().sub(a).normalize();
  let p = b.clone();
  for (let i = 0; i < 80 && p.length() < rimR(Math.atan2(p.y, p.x)) - 0.05; i++) {
    p = p.clone().add(dir.clone().multiplyScalar(0.15));
    pts.push(p);
  }
  return { pts, exit: p.clone(), out: dir.clone(), source: pts[0].clone() };
})();

/** 到溪流中线的水平距离与最近处的参数 t（0 = 泉眼，1 = 瀑布口） */
export function riverDist(x: number, z: number): { d: number; t: number } {
  let best = 1e9, bt = 0;
  const P = river.pts, n = P.length;
  for (let i = 0; i < n - 1; i++) {
    const ax = P[i].x, az = P[i].y, bx = P[i + 1].x, bz = P[i + 1].y;
    const vx = bx - ax, vz = bz - az;
    const L2 = vx * vx + vz * vz;
    const k = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2));
    const dx = x - ax - vx * k, dz = z - az - vz * k;
    const d2 = dx * dx + dz * dz;
    if (d2 < best) { best = d2; bt = (i + k) / (n - 1); }
  }
  return { d: Math.sqrt(best), t: bt };
}

export const RIVER_HALF_W = 0.72;
const carve = (d: number) => 0.42 * Math.exp(-(d * d) / 0.55);

// ---------- 压平垫 ----------
export interface Pad { x: number; z: number; r: number; y: number }
export const pads: Pad[] = [];
/** 登记一块平地（建筑、广场）。高度取该处的台地级数。 */
export function addPad(x: number, z: number, r: number): Pad {
  const pad = { x, z, r, y: levelsAt(x, z) + undulate(x, z) };
  pads.push(pad);
  return pad;
}

/** 未刻河床、未压平的地表 */
function rawY(x: number, z: number) {
  const k = Math.hypot(x, z) / rimR(Math.atan2(z, x));
  return levelsAt(x, z) + undulate(x, z) - 0.22 * ss(0.9, 1.0, k);
}

/** 溪面高度：顺着台地走，过坎处自然成跌水 */
export function waterY(x: number, z: number) {
  return rawY(x, z) - 0.16;
}

/** 地表高度（放任何东西之前先取它） */
export function topY(x: number, z: number) {
  let y = rawY(x, z);
  const { d } = riverDist(x, z);
  y -= carve(d);
  for (const p of pads) {
    const m = 1 - ss(p.r * 0.7, p.r, Math.hypot(x - p.x, z - p.z));
    if (m > 0) y = y + (p.y - y) * m;
  }
  return y;
}

/** 某处的坡度（0 平地 .. 1+ 陡坎） */
export function slopeAt(x: number, z: number) {
  const e = 0.25;
  const dx = topY(x + e, z) - topY(x - e, z), dz = topY(x, z + e) - topY(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

/** 起伏台地草坡：平处草色按台地分冷暖，陡坎露出暖土岩色，溪岸偏湿润的深绿 */
export function terraceGeometry(rings = 56, segs = 176): THREE.BufferGeometry {
  const pos: number[] = [], cols: number[] = [], idx: number[] = [];
  const grassLow = new THREE.Color('#8FB771'), grassMid = new THREE.Color('#98B573'), grassHigh = new THREE.Color('#86A86E');
  const knollC = new THREE.Color('#7E9F6A'), earth = new THREE.Color('#A08466'), rock = new THREE.Color('#8B7768');
  const bank = new THREE.Color('#5F8C5E'), bed = new THREE.Color('#5E7E78');
  const push = (x: number, z: number) => {
    const y = topY(x, z);
    pos.push(x, y, z);
    const lv = levelsAt(x, z) / LEVEL;
    const c = lv < 0.5 ? grassLow.clone().lerp(grassMid, lv * 2) : lv < 1.5 ? grassMid.clone().lerp(grassHigh, lv - 0.5) : grassHigh.clone().lerp(knollC, Math.min(1, lv - 1.5));
    const s = slopeAt(x, z);
    c.lerp(earth, ss(0.45, 0.95, s) * 0.75);
    c.lerp(rock, ss(1.0, 1.6, s) * 0.5);
    const { d } = riverDist(x, z);
    c.lerp(bank, ss(2.0, 0.9, d) * 0.55);
    c.lerp(bed, ss(0.9, 0.4, d));
    const g = 0.95 + 0.1 * Math.sin(x * 0.9 + z * 0.7) * Math.cos(z * 1.1 - x * 0.5);
    cols.push(c.r * g, c.g * g, c.b * g);
  };
  push(0, 0);
  for (let r = 1; r <= rings; r++) {
    const k = r / rings;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const rr = rimR(a) * k;
      push(Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
  for (let s = 0; s < segs; s++) idx.push(0, 1 + ((s + 1) % segs), 1 + s);
  for (let r = 1; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const i0 = 1 + (r - 1) * segs + s, i1 = 1 + (r - 1) * segs + ((s + 1) % segs);
      idx.push(i0, i1, i1 + segs, i0, i1 + segs, i0 + segs);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 13 层有收有放的岩阶剖面（突出的岩台与内凹阴影面）
const DEPTHS = [0, 0.05, 0.12, 0.21, 0.3, 0.4, 0.5, 0.6, 0.71, 0.81, 0.89, 0.95, 0.99];
const SHRINK = [1, 0.994, 0.968, 0.915, 0.935, 0.845, 0.875, 0.72, 0.55, 0.39, 0.23, 0.11, 0.03];

/** 阶梯状浮岛岩崖：顶部接草皮，中下层暖赭 → 岩灰 → 底尖冷紫 */
export function cliffGeometry(segs = 176): THREE.BufferGeometry {
  const pos: number[] = [], cols: number[] = [], idx: number[] = [];
  const strata = ['#8E6E52', '#A68362', '#8A6A56', '#776158', '#5F545E'].map((c) => new THREE.Color(c));
  const turf = new THREE.Color('#6F9A62'), moss = new THREE.Color('#6A8E5E');
  const ridge = (a: number, t: number) => {
    const fade = Math.sin(Math.min(1, t) * Math.PI);
    return 1 + (0.065 * Math.sin(a * 7 + 1.2) + 0.032 * Math.sin(a * 11 + t * 2.1) + 0.018 * Math.sin(a * 5 - t * 3.1)) * fade;
  };
  for (let r = 0; r < DEPTHS.length; r++) {
    const t = DEPTHS[r], shrink = SHRINK[r], prev = SHRINK[r - 1] ?? shrink;
    const ledge = shrink > prev + 0.004 ? 1.09 : 0.96;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const baseR = rimR(a);
      const rr = baseR * shrink * ridge(a, t);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const edgeTop = topY(Math.cos(a) * baseR, Math.sin(a) * baseR);
      const wob = r === 0 ? 0 : Math.sin(a * 4 + t * 3.5) * 0.3 * Math.sin(t * Math.PI);
      // 第二圈从岛沿高度平滑过渡下去（台地高的地方崖也更高）
      const y = r === 0 ? edgeTop - 0.01 : Math.min(edgeTop - 0.3, BOTTOM - CLIFF_DEPTH * t + wob + edgeTop * (1 - t) * 0.6);
      pos.push(x, y, z);
      const band = Math.min(strata.length - 1, t * (strata.length - 1));
      const i0 = Math.floor(band), i1 = Math.min(strata.length - 1, i0 + 1);
      const col = strata[i0].clone().lerp(strata[i1], band - i0);
      if (t < 0.08) col.lerp(turf, (1 - ss(0, 0.08, t)) * 0.68);
      col.lerp(moss, ss(0.05, 0.14, t) * (1 - ss(0.2, 0.3, t)) * 0.35);
      const g = ledge * (1 + 0.05 * Math.sin(a * 9 + t * 14));
      cols.push(col.r * g, col.g * g, col.b * g);
    }
  }
  const tip = pos.length / 3;
  pos.push(0, BOTTOM - CLIFF_DEPTH - 0.8, 0);
  cols.push(strata[4].r, strata[4].g, strata[4].b);
  for (let r = 0; r < DEPTHS.length - 1; r++) {
    const cur = r * segs, nxt = (r + 1) * segs;
    for (let s = 0; s < segs; s++) {
      const s1 = (s + 1) % segs;
      idx.push(cur + s, nxt + s1, nxt + s, cur + s, cur + s1, nxt + s1);
    }
  }
  const last = (DEPTHS.length - 1) * segs;
  for (let s = 0; s < segs; s++) idx.push(last + s, last + ((s + 1) % segs), tip);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
