/**
 * 看山运动公园（M4 → M6 扩建）：主岛东边一座开阔舒展的「水彩浮空运动公园」，木索桥连到主岛东北高台。
 *
 *   南区   水彩草地足球场：深浅割草条纹、白粉线、原木球门 + 会被打进的球真正撞鼓的球网、飘动角旗、
 *          替补长椅 + 遮雨棚、无字木记分架；东端球门后一座三级阶梯木看台
 *   北区   独立宽敞的红土篮球半场：暖赭红土、白粉三分弧 / 罚球区 / 罚球圈、复古木篮板（涂装框线）、
 *          橙红篮筐 + 会抖的程序化篮网、放满篮球的木推车、场边长椅
 *   公园   环岛石板慢跑步道、遮阳休憩凉棚、西北成片防风松林、几处柔和草坡；东南角留一片自然草地（远期拓展）
 *   夜场   足球场四角 4 座 + 篮球场 2 座暖光灯塔：暴雨、深夜全园亮灯（光晕 + 地面暖光回弹 + 灯头发亮）
 *
 * 只造场地，不管玩法：足球场通过 Venue、篮球场通过 CourtVenue 交给 games/*（见 games/types.ts）。
 * 全部 PaintKit 合批；球网、篮网、灯头、光池各单独一个网格（半透明 / 会动 / 亮度随天气变）。
 */
import * as THREE from 'three';
import type { GlowLayer } from '../painted/effects';
import type { CourtVenue, Venue } from '../games/types';
import { PaintKit } from '../painted/kit';
import { CLS, registerWorldLamp, WORLD } from '../painted/materials';
import { PAL } from '../painted/palette';
import { addPaintedTree, addPineTree } from './foliage';
import { n3, roundRock } from './shapes';

/** 公园原点（岛坐标）与草面高度：足球场场心就在这里 */
export const SPORTS_C = new THREE.Vector3(29, 1.0, -6);
const PITCH = { hx: 6.5, hz: 4.0 };
/** 红土篮球半场（公园局部坐标）：篮筐在北端（-z） */
const COURT = { x: 2.0, z: -13.6, hx: 4.6, hz: 3.8 };
const RIM_H = 2.45, RIM_R = 0.24, RIM_TUBE = 0.022;
const BASE_Z = COURT.z - COURT.hz;            // 底线
const RIM_Z = BASE_Z + 1.05;                  // 圈心
const BOARD_Z = RIM_Z - RIM_R - 0.16;         // 篮板面
/** 遮阳凉棚（公园局部坐标）：篮球场西南角外侧——在所有投篮机位的视线走廊之外（底角 / 45° 机位都往场里偏，见 hoopShot camDir） */
const PAV = { x: COURT.x - COURT.hx - 3.2, z: COURT.z + 3.0 };

function lcg(seed: number) {
  let s = seed >>> 0 || 9;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// ---------- 岛体轮廓：两块圆角矩形的平滑并（南：足球场区；北：篮球场区） ----------
function sdRoundRect(x: number, z: number, cx: number, cz: number, hx: number, hz: number, r: number) {
  const qx = Math.abs(x - cx) - (hx - r), qz = Math.abs(z - cz) - (hz - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}
const ZONE_A = { x: 0.2, z: 0.0, hx: 10.6, hz: 7.2, r: 3.2 };
const ZONE_B = { x: 2.0, z: -12.6, hx: 9.4, hz: 6.9, r: 3.0 };
function sdf(x: number, z: number) {
  const a = sdRoundRect(x, z, ZONE_A.x, ZONE_A.z, ZONE_A.hx, ZONE_A.hz, ZONE_A.r);
  const b = sdRoundRect(x, z, ZONE_B.x, ZONE_B.z, ZONE_B.hx, ZONE_B.hz, ZONE_B.r);
  const k = 2.2, h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25 + 0.3 * (n3(x * 0.3, z * 0.3, 4.2) - 0.5);
}
/** 从 O 出发沿角度 a 找岛沿（O 在两块的重叠带里，两块凸形的并对 O 是星形的） */
const O = new THREE.Vector2(1.2, -6.4);
function rimAt(a: number) {
  let lo = 0, hi = 26;
  const dx = Math.cos(a), dz = Math.sin(a);
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (sdf(O.x + dx * m, O.y + dz * m) < 0) lo = m; else hi = m;
  }
  return lo;
}

function isletGeometry(): { top: THREE.BufferGeometry; cliff: THREE.BufferGeometry } {
  const SEG = 220, NT = 11, NC = 12, DEPTH = 13.5;
  const rims = Array.from({ length: SEG }, (_, i) => rimAt((i / SEG) * Math.PI * 2));
  const G = new THREE.Vector2(1.0, -6.0);
  const grass = new THREE.Color('#7EA766'), turf = new THREE.Color('#8E6E52');
  const ochre = new THREE.Color('#A3815F'), deep = new THREE.Color('#6B5A63');

  const top = { pos: [O.x, 0, O.y] as number[], col: [grass.r, grass.g, grass.b] as number[], idx: [] as number[] };
  for (let j = 1; j <= NT; j++) {
    const f = 1 - Math.pow(1 - j / NT, 1.6);
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2, r = rims[i] * f;
      const x = O.x + Math.cos(a) * r, z = O.y + Math.sin(a) * r;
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
      const s = Math.pow(t, 1.15) * 0.93 - 0.12 * Math.sin(Math.PI * Math.min(1, t * 2.2)) * (1 - t);
      const x = rx + (G.x - rx) * s + (n - 0.5) * 1.1 * t;
      const z = rz + (G.y - rz) * s + (n - 0.5) * 1.1 * t;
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

/**
 * 足球网：半透明细网格（程序化线条，不描墨线），细分成小格，球打进来时在撞网点鼓起、阻尼抖几下。
 * aOut = 这块网"往外"的方向（鼓起的方向）。
 */
function netMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uLightCol: WORLD.uLightCol, uLightK: WORLD.uLightK, uFogCol: WORLD.uFogCol, uLampCol: WORLD.uLampCol, uLampK: { value: 0 },
      uTime: WORLD.uTime, uHit: { value: new THREE.Vector4(0, 0, 0, 0) }, uHitT: { value: -99 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOut;
      uniform vec4 uHit; // xyz = 撞网点（公园局部坐标），w = 力度
      uniform float uHitT, uTime;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float t = uTime - uHitT;
        if (t >= 0.0 && t < 2.5 && uHit.w > 0.0) {
          float d = distance(p, uHit.xyz);
          float fall = exp(-d * d / 0.32);
          // 先猛地鼓出去，再阻尼回弹抖几下
          float wave = (1.0 - exp(-t * 40.0)) * exp(-t * 2.6) * cos(t * 15.0);
          p += aOut * fall * wave * uHit.w * 0.42;
        }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uLightCol, uFogCol, uLampCol;
      uniform float uLightK, uLampK;
      varying vec2 vUv;
      void main() {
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

/** 篮网：一段收口的网筒（菱形网格），进球时往下一拉、左右晃，空心入网晃得最欢 */
function hoopNet(): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial } {
  const SEG = 18, RINGS = 7, H = 0.42;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= RINGS; j++) {
    const t = j / RINGS;
    const r = RIM_R * (1 - 0.38 * t);
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      pos.push(Math.cos(a) * r, -H * t, Math.sin(a) * r);
      uv.push(i / SEG, t);
    }
  }
  for (let j = 0; j < RINGS; j++) for (let i = 0; i < SEG; i++) {
    const a = j * (SEG + 1) + i, b = a + SEG + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: WORLD.uTime, uKickT: { value: -99 }, uKick: { value: 0 }, uLightCol: WORLD.uLightCol, uLightK: WORLD.uLightK, uLampCol: WORLD.uLampCol, uLampK: { value: 0 }, uWind: WORLD.uWind },
    vertexShader: /* glsl */ `
      uniform float uTime, uKickT, uKick, uWind;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float depth = uv.y;                       // 0 = 挂在圈上，1 = 网底
        float t = uTime - uKickT;
        float k = (t >= 0.0 && t < 3.0) ? uKick * exp(-t * 2.2) : 0.0;
        // 刷网：网身先被球往下拽长、收口，再左右甩着回弹
        p.y -= depth * k * 0.22 * (1.0 - exp(-t * 30.0)) * (0.6 + 0.4 * cos(t * 11.0));
        p.xz *= 1.0 - depth * k * 0.25 * sin(t * 9.0);
        p.x += depth * depth * (k * 0.09 * sin(t * 13.0 + 1.0) + 0.02 * uWind * sin(uTime * 2.3));
        p.z += depth * depth * k * 0.07 * cos(t * 12.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uLightCol, uLampCol;
      uniform float uLightK, uLampK;
      varying vec2 vUv;
      void main() {
        // 菱形网：两组斜线
        vec2 q = vec2(vUv.x * 18.0 + vUv.y * 3.5, vUv.x * 18.0 - vUv.y * 3.5);
        vec2 g = abs(fract(q) - 0.5) / fwidth(q);
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        float a = line * 0.7 * (1.0 - 0.35 * vUv.y);
        if (a < 0.03) discard;
        vec3 col = vec3(0.97, 0.95, 0.9) * mix(vec3(1.0), uLightCol * uLightK, 0.5) + uLampCol * uLampK * 0.25;
        gl_FragColor = vec4(col, a);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3;
  return { mesh, mat };
}

export interface Facility {
  id: 'soccer' | 'court';
  name: string;
  tagline: string;
  /** 悬停提示第三行 */
  hint: string;
  /** 点选代理（不渲染） */
  pick: THREE.Object3D;
  /** 现在能不能玩 */
  ready: boolean;
}

export interface SportsIslet {
  group: THREE.Group;
  venue: Venue;
  court: CourtVenue;
  /** 公园这头的桥头（岛坐标） */
  bridgeEnd: THREE.Vector3;
  /** 点选代理（不渲染）：悬停 / 点击运动公园 */
  pick: THREE.Object3D[];
  /** 灯塔光晕（悬停时一起亮一点） */
  glows: THREE.Sprite[];
  /** 上岛自由漫游：旋转中心（整座公园的中心）+ 初始机位 */
  orbit: { target: THREE.Vector3; pos: THREE.Vector3; minDistance: number; maxDistance: number };
  /** 园里的设施：漫游时悬停出提示、点击进入 */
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
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2 + rnd() * 0.3, t = 0.12 + rnd() * 0.25;
    const r = rimAt(a) * (1 - t * 0.9) - 0.35;
    const bx = O.x + Math.cos(a) * r, bz = O.y + Math.sin(a) * r;
    const x = bx + (1.0 - bx) * t * 0.6, z = bz + (-6.0 - bz) * t * 0.6;
    kit.add(roundRock(0.4 + rnd() * 0.35, i * 2.9 + 3, ['#9C7B5E', '#826758', '#735D5B'][i % 3]), '#FFFFFF', [x, -0.6 - 13.5 * Math.pow(t, 1.25) * 0.8, z], {
      cls: CLS.fill, keepColors: true, grainKind: 2, scale: [1, 1.3 + rnd() * 0.5, 1], rot: [0, -a, 0],
    });
  }

  // ---- 草坪：一整张草皮，十道深浅割草纹，交界留顶点色过渡（不出硬边） ----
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

  // ---- 白粉线（不描墨线，奶油白，不是纯白）----
  const LINE = '#EAEBD8', LW = 0.085, LY = 0.019;
  const lineOpts = { cls: CLS.fill, vary: 0.04, pigment: 0.4, emissive: 0.6, emissiveColor: '#F1EEDC' } as const;
  const line = (x0: number, z0: number, x1: number, z1: number, y = LY) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    kit.add(new THREE.PlaneGeometry(len + LW, LW), LINE, [(x0 + x1) / 2, y, (z0 + z1) / 2], { ...lineOpts, rot: [-Math.PI / 2, 0, -Math.atan2(z1 - z0, x1 - x0)] });
  };
  const arc = (x: number, z: number, r: number, a0 = 0, a1 = Math.PI * 2, y = LY) => {
    kit.add(new THREE.RingGeometry(r - LW / 2, r + LW / 2, 48, 1, a0, a1 - a0), LINE, [x, y, z], { ...lineOpts, rot: [-Math.PI / 2, 0, 0] });
  };
  const dot = (x: number, z: number, r: number, y = LY) => kit.add(new THREE.CircleGeometry(r, 12), LINE, [x, y, z], { ...lineOpts, rot: [-Math.PI / 2, 0, 0] });
  const { hx, hz } = PITCH;
  line(-hx, -hz, hx, -hz); line(-hx, hz, hx, hz); line(-hx, -hz, -hx, hz); line(hx, -hz, hx, hz);
  line(0, -hz, 0, hz);
  arc(0, 0, 1.3);
  dot(0, 0, 0.09);
  for (const s of [-1, 1]) {
    const gx = s * hx;
    line(gx, -2.3, gx - s * 2.2, -2.3); line(gx, 2.3, gx - s * 2.2, 2.3); line(gx - s * 2.2, -2.3, gx - s * 2.2, 2.3);
    line(gx, -1.25, gx - s * 0.75, -1.25); line(gx, 1.25, gx - s * 0.75, 1.25); line(gx - s * 0.75, -1.25, gx - s * 0.75, 1.25);
    dot(gx - s * 1.6, 0, 0.07);
    // 点球大战的罚球点（禁区弧外一点）
    dot(gx - s * 3.0, 0, 0.07);
    const half = Math.acos(0.6 / 1.05);
    const a0 = s > 0 ? Math.PI - half : -half;
    arc(gx - s * 1.6, 0, 1.05, a0, a0 + half * 2);
    for (const zs of [-1, 1]) {
      const base = s > 0 ? (zs > 0 ? Math.PI / 2 : Math.PI) : (zs > 0 ? 0 : -Math.PI / 2);
      arc(gx, zs * hz, 0.4, base, base + Math.PI / 2);
    }
  }

  // ---- 球门：原木门框 + 后撑 + 细分球网（每个小格都能被撞鼓） ----
  const GW = 1.55, GH = 1.3, GD = 0.85, POST = '#B98F62', POST_R = 0.055;
  const netPos: number[] = [], netUv: number[] = [], netOut: number[] = [], netIdx: number[] = [];
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** 一块四边形网面细分成 nu×nv 小格；uv 用"米"；out = 被撞时鼓起的方向 */
  const netQuad = (p00: THREE.Vector3, p10: THREE.Vector3, p11: THREE.Vector3, p01: THREE.Vector3, uvOf: (p: THREE.Vector3) => [number, number], out: THREE.Vector3, nu = 10, nv = 6) => {
    const base = netPos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv;
      const p = p00.clone().lerp(p10, u).lerp(p01.clone().lerp(p11, u), v);
      netPos.push(p.x, p.y, p.z);
      netUv.push(...uvOf(p));
      // 网边钉在门框上不动，中间鼓得最多
      const pin = Math.sin(Math.PI * u) * Math.sin(Math.PI * Math.min(1, v * 1.15));
      netOut.push(out.x * pin, out.y * pin, out.z * pin);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + nu + 1;
      netIdx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  };
  const goals: THREE.Vector3[] = [];
  for (const s of [-1, 1]) {
    const gx = s * hx, bx = gx + s * GD * 0.45, ex = gx + s * GD;
    goals.push(W(gx, 0, 0));
    for (const z of [-GW, GW]) {
      kit.cyl(POST_R, 0.06, GH, 8, POST, [gx, GH / 2, z], { cls: CLS.wash, grainKind: 1 });
      kit.tube([[gx, GH, z], [bx, GH - 0.02, z], [ex, 0.03, z]], 0.028, POST, { cls: CLS.detail }, 5);
      kit.tube([[gx, 0.03, z], [ex, 0.03, z]], 0.028, POST, { cls: CLS.detail }, 5);
    }
    kit.cyl(POST_R, POST_R, GW * 2 + 0.1, 8, POST, [gx, GH, 0], { cls: CLS.wash, grainKind: 1, rot: [Math.PI / 2, 0, 0] });
    kit.tube([[ex, 0.03, -GW], [ex, 0.03, GW]], 0.028, POST, { cls: CLS.detail }, 5);
    kit.tube([[bx, GH - 0.02, -GW], [bx, GH - 0.02, GW]], 0.024, POST, { cls: CLS.detail }, 5);
    const outX = V(s, 0, 0);
    netQuad(V(gx, GH, -GW), V(gx, GH, GW), V(bx, GH, GW), V(bx, GH, -GW), (p) => [p.z, Math.abs(p.x - gx)], V(0, 0.6, 0).addScaledVector(outX, 0.4), 10, 3);
    const slant = Math.hypot(ex - bx, GH);
    netQuad(V(bx, GH, -GW), V(bx, GH, GW), V(ex, 0, GW), V(ex, 0, -GW), (p) => [p.z, (1 - p.y / GH) * slant], V(s * 0.85, -0.3, 0), 12, 7);
    for (const z of [-GW, GW]) netQuad(V(gx, 0, z), V(ex, 0, z), V(bx, GH, z), V(gx, GH, z), (p) => [Math.abs(p.x - gx), p.y], V(0, 0, Math.sign(z)), 4, 5);
  }

  // ---- 角旗 ----
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * hx, z = sz * hz;
    kit.cyl(0.025, 0.03, 1.15, 6, '#E8DFC9', [x, 0.575, z], { cls: CLS.detail });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.13, 0, 0, 0.83, 0, -sx * 0.42, 0.99, 0.02], 3));
    tri.computeVertexNormals();
    kit.add(tri, sx * sz > 0 ? PAL.rose : PAL.ochre, [x, 0, z], { cls: CLS.detail, sway: 0.9, doubleSide: true });
  }

  // ---- 足球场边：替补长椅 + 遮雨棚、无字木记分架 ----
  const bench = (bx: number, bz: number, yaw = 0, len = 1.5) => {
    const R = new THREE.Matrix4().makeRotationY(yaw);
    const P = (lx: number, ly: number, lz: number): [number, number, number] => { const v = new THREE.Vector3(lx, ly, lz).applyMatrix4(R); return [bx + v.x, ly, bz + v.z]; };
    kit.box(len, 0.07, 0.4, '#A27954', P(0, 0.46, 0), { cls: CLS.detail, grainKind: 1, rot: [0, yaw, 0] });
    kit.box(len, 0.32, 0.06, '#8E6848', P(0, 0.74, -0.2), { cls: CLS.detail, grainKind: 1, rot: [-0.12, yaw, 0] });
    for (const lx of [-len / 2 + 0.1, len / 2 - 0.1]) kit.box(0.07, 0.46, 0.36, '#6E5240', P(lx, 0.23, 0), { cls: CLS.detail, rot: [0, yaw, 0] });
  };
  const benchZ = -hz - 0.95;
  for (const bx of [-2.4, -0.6]) bench(bx, benchZ);
  kit.box(0.34, 0.03, 0.3, PAL.teal, [-2.7, 0.51, benchZ + 0.02], { cls: CLS.detail, rot: [0, 0.2, 0] });
  kit.cyl(0.06, 0.06, 0.22, 8, '#C9603F', [-0.2, 0.6, benchZ + 0.05], { cls: CLS.detail });
  kit.box(4.4, 0.08, 1.3, '#5A6884', [-1.5, 1.62, benchZ - 0.1], { cls: CLS.wash, rot: [0.16, 0, 0], grainKind: 1 });
  for (const px of [-3.6, 0.6]) kit.cyl(0.05, 0.05, 1.62, 6, '#6E5240', [px, 0.81, benchZ - 0.62], { cls: CLS.detail });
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

  // ---- 东端球门后：三级阶梯木看台 + 帆布遮阳棚（面朝球场） ----
  {
    const sx = 9.1, len = 6.6;
    for (let k = 0; k < 3; k++) {
      const x = sx + k * 0.62, y = 0.28 + k * 0.32;
      kit.box(0.6, y * 2 - 0.02, len, k % 2 ? '#9C7457' : '#A9805F', [x, y - 0.01, 0], { cls: CLS.wash, grainKind: 1 });
      kit.box(0.66, 0.06, len + 0.1, '#B98F62', [x - 0.02, y * 2 - 0.0, 0], { cls: CLS.detail, grainKind: 1 });
    }
    // 看台上的几只彩色坐垫（只有颜色，不写字）
    [[-2.2, PAL.rose], [-0.6, PAL.teal], [1.3, PAL.ochre], [2.5, PAL.rose]].forEach(([z, c], i) => kit.box(0.34, 0.06, 0.4, c as string, [sx + (i % 3) * 0.62, 0.62 + (i % 3) * 0.64, z as number], { cls: CLS.detail }));
    for (const z of [-len / 2, len / 2]) {
      kit.cyl(0.06, 0.06, 2.9, 6, '#6E5240', [sx + 1.6, 1.45, z], { cls: CLS.detail });
      kit.cyl(0.06, 0.06, 2.3, 6, '#6E5240', [sx - 0.2, 1.15, z], { cls: CLS.detail });
    }
    kit.box(2.4, 0.07, len + 0.6, '#D9C7A2', [sx + 0.7, 2.62, 0], { cls: CLS.wash, rot: [0, 0, -0.26], grainKind: 1 });
    kit.box(2.4, 0.08, 0.12, PAL.rose, [sx + 0.7, 2.56, -len / 2 - 0.3], { cls: CLS.detail, rot: [0, 0, -0.26] });
    kit.box(2.4, 0.08, 0.12, PAL.rose, [sx + 0.7, 2.56, len / 2 + 0.3], { cls: CLS.detail, rot: [0, 0, -0.26] });
  }

  // ---- 红土篮球半场：暖赭红土 + 白粉线 ----
  const CX = COURT.x, CZ = COURT.z;
  kit.box(COURT.hx * 2 + 0.5, 0.05, COURT.hz * 2 + 0.5, '#C98563', [CX, 0.025, CZ], { cls: CLS.fill, grainKind: 2, vary: 0.05, pigment: 0.9 });
  kit.box(2.4, 0.004, 3.6 - 0.04, '#B8704F', [CX, 0.052, BASE_Z + 1.8], { cls: CLS.fill, grainKind: 2, vary: 0.03, pigment: 0.9 }); // 罚球区涂深一点
  for (const s of [-1, 1]) kit.box(COURT.hx * 2 + 0.7, 0.1, 0.14, '#8E6848', [CX, 0.05, CZ + s * (COURT.hz + 0.32)], { cls: CLS.detail, grainKind: 1 });
  for (const s of [-1, 1]) kit.box(0.14, 0.1, COURT.hz * 2 + 0.7, '#8E6848', [CX + s * (COURT.hx + 0.32), 0.05, CZ], { cls: CLS.detail, grainKind: 1 });
  const CY = 0.056;
  line(CX - COURT.hx, BASE_Z, CX + COURT.hx, BASE_Z, CY);
  line(CX - COURT.hx, CZ + COURT.hz, CX + COURT.hx, CZ + COURT.hz, CY);
  line(CX - COURT.hx, BASE_Z, CX - COURT.hx, CZ + COURT.hz, CY);
  line(CX + COURT.hx, BASE_Z, CX + COURT.hx, CZ + COURT.hz, CY);
  const FT_Z = BASE_Z + 3.6;
  line(CX - 1.2, BASE_Z, CX - 1.2, FT_Z, CY); line(CX + 1.2, BASE_Z, CX + 1.2, FT_Z, CY); line(CX - 1.2, FT_Z, CX + 1.2, FT_Z, CY);
  arc(CX, FT_Z, 1.2, 0, Math.PI * 2, CY);
  // 三分线：两侧底角直线 + 圈心为圆心的弧（RingGeometry 平放后角 a 对应 (cos a, -sin a)：朝 +z 的弧是 a∈(π, 2π)）
  const R3 = 4.2, X3 = 3.9;
  const zMeet = RIM_Z + Math.sqrt(R3 * R3 - X3 * X3);
  line(CX - X3, BASE_Z, CX - X3, zMeet, CY); line(CX + X3, BASE_Z, CX + X3, zMeet, CY);
  const aSide = Math.acos(X3 / R3);
  arc(CX, RIM_Z, R3, Math.PI + aSide, 2 * Math.PI - aSide, CY);
  arc(CX, CZ + COURT.hz, 1.2, 0, Math.PI, CY); // 半场中圈

  // ---- 篮球架：后撑立柱 + 伸臂 + 复古木篮板（涂装框线）+ 橙红篮筐 ----
  const POLE_Z = BASE_Z - 0.75;
  kit.cyl(0.09, 0.12, RIM_H + 0.7, 8, '#4E5A6E', [CX, (RIM_H + 0.7) / 2, POLE_Z], { cls: CLS.wash });
  kit.box(0.42, 0.18, 0.42, '#6A7083', [CX, 0.09, POLE_Z], { cls: CLS.wash });
  kit.tube([[CX, RIM_H + 0.55, POLE_Z], [CX, RIM_H + 0.62, (POLE_Z + BOARD_Z) / 2], [CX, RIM_H + 0.28, BOARD_Z - 0.06]], 0.045, '#4E5A6E', { cls: CLS.detail }, 6);
  kit.tube([[CX, RIM_H - 0.2, POLE_Z], [CX, RIM_H - 0.05, BOARD_Z - 0.06]], 0.04, '#4E5A6E', { cls: CLS.detail }, 4);
  const BW = 0.78, BH = 0.5, BOARD_Y = RIM_H + 0.32;
  kit.box(BW * 2, BH * 2, 0.07, '#C8A47B', [CX, BOARD_Y, BOARD_Z - 0.035], { cls: CLS.wash, grainKind: 1 });
  // 板面涂装：外框 + 篮筐上方的小方框（只是颜色线条）
  const frame = (w: number, h: number, y: number, c: string, t: number) => {
    kit.box(w, t, 0.02, c, [CX, y + h / 2, BOARD_Z + 0.005], { cls: CLS.detail });
    kit.box(w, t, 0.02, c, [CX, y - h / 2, BOARD_Z + 0.005], { cls: CLS.detail });
    kit.box(t, h, 0.02, c, [CX - w / 2, y, BOARD_Z + 0.005], { cls: CLS.detail });
    kit.box(t, h, 0.02, c, [CX + w / 2, y, BOARD_Z + 0.005], { cls: CLS.detail });
  };
  frame(BW * 2 - 0.08, BH * 2 - 0.08, BOARD_Y, '#F0E6D2', 0.045);
  frame(0.5, 0.36, RIM_H + 0.2, '#C0583A', 0.04);
  kit.add(new THREE.TorusGeometry(RIM_R, RIM_TUBE, 6, 28), '#D9643A', [CX, RIM_H, RIM_Z], { cls: CLS.detail, rot: [Math.PI / 2, 0, 0], emissive: 0.15, emissiveColor: '#E8784A' });
  kit.box(0.1, 0.04, 0.17, '#B85433', [CX, RIM_H - 0.02, BOARD_Z + 0.085], { cls: CLS.detail });
  const net = hoopNet();
  net.mesh.position.set(CX, RIM_H - 0.01, RIM_Z);
  group.add(net.mesh);

  // ---- 篮球场边：放满篮球的木推车、长椅 ----
  {
    const cx = CX + COURT.hx + 1.2, cz = CZ + 1.4;
    kit.box(1.2, 0.08, 0.6, '#A27954', [cx, 0.52, cz], { cls: CLS.detail, grainKind: 1, rot: [0, 0.15, 0] });
    for (const s of [-1, 1]) kit.box(1.2, 0.3, 0.05, '#8E6848', [cx, 0.68, cz + s * 0.28], { cls: CLS.detail, grainKind: 1, rot: [0, 0.15, 0] });
    for (const sx of [-0.5, 0.5]) for (const sz of [-0.25, 0.25]) kit.cyl(0.11, 0.11, 0.06, 10, '#5E5048', [cx + sx, 0.11, cz + sz], { cls: CLS.detail, rot: [Math.PI / 2, 0, 0] });
    for (let i = 0; i < 6; i++) kit.sphere(0.13, 10, 8, i % 2 ? '#D9743F' : '#C9663A', [cx - 0.42 + (i % 3) * 0.32, 0.72 + Math.floor(i / 3) * 0.2, cz - 0.12 + Math.floor(i / 3) * 0.16], { cls: CLS.detail });
    bench(CX - COURT.hx - 1.2, CZ + 0.6, Math.PI / 2, 1.8);
  }

  // ---- 遮阳休憩凉棚（篮球场西南角外）：四根木柱 + 起坡帆布顶 + 棚下长椅 ----
  {
    const px = PAV.x, pz = PAV.z;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) kit.cyl(0.07, 0.08, 2.3, 6, '#7A5B47', [px + sx * 1.1, 1.15, pz + sz * 1.3], { cls: CLS.detail });
    kit.box(2.7, 0.08, 3.1, '#E3B486', [px, 2.36, pz], { cls: CLS.wash, grainKind: 1, rot: [0.0, 0, 0.18] });
    for (let k = -1; k <= 1; k++) kit.box(2.7, 0.03, 0.08, '#B85A44', [px, 2.41, pz + k * 1.0], { cls: CLS.detail, rot: [0, 0, 0.18] });
    bench(px, pz, Math.PI / 2, 1.9);
  }

  // ---- 夜场灯塔：足球场四角 4 座 + 篮球场底线两侧 2 座（灯头朝各自场心） ----
  const flood: { head: THREE.Vector3; lamp: number }[] = [];
  const headKit = new PaintKit();
  const towerGlows: THREE.Sprite[] = [];
  const tower = (x: number, z: number, aimX: number, aimZ: number, TH: number) => {
    kit.cyl(0.07, 0.13, TH, 7, '#5E6478', [x, TH / 2, z], { cls: CLS.wash });
    kit.cyl(0.32, 0.4, 0.2, 8, '#8A8074', [x, 0.1, z], { cls: CLS.wash });
    for (let k = 0; k < Math.floor(TH / 0.6); k++) kit.box(0.24, 0.025, 0.025, '#4E5466', [x, 0.7 + k * 0.5, z], { cls: CLS.detail, rot: [0, Math.atan2(aimZ - z, aimX - x) + Math.PI / 2, 0] });
    const yaw = Math.atan2(aimX - x, aimZ - z);
    const hy = TH + 0.35;
    kit.box(1.3, 0.08, 0.08, '#4E5466', [x, TH + 0.02, z], { cls: CLS.detail, rot: [0, yaw + Math.PI / 2, 0] });
    kit.box(1.25, 0.62, 0.28, '#4A4E60', [x, hy, z], { cls: CLS.wash, rot: [0.35, yaw, 0], flat: true });
    const face = new THREE.Vector3(0, 0, 0.16).applyEuler(new THREE.Euler(0.35, yaw, 0, 'YXZ'));
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
      const off = new THREE.Vector3((c - 1) * 0.36, (r - 0.5) * 0.26, 0).applyEuler(new THREE.Euler(0.35, yaw, 0, 'YXZ'));
      headKit.box(0.28, 0.2, 0.04, '#FFE6A8', [x + face.x + off.x, hy + face.y + off.y, z + face.z + off.z], { cls: CLS.bare, rot: [0.35, yaw, 0] });
    }
    const head = W(x + face.x * 3, hy - 0.2, z + face.z * 3);
    towerGlows.push(glows.add(W(x + face.x * 1.6, hy, z + face.z * 1.6), 2.3, '#FFD9A0', 0, 0));
    flood.push({ head, lamp: registerWorldLamp(head, 0) });
  };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) tower(sx * (hx + 0.9), sz * (hz + 0.78), 0, 0, 5.4);
  // 篮球场两座退到底线后面、紧挨篮架两侧：投篮机位都在场南 / 场里，灯杆只当背景，不会立在看山和篮筐之间
  for (const sx of [-1, 1]) tower(CX + sx * (COURT.hx + 1.1), BASE_Z - 1.25, CX, CZ, 5.0);

  // ---- 环岛石板慢跑步道：沿岛沿内收 1.4 米铺一圈扁石板，遇到球场 / 看台 / 凉棚就让开 ----
  const busy = (x: number, z: number) =>
    (Math.abs(x) < hx + 1.4 && Math.abs(z) < hz + 1.5) ||                                  // 足球场 + 灯塔 + 长椅
    (x > 8.6 && x < 11.4 && Math.abs(z) < 3.9) ||                                           // 看台
    (Math.abs(x - CX) < COURT.hx + 1.6 && z > BASE_Z - 1.4 && z < CZ + COURT.hz + 0.8) ||   // 篮球场 + 推车
    (Math.abs(x - PAV.x) < 1.7 && Math.abs(z - PAV.z) < 1.9);          // 凉棚
  {
    let acc = 0;
    let prev: THREE.Vector2 | null = null;
    const N = 640;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const r = rimAt(a) - 1.4;
      const p = new THREE.Vector2(O.x + Math.cos(a) * r, O.y + Math.sin(a) * r);
      if (prev) acc += p.distanceTo(prev);
      prev = p;
      if (acc < 0.72) continue;
      acc = 0;
      if (busy(p.x, p.y)) continue;
      const tang = Math.atan2(Math.cos(a), -Math.sin(a));
      kit.cyl(0.3, 0.33, 0.06, 7, '#E2D3B6', [p.x, 0.035, p.y], { cls: CLS.detail, scale: [1.15, 1, 0.72], rot: [0, tang + (rnd() - 0.5) * 0.4, 0], vary: 0.09 });
    }
  }

  // ---- 柔和草坡（几处低矮的草丘）----
  for (const [x, z, sx, sz] of [[-7.6, -9.8, 2.4, 1.6], [9.6, -9.0, 1.8, 1.3], [7.4, 6.0, 2.6, 1.2], [-8.6, 5.6, 1.6, 1.0]] as const) {
    if (sdf(x, z) > -1.2) continue;
    kit.sphere(1, 16, 8, '#86AE6B', [x, -0.62, z], { cls: CLS.fill, scale: [sx, 0.8, sz], grainKind: 3, pigment: 0.9 });
  }

  // ---- 桥头到球场的踏石；东南角留一片自然草地（远期拓展）——那里只放几丛野花，不建东西 ----
  const toward = new THREE.Vector2(-15.4, 0.9).sub(O).normalize();
  const aB = Math.atan2(toward.y, toward.x);
  const rB = rimAt(aB);
  const bridgeLocal = new THREE.Vector2(O.x + Math.cos(aB) * (rB - 0.1), O.y + Math.sin(aB) * (rB - 0.1));
  for (let k = 0; k < 5; k++) {
    const t = (k + 0.5) / 5;
    const x = bridgeLocal.x + (-hx - 0.4 - bridgeLocal.x) * t, z = bridgeLocal.y + (-1.0 - bridgeLocal.y) * t;
    if (busy(x, z) && Math.abs(x) < hx + 0.2) continue;
    kit.cyl(0.28, 0.32, 0.06, 8, '#E5D7BC', [x, 0.04, z], { cls: CLS.detail, scale: [1.1, 1, 0.8], rot: [0, k, 0], vary: 0.09 });
  }
  for (let i = 0; i < 14; i++) {
    const x = 6.5 + rnd() * 3.2, z = 4.8 + rnd() * 1.8;
    if (sdf(x, z) > -0.6) continue;
    kit.sphere(0.07, 6, 4, [PAL.rose, PAL.cream, PAL.ochre][i % 3], [x, 0.12, z], { cls: CLS.detail });
  }

  // ---- 树：西北成片防风松林 + 零星阔叶（不挡观赛机位：不种在南侧与球场之间，也不种在篮球底角机位的视线走廊里） ----
  const trees: [number, number, 'pine' | 'broad', number][] = [
    [-8.6, -6.2, 'pine', 1.0], [-7.4, -12.4, 'pine', 1.05], [-5.4, -18.2, 'pine', 0.95], [-4.0, -18.0, 'pine', 1.0], [-1.0, -18.8, 'pine', 0.9],
    [-8.9, -9.2, 'pine', 0.85], [-5.6, -14.4, 'broad', 0.9], [9.6, -17.6, 'pine', 0.95], [10.4, -12.8, 'broad', 0.85], [10.6, -6.4, 'pine', 0.85],
    [-8.4, 3.6, 'broad', 0.9], [5.6, -18.6, 'pine', 0.9],
  ];
  const sh: THREE.BufferGeometry[] = [];
  trees.forEach(([x, z, k, sc], i) => {
    if (sdf(x, z) > -0.8 || busy(x, z)) return;
    if (k === 'pine') addPineTree(kit, sh, x, 0, z, 900 + i, sc);
    else addPaintedTree(kit, sh, x, 0, z, 920 + i, sc);
  });
  for (const g of sh) shadows.push(g.applyMatrix4(new THREE.Matrix4().makeTranslation(C.x, C.y, C.z)));
  kit.finish(group);
  const heads = headKit.finish();
  group.add(heads);
  const headMats: THREE.ShaderMaterial[] = [];
  heads.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined; if (m?.uniforms?.uEmissive) headMats.push(m); });

  const netGeo = new THREE.BufferGeometry();
  netGeo.setAttribute('position', new THREE.Float32BufferAttribute(netPos, 3));
  netGeo.setAttribute('uv', new THREE.Float32BufferAttribute(netUv, 2));
  netGeo.setAttribute('aOut', new THREE.Float32BufferAttribute(netOut, 3));
  netGeo.setIndex(netIdx);
  const goalNet = new THREE.Mesh(netGeo, netMaterial());
  goalNet.renderOrder = 3;
  group.add(goalNet);

  // 夜场光池：每座灯塔在它和所照场心之间投下一团暖光（加法叠一层，灯灭时完全透明）
  const towers2 = flood.map((f) => new THREE.Vector2(f.head.x - C.x, f.head.z - C.z));
  const poolMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uK: { value: 0 }, uLampCol: WORLD.uLampCol, uTowers: { value: towers2 }, uCourt: { value: new THREE.Vector2(CX, CZ) } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() { vec4 w = modelMatrix * vec4(position, 1.0); vP = position.xz; gl_Position = projectionMatrix * viewMatrix * w; }
    `,
    fragmentShader: /* glsl */ `
      uniform float uK;
      uniform vec3 uLampCol;
      uniform vec2 uTowers[6];
      uniform vec2 uCourt;
      varying vec2 vP;
      void main() {
        float l = 0.0;
        for (int i = 0; i < 4; i++) { vec2 c = uTowers[i] * 0.55; vec2 d = (vP - c) / vec2(5.2, 3.6); l += exp(-dot(d, d) * 1.6); }
        for (int i = 4; i < 6; i++) { vec2 c = mix(uTowers[i], uCourt, 0.5); vec2 d = (vP - c) / vec2(3.6, 3.6); l += exp(-dot(d, d) * 1.6); }
        l += 0.55 * exp(-dot(vP / vec2(7.0, 4.6), vP / vec2(7.0, 4.6)) * 2.0);
        vec2 dc = (vP - uCourt) / vec2(5.0, 4.2);
        l += 0.8 * exp(-dot(dc, dc) * 1.6); // 红土本身偏暗：篮球场的暖光池给足一点
        gl_FragColor = vec4(uLampCol * min(l, 1.4) * uK * 0.1, 1.0);
      }
    `,
  });
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const pool = new THREE.Mesh(poolGeo, poolMat);
  pool.scale.set(19, 1, 24);
  pool.position.set(1.0, 0.06, -6.6);
  pool.renderOrder = 1;
  group.add(pool);

  // ---- 点选代理（不渲染，只给射线用） ----
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
    m.position.set(C.x + x, C.y + y, C.z + z);
    m.updateMatrixWorld();
    return m;
  };
  const pickSouth = box(ZONE_A.hx * 2, 3.2, ZONE_A.hz * 2, ZONE_A.x, 1.2, ZONE_A.z);
  const pickNorth = box(ZONE_B.hx * 2, 3.2, ZONE_B.hz * 2, ZONE_B.x, 1.2, ZONE_B.z);
  const pickPitch = box(hx * 2 + 2.0, 2.6, hz * 2 + 1.2, 0, 1.1, 0);
  const pickCourt = box(COURT.hx * 2 + 1.2, 3.6, COURT.hz * 2 + 1.6, CX, 1.6, CZ - 0.3);
  const facilities: Facility[] = [
    { id: 'soccer', name: '草地足球场', tagline: '看山颠球 / 点球大战（5 球一局）', hint: '点一下 · 坐到观赛席开踢', pick: pickPitch, ready: true },
    { id: 'court', name: '红土篮球半场', tagline: '弧线投篮：不限时 · 3 颗心 · 投进换点', hint: '点一下 · 走上罚球线', pick: pickCourt, ready: true },
  ];

  // ---- 灯塔开关：暴雨、深夜自动点亮 ----
  let lampK = 0, flashK = 0;
  const lampIdx = flood.map((f) => f.lamp).filter((i) => i >= 0);
  const netU = (goalNet.material as THREE.ShaderMaterial).uniforms;
  const venue: Venue = {
    center: W(0, 0, 0),
    axisX: new THREE.Vector3(1, 0, 0),
    axisZ: new THREE.Vector3(0, 0, 1),
    half: new THREE.Vector2(hx, hz),
    groundY: C.y + 0.012,
    goals,
    shot: { pos: W(-2.0, 9.0, 14.6), target: W(0, 0.55, 0) },
    lampK: () => lampK,
    flash: (k = 1) => { flashK = Math.max(flashK, k); },
    slots: { court: { center: W(CX, 0, CZ), half: new THREE.Vector2(COURT.hx, COURT.hz) } },
    goal: { halfWidth: GW, height: GH, depth: GD, post: POST_R },
    netHit: (at, power) => {
      netU.uHit.value.set(at.x - C.x, at.y - C.y, at.z - C.z, THREE.MathUtils.clamp(power, 0, 1));
      netU.uHitT.value = WORLD.uTime.value;
    },
  };
  const rimC = W(CX, RIM_H, RIM_Z);
  const ringSpot = (deg: number, r: number) => W(CX + Math.sin((deg * Math.PI) / 180) * r, 0.05, RIM_Z + Math.cos((deg * Math.PI) / 180) * r);
  const court: CourtVenue = {
    center: W(CX, 0.05, CZ),
    groundY: C.y + 0.055,
    rim: { center: rimC, radius: RIM_R, tube: RIM_TUBE },
    board: { center: W(CX, BOARD_Y, BOARD_Z), halfW: BW, halfH: BH, normal: new THREE.Vector3(0, 0, 1) },
    spots: [
      { at: W(CX, 0.05, FT_Z + 0.25), name: '罚球线' },
      { at: W(CX - X3 + 0.25, 0.05, BASE_Z + 0.75), name: '左底角' },
      { at: W(CX + X3 - 0.25, 0.05, BASE_Z + 0.75), name: '右底角' },
      { at: ringSpot(-45, R3 - 0.15), name: '左 45°' },
      { at: ringSpot(0, R3 + 0.1), name: '三分弧顶' },
      { at: ringSpot(45, R3 - 0.15), name: '右 45°' },
    ],
    bounds: { min: new THREE.Vector2(C.x + CX - COURT.hx - 0.3, C.z + BASE_Z - 0.3), max: new THREE.Vector2(C.x + CX + COURT.hx + 0.3, C.z + CZ + COURT.hz + 0.3) },
    lampK: () => lampK,
    flash: (k = 1) => { flashK = Math.max(flashK, k); },
    netKick: (power) => {
      net.mat.uniforms.uKick.value = THREE.MathUtils.clamp(power, 0, 1);
      net.mat.uniforms.uKickT.value = WORLD.uTime.value;
    },
  };

  return {
    group,
    venue,
    court,
    bridgeEnd: W(bridgeLocal.x, -0.04, bridgeLocal.y),
    pick: [pickSouth, pickNorth],
    glows: towerGlows,
    // 整座公园（足球场 + 篮球场）的中心；初始从西南看过来，主岛在左后方
    orbit: { target: W(1.0, 0.9, -6.4), pos: W(-15.5, 19.5, 21.5), minDistance: 10, maxDistance: 62 },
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
      netU.uLampK.value = k;
      net.mat.uniforms.uLampK.value = k;
      void t;
    },
  };
}
