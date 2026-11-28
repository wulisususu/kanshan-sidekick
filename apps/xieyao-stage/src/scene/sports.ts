/**
 * 看山运动公园（M4）：主岛东边一座宽敞平坦的运动副岛，木索桥连到主岛东北高台。
 *
 *   主体   水彩草地足球场：深浅割草条纹、白粉线（边线 / 中线 / 中圈 / 禁区 / 小禁区 / 角弧）、
 *          木球门 + 轻透球网、飘动角旗、场边替补长椅、无字木记分架
 *   夜场   四角 4 座暖光灯塔：暴雨、深夜自动点亮（光晕 + 草面暖光回弹 + 灯头发亮）
 *   预留   北侧连着一块平整红土空地（二期篮球半场 / 投壶 / 飞盘），地形骨架不用再动
 *
 * 只造场地，不管玩法：场地信息通过 Venue 交给 games/*（见 games/types.ts）。
 * 全部 PaintKit 合批；球网、灯头各单独一个网格（球网半透明、灯头亮度随天气变）。
 */
import * as THREE from 'three';
import type { GlowLayer } from '../painted/effects';
import type { Venue } from '../games/types';
import { PaintKit } from '../painted/kit';
import { CLS, registerWorldLamp, WORLD } from '../painted/materials';
import { PAL } from '../painted/palette';
import { addPaintedTree, addPineTree } from './foliage';
import { n3, roundRock } from './shapes';

/** 副岛中心（岛坐标）与草面高度 */
export const SPORTS_C = new THREE.Vector3(29, 1.0, -6);
const PITCH = { hx: 6.5, hz: 4.0 };

function lcg(seed: number) {
  let s = seed >>> 0 || 9;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// ---------- 岛体轮廓：两块圆角矩形的并（球场主体 + 北侧预留空地） ----------
function sdRoundRect(x: number, z: number, cx: number, cz: number, hx: number, hz: number, r: number) {
  const qx = Math.abs(x - cx) - (hx - r), qz = Math.abs(z - cz) - (hz - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}
const RESERVE = { x: 3.0, z: -8.1, hx: 3.6, hz: 3.3 };
function sdf(x: number, z: number) {
  const a = sdRoundRect(x, z, 0, 0, 9.0, 6.0, 2.8);
  const b = sdRoundRect(x, z, RESERVE.x, RESERVE.z, RESERVE.hx, RESERVE.hz, 1.9);
  // 两块之间抹一道圆角（smooth min），岛沿不出硬拐角
  const k = 1.4, h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25 + 0.22 * (n3(x * 0.35, z * 0.35, 4.2) - 0.5);
}
/** 从 O 出发沿角度 a 找岛沿（两块凸形的并对 O 是星形的） */
const O = new THREE.Vector2(3.0, -5.2);
function rimAt(a: number) {
  let lo = 0, hi = 18;
  const dx = Math.cos(a), dz = Math.sin(a);
  for (let i = 0; i < 28; i++) {
    const m = (lo + hi) / 2;
    if (sdf(O.x + dx * m, O.y + dz * m) < 0) lo = m; else hi = m;
  }
  return lo;
}

function isletGeometry(): { top: THREE.BufferGeometry; cliff: THREE.BufferGeometry } {
  const SEG = 168, NT = 9, NC = 11, DEPTH = 11.5;
  const rims = Array.from({ length: SEG }, (_, i) => rimAt((i / SEG) * Math.PI * 2));
  // 岛底尖朝着两块的质心收
  const G = new THREE.Vector2(1.0, -2.0);
  const grass = new THREE.Color('#7EA766'), turf = new THREE.Color('#8E6E52');
  const ochre = new THREE.Color('#A3815F'), deep = new THREE.Color('#6B5A63');

  const top = { pos: [O.x, 0, O.y] as number[], col: [grass.r, grass.g, grass.b] as number[], idx: [] as number[] };
  for (let j = 1; j <= NT; j++) {
    const f = 1 - Math.pow(1 - j / NT, 1.6);
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2, r = rims[i] * f;
      const x = O.x + Math.cos(a) * r, z = O.y + Math.sin(a) * r;
      // 岛沿圆一下（草皮卷边），里面全平
      const lip = j === NT ? -0.16 : j === NT - 1 ? -0.03 : 0;
      top.pos.push(x, lip, z);
      const c = grass.clone().multiplyScalar(0.94 + 0.12 * n3(x * 0.6, z * 0.6, 1.3));
      if (j === NT) c.lerp(turf, 0.35);
      top.col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < SEG; i++) top.idx.push(0, 1 + ((i + 1) % SEG), 1 + i);
  for (let j = 1; j < NT; j++) for (let i = 0; i < SEG; i++) {
    const a = 1 + (j - 1) * SEG + i, b = 1 + (j - 1) * SEG + ((i + 1) % SEG);
    top.idx.push(a, b, b + SEG, a, b + SEG, a + SEG);
  }

  const cl = { pos: [] as number[], col: [] as number[], idx: [] as number[] };
  for (let k = 0; k <= NC; k++) {
    const t = k / NC;
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const rx = O.x + Math.cos(a) * rims[i], rz = O.y + Math.sin(a) * rims[i];
      const n = n3(rx * 0.3, t * 3.0, rz * 0.3);
      // 先略微鼓出再收成倒锥
      const s = Math.pow(t, 1.15) * 0.93 - 0.12 * Math.sin(Math.PI * Math.min(1, t * 2.2)) * (1 - t);
      const x = rx + (G.x - rx) * s + (n - 0.5) * 0.9 * t;
      const z = rz + (G.y - rz) * s + (n - 0.5) * 0.9 * t;
      const y = -0.16 - DEPTH * Math.pow(t, 1.25) * (0.82 + 0.36 * n);
      cl.pos.push(x, y, z);
      const c = t < 0.08 ? turf.clone() : ochre.clone().lerp(deep, THREE.MathUtils.smoothstep(t, 0.05, 0.95));
      c.multiplyScalar(0.92 + 0.14 * n3(x * 1.1, y * 1.6, z * 1.1));
      cl.col.push(c.r, c.g, c.b);
    }
  }
  for (let k = 0; k < NC; k++) for (let i = 0; i < SEG; i++) {
    const a = k * SEG + i, b = k * SEG + ((i + 1) % SEG);
    cl.idx.push(a, a + SEG, b, b, a + SEG, b + SEG);
  }
  const mk = (o: { pos: number[]; col: number[]; idx: number[] }) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(o.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(o.col, 3));
    g.setIndex(o.idx);
    g.computeVertexNormals();
    return g;
  };
  return { top: mk(top), cliff: mk(cl) };
}

/** 球网：半透明的细网格（程序化线条，不描墨线，不进法线通道） */
function netMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uLightCol: WORLD.uLightCol, uLightK: WORLD.uLightK, uFogCol: WORLD.uFogCol, uLampCol: WORLD.uLampCol, uLampK: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uLightCol, uFogCol, uLampCol;
      uniform float uLightK, uLampK;
      varying vec2 vUv;
      void main() {
        // uv 以米为单位：每 0.16 米一格
        vec2 g = abs(fract(vUv / 0.16 - 0.5) - 0.5) / fwidth(vUv / 0.16);
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        float a = line * 0.55;
        if (a < 0.02) discard;
        vec3 col = vec3(0.96, 0.94, 0.88) * mix(vec3(1.0), uLightCol * uLightK, 0.5) + uLampCol * uLampK * 0.25;
        gl_FragColor = vec4(mix(col, uFogCol, 0.1), a);
      }
    `,
  });
}

export interface Facility {
  id: 'soccer' | 'court';
  name: string;
  tagline: string;
  /** 悬停提示第三行 */
  hint: string;
  /** 点选代理（不渲染） */
  pick: THREE.Object3D;
  /** 现在能不能玩（预留空地 = false，只出提示） */
  ready: boolean;
}

export interface SportsIslet {
  group: THREE.Group;
  venue: Venue;
  /** 副岛这头的桥头（岛坐标） */
  bridgeEnd: THREE.Vector3;
  /** 点选代理（不渲染）：悬停 / 点击运动副岛 */
  pick: THREE.Object3D[];
  /** 灯塔光晕（悬停时一起亮一点） */
  glows: THREE.Sprite[];
  /** 上岛自由漫游：旋转中心（整座副岛的中心）+ 初始机位 */
  orbit: { target: THREE.Vector3; pos: THREE.Vector3; minDistance: number; maxDistance: number };
  /** 岛上的设施：漫游时悬停出提示、点击进入（二期篮球场挂在预留空地上，先占好入口） */
  facilities: Facility[];
  update(t: number, dt: number): void;
}

export function buildSportsIslet(glows: GlowLayer, shadows: THREE.BufferGeometry[]): SportsIslet {
  const group = new THREE.Group();
  group.position.copy(SPORTS_C);
  const C = SPORTS_C;
  const kit = new PaintKit();
  const rnd = lcg(4242);
  const W = (x: number, y: number, z: number) => new THREE.Vector3(C.x + x, C.y + y, C.z + z);

  // ---- 岛体 ----
  const { top, cliff } = isletGeometry();
  kit.add(top, '#FFFFFF', [0, 0, 0], { cls: CLS.fill, keepColors: true, grainKind: 3, pigment: 0.9 });
  kit.add(cliff, '#FFFFFF', [0, 0, 0], { cls: CLS.fill, keepColors: true, grainKind: 2, pigment: 1.1 });
  // 崖面嵌几块圆石
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + rnd() * 0.3, t = 0.12 + rnd() * 0.25;
    // 贴着崖面往里收（跟崖面同样的收分），只露出一半
    const r = rimAt(a) * (1 - t * 0.9) - 0.35;
    const x = O.x + Math.cos(a) * r + (1.0 - (O.x + Math.cos(a) * r)) * t * 0.6, z = O.y + Math.sin(a) * r + (-2.0 - (O.y + Math.sin(a) * r)) * t * 0.6;
    kit.add(roundRock(0.38 + rnd() * 0.32, i * 2.9 + 3, ['#9C7B5E', '#826758', '#735D5B'][i % 3]), '#FFFFFF', [x, -0.6 - 11.5 * Math.pow(t, 1.25) * 0.8, z], {
      cls: CLS.fill, keepColors: true, grainKind: 2, scale: [1, 1.3 + rnd() * 0.5, 1], rot: [0, -a, 0],
    });
  }

  // ---- 草坪：十道深浅割草纹（每道一块，PaintKit 自带的浓淡微差正好像割草机来回的方向） ----
  // 一整张草皮网格：条纹交界处留 0.3 米的过渡（顶点色插值），不出硬边——硬边会被水彩晕边描成一道道墨线
  {
    const STRIPES = 10, W0 = PITCH.hx * 2 + 0.8, SW = W0 / STRIPES, D0 = PITCH.hz * 2 + 0.8, BAND = 0.15;
    const xs: { x: number; i: number }[] = [];
    for (let i = 0; i < STRIPES; i++) {
      const a = -W0 / 2 + SW * i, b = a + SW;
      xs.push({ x: i === 0 ? a : a + BAND, i }, { x: i === STRIPES - 1 ? b : b - BAND, i });
    }
    const light = new THREE.Color('#8BBA68'), dark = new THREE.Color('#689852');
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const NZ = 6;
    xs.forEach(({ x, i }, k) => {
      for (let j = 0; j <= NZ; j++) {
        const z = -D0 / 2 + (D0 * j) / NZ;
        pos.push(x, 0.012, z);
        const c = (i % 2 ? dark : light).clone().multiplyScalar(0.97 + 0.06 * n3(x * 0.4, z * 0.4, 7.7));
        col.push(c.r, c.g, c.b);
      }
      if (k > 0) for (let j = 0; j < NZ; j++) {
        const a = (k - 1) * (NZ + 1) + j, b = k * (NZ + 1) + j;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    });
    const turf = new THREE.BufferGeometry();
    turf.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    turf.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    turf.setIndex(idx);
    turf.computeVertexNormals();
    kit.add(turf, '#FFFFFF', [0, 0, 0], { cls: CLS.fill, grainKind: 3, keepColors: true, pigment: 0.8 });
  }

  // ---- 白粉线（不描墨线，奶油白，不是纯白） ----
  const LINE = '#EAEBD8', LW = 0.085, LY = 0.019;
  const line = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    kit.add(new THREE.PlaneGeometry(len + LW, LW), LINE, [(x0 + x1) / 2, LY, (z0 + z1) / 2], {
      cls: CLS.fill, rot: [-Math.PI / 2, 0, -Math.atan2(z1 - z0, x1 - x0)], vary: 0.04, pigment: 0.4, emissive: 0.6, emissiveColor: '#F1EEDC',
    });
  };
  const arc = (x: number, z: number, r: number, a0 = 0, a1 = Math.PI * 2) => {
    kit.add(new THREE.RingGeometry(r - LW / 2, r + LW / 2, 40, 1, a0, a1 - a0), LINE, [x, LY, z], { cls: CLS.fill, rot: [-Math.PI / 2, 0, 0], vary: 0.04, pigment: 0.4, emissive: 0.6, emissiveColor: '#F1EEDC' });
  };
  const { hx, hz } = PITCH;
  line(-hx, -hz, hx, -hz); line(-hx, hz, hx, hz); line(-hx, -hz, -hx, hz); line(hx, -hz, hx, hz);
  line(0, -hz, 0, hz);
  arc(0, 0, 1.3);
  kit.add(new THREE.CircleGeometry(0.09, 12), LINE, [0, LY, 0], { cls: CLS.fill, rot: [-Math.PI / 2, 0, 0], vary: 0.04, pigment: 0.4, emissive: 0.6, emissiveColor: '#F1EEDC' });
  for (const s of [-1, 1]) {
    const gx = s * hx;
    // 禁区、小禁区、点球点、禁区弧
    line(gx, -2.3, gx - s * 2.2, -2.3); line(gx, 2.3, gx - s * 2.2, 2.3); line(gx - s * 2.2, -2.3, gx - s * 2.2, 2.3);
    line(gx, -1.25, gx - s * 0.75, -1.25); line(gx, 1.25, gx - s * 0.75, 1.25); line(gx - s * 0.75, -1.25, gx - s * 0.75, 1.25);
    kit.add(new THREE.CircleGeometry(0.07, 10), LINE, [gx - s * 1.6, LY, 0], { cls: CLS.fill, rot: [-Math.PI / 2, 0, 0], vary: 0.04, pigment: 0.4, emissive: 0.6, emissiveColor: '#F1EEDC' });
    // 禁区弧（只画禁区线外的那段）。RingGeometry 的角 a 平放后对应 (cos a, -sin a)
    const half = Math.acos(0.6 / 1.05);
    const a0 = s > 0 ? Math.PI - half : -half;
    arc(gx - s * 1.6, 0, 1.05, a0, a0 + half * 2);
    for (const zs of [-1, 1]) {
      // 角弧：四分之一圆，朝场内
      const base = s > 0 ? (zs > 0 ? Math.PI / 2 : Math.PI) : (zs > 0 ? 0 : -Math.PI / 2);
      arc(gx, zs * hz, 0.4, base, base + Math.PI / 2);
    }
  }

  // ---- 球门：原木门框 + 后撑 + 轻透球网 ----
  const GW = 1.55, GH = 1.3, GD = 0.85, POST = '#B98F62';
  const netPos: number[] = [], netUv: number[] = [];
  /** 球网面：顶点按扇形三角化，uv 用"米"（网格线按 0.16 米一格） */
  const netPoly = (pts: THREE.Vector3[], uvOf: (p: THREE.Vector3) => [number, number]) => {
    for (let i = 1; i < pts.length - 1; i++) for (const p of [pts[0], pts[i], pts[i + 1]]) { netPos.push(p.x, p.y, p.z); netUv.push(...uvOf(p)); }
  };
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const goals: THREE.Vector3[] = [];
  for (const s of [-1, 1]) {
    const gx = s * hx, bx = gx + s * GD * 0.45, ex = gx + s * GD;
    goals.push(W(gx, 0, 0));
    for (const z of [-GW, GW]) {
      kit.cyl(0.055, 0.06, GH, 8, POST, [gx, GH / 2, z], { cls: CLS.wash, grainKind: 1 });
      // 侧后撑：门柱顶 → 往后 → 斜落到地
      kit.tube([[gx, GH, z], [bx, GH - 0.02, z], [ex, 0.03, z]], 0.028, POST, { cls: CLS.detail }, 5);
      kit.tube([[gx, 0.03, z], [ex, 0.03, z]], 0.028, POST, { cls: CLS.detail }, 5);
    }
    kit.cyl(0.055, 0.055, GW * 2 + 0.1, 8, POST, [gx, GH, 0], { cls: CLS.wash, grainKind: 1, rot: [Math.PI / 2, 0, 0] });
    kit.tube([[ex, 0.03, -GW], [ex, 0.03, GW]], 0.028, POST, { cls: CLS.detail }, 5);
    kit.tube([[bx, GH - 0.02, -GW], [bx, GH - 0.02, GW]], 0.024, POST, { cls: CLS.detail }, 5);
    // 球网：顶面、斜背面、两侧
    netPoly([V(gx, GH, -GW), V(gx, GH, GW), V(bx, GH, GW), V(bx, GH, -GW)], (p) => [p.z, Math.abs(p.x - gx)]);
    const slant = Math.hypot(ex - bx, GH);
    netPoly([V(bx, GH, -GW), V(bx, GH, GW), V(ex, 0, GW), V(ex, 0, -GW)], (p) => [p.z, (1 - p.y / GH) * slant]);
    for (const z of [-GW, GW]) netPoly([V(gx, 0, z), V(ex, 0, z), V(bx, GH, z), V(gx, GH, z)], (p) => [Math.abs(p.x - gx), p.y]);
  }

  // ---- 角旗：细杆 + 三角旗（旗面随风） ----
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * hx, z = sz * hz;
    kit.cyl(0.025, 0.03, 1.15, 6, '#E8DFC9', [x, 0.575, z], { cls: CLS.detail });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.13, 0, 0, 0.83, 0, -sx * 0.42, 0.99, 0.02], 3));
    tri.computeVertexNormals();
    kit.add(tri, sx * sz > 0 ? PAL.rose : PAL.ochre, [x, 0, z], { cls: CLS.detail, sway: 0.9, doubleSide: true });
  }

  // ---- 场边：替补长椅（远侧边线外，背对岛沿）、无字木记分架 ----
  const benchZ = -hz - 0.95;
  for (const bx of [-2.4, -0.6]) {
    kit.box(1.5, 0.07, 0.4, '#A27954', [bx, 0.46, benchZ], { cls: CLS.detail, grainKind: 1 });
    kit.box(1.5, 0.32, 0.06, '#8E6848', [bx, 0.74, benchZ - 0.2], { cls: CLS.detail, grainKind: 1, rot: [-0.12, 0, 0] });
    for (const lx of [-0.65, 0.65]) kit.box(0.07, 0.46, 0.36, '#6E5240', [bx + lx, 0.23, benchZ], { cls: CLS.detail });
  }
  // 长椅上的毛巾、水壶（小生活气）
  kit.box(0.34, 0.03, 0.3, PAL.teal, [-2.7, 0.51, benchZ + 0.02], { cls: CLS.detail, rot: [0, 0.2, 0] });
  kit.cyl(0.06, 0.06, 0.22, 8, '#C9603F', [-0.2, 0.6, benchZ + 0.05], { cls: CLS.detail });
  // 遮雨小棚
  kit.box(4.4, 0.08, 1.3, '#5A6884', [-1.5, 1.62, benchZ - 0.1], { cls: CLS.wash, rot: [0.16, 0, 0], grainKind: 1 });
  for (const px of [-3.6, 0.6]) kit.cyl(0.05, 0.05, 1.62, 6, '#6E5240', [px, 0.81, benchZ - 0.62], { cls: CLS.detail });
  // 记分架：A 字木架 + 两块空白石板 + 两串无字翻牌（只有颜色，没有数字）
  const sbx = 2.6, sbz = -hz - 1.0;
  for (const lx of [-0.75, 0.75]) {
    kit.box(0.08, 1.7, 0.08, '#7A5B47', [sbx + lx, 0.85, sbz], { cls: CLS.detail, rot: [0.1, 0, 0] });
    kit.box(0.08, 1.7, 0.08, '#7A5B47', [sbx + lx, 0.85, sbz - 0.3], { cls: CLS.detail, rot: [-0.1, 0, 0] });
  }
  kit.box(1.7, 0.08, 0.12, '#7A5B47', [sbx, 1.62, sbz - 0.15], { cls: CLS.detail });
  for (const lx of [-0.38, 0.38]) {
    kit.box(0.62, 0.62, 0.05, '#3F5A52', [sbx + lx, 1.1, sbz + 0.06], { cls: CLS.wash, rot: [0.1, 0, 0] });
    kit.box(0.42, 0.3, 0.03, lx < 0 ? PAL.cream : PAL.ochre, [sbx + lx, 1.1, sbz + 0.11], { cls: CLS.detail, rot: [0.1, 0, 0] });
  }

  // ---- 四座夜场灯塔：灯杆 + 横担 + 朝场心倾斜的灯头 ----
  const flood: { head: THREE.Vector3; lamp: number }[] = [];
  const headKit = new PaintKit();
  const towerGlows: THREE.Sprite[] = [];
  const TH = 5.4;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (hx + 0.9), z = sz * (hz + 0.78);
    kit.cyl(0.07, 0.13, TH, 7, '#5E6478', [x, TH / 2, z], { cls: CLS.wash });
    kit.cyl(0.32, 0.4, 0.2, 8, '#8A8074', [x, 0.1, z], { cls: CLS.wash });
    // 爬梯
    for (let k = 0; k < 9; k++) kit.box(0.24, 0.025, 0.025, '#4E5466', [x, 0.7 + k * 0.5, z], { cls: CLS.detail, rot: [0, Math.atan2(-z, -x) + Math.PI / 2, 0] });
    const yaw = Math.atan2(-x, -z); // 朝场心
    const hy = TH + 0.35;
    kit.box(1.3, 0.08, 0.08, '#4E5466', [x, TH + 0.02, z], { cls: CLS.detail, rot: [0, yaw + Math.PI / 2, 0] });
    kit.box(1.25, 0.62, 0.28, '#4A4E60', [x, hy, z], { cls: CLS.wash, rot: [0.35, yaw, 0], flat: true });
    // 灯头发光面（2×3 盏），朝场心、略向下
    const face = new THREE.Vector3(0, 0, 0.16).applyEuler(new THREE.Euler(0.35, yaw, 0, 'YXZ'));
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
      const off = new THREE.Vector3((c - 1) * 0.36, (r - 0.5) * 0.26, 0).applyEuler(new THREE.Euler(0.35, yaw, 0, 'YXZ'));
      headKit.box(0.28, 0.2, 0.04, '#FFE6A8', [x + face.x + off.x, hy + face.y + off.y, z + face.z + off.z], { cls: CLS.bare, rot: [0.35, yaw, 0] });
    }
    const head = W(x + face.x * 3, hy - 0.2, z + face.z * 3);
    towerGlows.push(glows.add(W(x + face.x * 1.6, hy, z + face.z * 1.6), 2.3, '#FFD9A0', 0, 0));
    flood.push({ head, lamp: registerWorldLamp(head, 0) });
  }

  // ---- 北侧预留空地：平整红土 + 木边框 + 一摞锥桶和木箱（二期篮球半场等） ----
  const R0 = RESERVE;
  const PAD = { x: R0.x, z: R0.z + 0.2, hx: 2.6, hz: 2.2 };
  kit.box(PAD.hx * 2, 0.06, PAD.hz * 2, '#C98A66', [PAD.x, 0.03, PAD.z], { cls: CLS.fill, grainKind: 2, vary: 0.05, pigment: 0.9 });
  for (const s of [-1, 1]) {
    kit.box(PAD.hx * 2 + 0.2, 0.12, 0.12, '#8E6848', [PAD.x, 0.06, PAD.z + s * (PAD.hz + 0.06)], { cls: CLS.detail, grainKind: 1 });
    kit.box(0.12, 0.12, PAD.hz * 2, '#8E6848', [PAD.x + s * (PAD.hx + 0.06), 0.06, PAD.z], { cls: CLS.detail, grainKind: 1 });
  }
  for (let k = 0; k < 3; k++) kit.cone(0.13, 0.32, 8, PAL.clay, [PAD.x + PAD.hx - 0.4, 0.22 + k * 0.07, PAD.z - PAD.hz + 0.45], { cls: CLS.detail });
  kit.box(0.5, 0.42, 0.5, '#A27954', [PAD.x - PAD.hx + 0.5, 0.27, PAD.z - PAD.hz + 0.55], { cls: CLS.detail, grainKind: 1, rot: [0, 0.3, 0] });

  // ---- 球场到桥头的踏石 + 岛沿几棵树（不挡观赛机位：只种在远侧和两端外） ----
  const bridgeLocal = new THREE.Vector2(-8.7, -1.4);
  for (let k = 0; k < 6; k++) {
    const t = (k + 0.5) / 6;
    const x = bridgeLocal.x + (-hx - 0.4 - bridgeLocal.x) * t, z = bridgeLocal.y + (-1.0 - bridgeLocal.y) * t;
    kit.cyl(0.28, 0.32, 0.06, 8, '#E5D7BC', [x, 0.04, z], { cls: CLS.detail, scale: [1.1, 1, 0.8], rot: [0, k, 0], vary: 0.09 });
  }
  const trees: [number, number, 'pine' | 'broad'][] = [[-7.6, -4.6, 'pine'], [7.4, -4.2, 'pine'], [7.9, 3.4, 'broad'], [-0.6, -10.0, 'pine'], [6.8, -9.4, 'broad'], [-1.8, -7.6, 'broad'], [-7.4, 4.0, 'broad']];
  const sh: THREE.BufferGeometry[] = [];
  trees.forEach(([x, z, k], i) => {
    if (sdf(x, z) > -0.8) return;
    if (k === 'pine') addPineTree(kit, sh, x, 0, z, 900 + i, 0.9);
    else addPaintedTree(kit, sh, x, 0, z, 920 + i, 0.9);
  });
  // 树影转回岛坐标，和主岛的树影合成一张
  for (const g of sh) shadows.push(g.applyMatrix4(new THREE.Matrix4().makeTranslation(C.x, C.y, C.z)));
  kit.finish(group);
  const heads = headKit.finish();
  group.add(heads);
  const headMats: THREE.ShaderMaterial[] = [];
  heads.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined; if (m?.uniforms?.uEmissive) headMats.push(m); });

  const netGeo = new THREE.BufferGeometry();
  netGeo.setAttribute('position', new THREE.Float32BufferAttribute(netPos, 3));
  netGeo.setAttribute('uv', new THREE.Float32BufferAttribute(netUv, 2));
  const net = new THREE.Mesh(netGeo, netMaterial());
  // 夜场光池：四座灯塔打在草面上的暖光（加法叠一层淡淡的暖色水彩罩染，灯灭时完全透明）
  const poolMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uK: { value: 0 }, uLampCol: WORLD.uLampCol, uTowers: { value: flood.map((f) => new THREE.Vector2(f.head.x - C.x, f.head.z - C.z)) } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = position.xz; gl_Position = projectionMatrix * viewMatrix * w; }
    `,
    fragmentShader: /* glsl */ `
      uniform float uK;
      uniform vec3 uLampCol;
      uniform vec2 uTowers[4];
      varying vec2 vP;
      void main() {
        float l = 0.0;
        for (int i = 0; i < 4; i++) {
          // 每盏灯在它和场心之间投下一团椭圆光
          vec2 c = uTowers[i] * 0.55;
          vec2 d = (vP - c) / vec2(5.2, 3.6);
          l += exp(-dot(d, d) * 1.6);
        }
        l += 0.55 * exp(-dot(vP / vec2(7.0, 4.6), vP / vec2(7.0, 4.6)) * 2.0);
        float edge = smoothstep(0.0, 1.2, -max(abs(vP.x) - 8.6, abs(vP.y) - 5.6));
        gl_FragColor = vec4(uLampCol * min(l, 1.4) * uK * 0.1 * edge, 1.0);
      }
    `,
  });
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(18, 12).rotateX(-Math.PI / 2), poolMat);
  pool.position.y = 0.04;
  pool.renderOrder = 1;
  group.add(pool);
  net.renderOrder = 3;
  group.add(net);

  // ---- 点选代理：覆盖整个岛面的扁盒（不渲染，只给射线用） ----
  const pickMesh = new THREE.Mesh(new THREE.BoxGeometry(18, 3.2, 12), new THREE.MeshBasicMaterial({ visible: false }));
  pickMesh.position.set(C.x, C.y + 1.2, C.z - 1.0);
  pickMesh.updateMatrixWorld();
  const pickReserve = new THREE.Mesh(new THREE.BoxGeometry(8, 3, 8), new THREE.MeshBasicMaterial({ visible: false }));
  pickReserve.position.set(C.x + RESERVE.x, C.y + 1, C.z + RESERVE.z);
  pickReserve.updateMatrixWorld();
  // 漫游时的设施点选：足球场（白线 + 球门网兜）、红土预留空地
  const pickPitch = new THREE.Mesh(new THREE.BoxGeometry(hx * 2 + 2.0, 2.6, hz * 2 + 1.2), new THREE.MeshBasicMaterial({ visible: false }));
  pickPitch.position.set(C.x, C.y + 1.1, C.z);
  pickPitch.updateMatrixWorld();
  const facilities: Facility[] = [
    { id: 'soccer', name: '草地足球场', tagline: '看山足球颠球：完美 / 刚好 / 擦边救球', hint: '点一下 · 坐到观赛席开踢', pick: pickPitch, ready: true },
    { id: 'court', name: '红土空地', tagline: '二期在这里铺一块篮球半场', hint: '敬请期待', pick: pickReserve, ready: false },
  ];

  // ---- 灯塔开关：暴雨、深夜自动点亮 ----
  let lampK = 0, flashK = 0;
  const lampIdx = flood.map((f) => f.lamp).filter((i) => i >= 0);
  const venue: Venue = {
    center: W(0, 0, 0),
    axisX: new THREE.Vector3(1, 0, 0),
    axisZ: new THREE.Vector3(0, 0, 1),
    half: new THREE.Vector2(hx, hz),
    groundY: C.y + 0.012,
    goals,
    // 观赛方向：从南侧略偏西、抬高看过去（背景是雪山）；main.ts 按画幅把整片球场 + 漏球范围装进画面再定距离
    shot: { pos: W(-2.0, 9.0, 14.6), target: W(0, 0.55, 0) },
    lampK: () => lampK,
    flash: (k = 1) => { flashK = Math.max(flashK, k); },
    slots: { court: { center: W(PAD.x, 0, PAD.z), half: new THREE.Vector2(PAD.hx, PAD.hz) } },
  };

  return {
    group,
    venue,
    bridgeEnd: W(bridgeLocal.x, -0.04, bridgeLocal.y),
    pick: [pickMesh, pickReserve],
    glows: towerGlows,
    // 整座副岛（球场 + 北边红土空地）的中心；初始从西南看过来，主岛在左后方
    orbit: { target: W(0.8, 0.9, -2.6), pos: W(-9.5, 15.0, 23.0), minDistance: 9, maxDistance: 46 },
    facilities,
    update(t: number, dt: number) {
      const want = THREE.MathUtils.clamp(Math.max((WORLD.uRain.value - 0.55) / 0.35, WORLD.uStars.value), 0, 1);
      lampK += (want - lampK) * Math.min(1, dt * 1.6);
      flashK = Math.max(0, flashK - dt * 2.2);
      const k = Math.min(1.35, lampK + flashK * (0.4 + lampK * 0.6));
      for (const m of headMats) m.uniforms.uEmissive.value = 0.12 + 0.88 * Math.min(1, k);
      for (const i of lampIdx) WORLD.uLamps.value[i].w = 11 * k;
      poolMat.uniforms.uK.value = k;
      for (const g of towerGlows) glows.setBase(g, 0.9 * k);
      ((net.material as THREE.ShaderMaterial).uniforms.uLampK.value = k);
      void t;
    },
  };
}
