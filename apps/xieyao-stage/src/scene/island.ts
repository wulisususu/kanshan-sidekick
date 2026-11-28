/**
 * 浮空小岛：全程序化手绘水彩微缩岛。
 *
 * 借鉴 reverie-src/nature.js 的分层浮岛造型：
 * - 13 层有收有放的阶梯岩崖剖面 + 顶层草皮/中层青苔/分层岩色顶点渐变；
 * - 岩壁嵌出的巨石块、竖向支撑岩柱与垂悬藤蔓树根；
 * - 三栋风格迥异的精细建筑（同路人小屋 / 分岔剧场 / 热榜码头）+ 栈桥云船；
 * - 蜿蜒石板路、铁艺暖光路灯、矮木栅栏、灌木野花、草丛、带绿顶的卫星小浮石与云海。
 */
import * as THREE from 'three';
import type { GlowLayer } from '../painted/effects';
import { PaintKit } from '../painted/kit';
import { CLS, paintMesh, paintMaterial, resetWorldLamps, WORLD } from '../painted/materials';
import { buildFenchaTheater, buildMatouPavilion, buildPierAndBoat, buildTongluCottage } from './buildings';
import { addBushAndFlowers, addFenceArc, addPaintedTree, addStreetLamp } from './foliage';

// ---------- 确定性噪声（同一份代码 = 同一座岛） ----------
const fr = (x: number) => x - Math.floor(x);
const h3 = (x: number, y: number, z: number) => fr(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function lcg(seed: number) {
  let s = seed >>> 0 || 77;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const R = 9.4;
const TOP = 0.62;
const BOTTOM = -0.32;
const CLIFF_DEPTH = 9.6;

// 13 层有收有放的岩阶剖面（刻意带有突出的岩台与内凹阴影面）
const ISLAND_DEPTHS = [0, 0.05, 0.12, 0.21, 0.30, 0.40, 0.50, 0.60, 0.71, 0.81, 0.89, 0.95, 0.99];
const ISLAND_SHRINK = [1, 0.994, 0.968, 0.915, 0.935, 0.845, 0.875, 0.72, 0.55, 0.39, 0.23, 0.11, 0.03];

export const rimR = (a: number) =>
  R * (1 + 0.075 * Math.sin(3 * a + 1.0) + 0.045 * Math.sin(7 * a + 2.1) + 0.024 * Math.sin(11 * a + 0.4));

const hill = (x: number, z: number) =>
  0.26 * Math.sin(x * 0.42 + 0.6) * Math.cos(z * 0.36) +
  0.34 * Math.exp(-((x - 2.4) ** 2 + (z + 3.4) ** 2) / 11) +
  0.14 * Math.exp(-((x + 4.3) ** 2 + (z - 1.0) ** 2) / 10);

export function topY(x: number, z: number) {
  const k = Math.hypot(x, z) / rimR(Math.atan2(z, x));
  return TOP + hill(x, z) * (1 - smooth(0.78, 1.0, k) * 0.65);
}

/** 起伏草坡：带柔和色域变化（中心空地暖草色、外缘与树下略偏青翠） */
function grassPlateau(rings = 16, segs = 96): THREE.BufferGeometry {
  const pos: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];
  const cMid = new THREE.Color('#96B672');
  const cWarm = new THREE.Color('#ABB97A');
  const cEdge = new THREE.Color('#6F9E68');

  const pushVert = (x: number, z: number, k: number) => {
    const y = topY(x, z);
    pos.push(x, y, z);
    const plaza = Math.exp(-((x - 0.3) ** 2 + (z - 3.0) ** 2) / 10);
    const col = cMid.clone().lerp(cEdge, smooth(0.62, 1.0, k) * 0.55);
    col.lerp(cWarm, plaza * 0.45);
    const grain = 0.94 + 0.11 * Math.sin(x * 0.9 + z * 0.7) * Math.cos(z * 1.1 - x * 0.5);
    cols.push(col.r * grain, col.g * grain, col.b * grain);
  };

  pushVert(0, 0, 0);
  for (let r = 1; r <= rings; r++) {
    const k = r / rings;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const rr = rimR(a) * k;
      pushVert(Math.cos(a) * rr, Math.sin(a) * rr, k);
    }
  }
  for (let s = 0; s < segs; s++) idx.push(0, 1 + ((s + 1) % segs), 1 + s);
  for (let r = 1; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const i0 = 1 + (r - 1) * segs + s;
      const i1 = 1 + (r - 1) * segs + ((s + 1) % segs);
      const j0 = i0 + segs;
      const j1 = i1 + segs;
      idx.push(i0, i1, j1, i0, j1, j0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 13 层阶梯状浮岛岩崖（顶部自然过渡草皮与青苔，中下层暖赭石/岩灰分层） */
function steppedCliff(segs = 88): THREE.BufferGeometry {
  const pos: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];
  const strata = [
    new THREE.Color('#8E6E52'), // 顶部暖土
    new THREE.Color('#A68362'), // 浅砂岩
    new THREE.Color('#8A6A56'), // 中层赭岩
    new THREE.Color('#776158'), // 深岩灰褐
    new THREE.Color('#5F545E'), // 底部冷紫岩尖
  ];
  const turfCol = new THREE.Color('#6F9A62');
  const mossCol = new THREE.Color('#6A8E5E');

  const ridge = (a: number, t: number) => {
    const fade = Math.sin(Math.min(1, t) * Math.PI);
    return 1 + (0.065 * Math.sin(a * 7 + 1.2) + 0.032 * Math.sin(a * 11 + t * 2.1) + 0.018 * Math.sin(a * 5 - t * 3.1)) * fade;
  };

  for (let r = 0; r < ISLAND_DEPTHS.length; r++) {
    const t = ISLAND_DEPTHS[r];
    const shrink = ISLAND_SHRINK[r];
    const prevShrink = ISLAND_SHRINK[r - 1] ?? shrink;
    const ledgeBoost = shrink > prevShrink + 0.004 ? 1.09 : 0.96;

    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const baseR = rimR(a);
      const rr = baseR * shrink * ridge(a, t);
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      const edgeTop = topY(Math.cos(a) * baseR, Math.sin(a) * baseR);
      const wobble = r === 0 ? 0 : Math.sin(a * 4 + t * 3.5) * 0.22 * Math.sin(t * Math.PI);
      const y = r === 0 ? edgeTop - 0.01 : BOTTOM - CLIFF_DEPTH * t + wobble;
      pos.push(x, y, z);

      const band = Math.min(strata.length - 1, t * (strata.length - 1));
      const i0 = Math.floor(band);
      const i1 = Math.min(strata.length - 1, i0 + 1);
      const col = strata[i0].clone().lerp(strata[i1], band - i0);
      if (t < 0.08) col.lerp(turfCol, (1 - smooth(0, 0.08, t)) * 0.68);
      const moss = smooth(0.05, 0.14, t) * (1 - smooth(0.20, 0.30, t));
      col.lerp(mossCol, moss * 0.35);
      const grain = ledgeBoost * (1 + 0.05 * Math.sin(a * 9 + t * 14));
      cols.push(col.r * grain, col.g * grain, col.b * grain);
    }
  }

  const tipIdx = pos.length / 3;
  pos.push(0, BOTTOM - CLIFF_DEPTH - 0.55, 0);
  cols.push(strata[4].r, strata[4].g, strata[4].b);

  for (let r = 0; r < ISLAND_DEPTHS.length - 1; r++) {
    const cur = r * segs;
    const nxt = (r + 1) * segs;
    for (let s = 0; s < segs; s++) {
      const s1 = (s + 1) % segs;
      idx.push(cur + s, nxt + s1, nxt + s);
      idx.push(cur + s, cur + s1, nxt + s1);
    }
  }
  const last = (ISLAND_DEPTHS.length - 1) * segs;
  for (let s = 0; s < segs; s++) {
    const s1 = (s + 1) % segs;
    idx.push(last + s, last + s1, tipIdx);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface Room {
  id: 'tonglu' | 'fencha' | 'matou';
  name: string;
  tagline: string;
  group: THREE.Group;
  glows: THREE.Sprite[];
  focus: THREE.Vector3;
}

export interface Island {
  root: THREE.Group;
  rooms: Room[];
  kanshanSpot: THREE.Vector3;
  update(t: number): void;
}

function cloudPuff(i: number, radius: number): THREE.Group {
  const g = new THREE.Group();
  const n = 3 + Math.floor(h3(i, 1, 7) * 3);
  for (let k = 0; k < n; k++) {
    const m = paintMesh(new THREE.IcosahedronGeometry(1, 2), { color: '#F7F1E7', cls: CLS.fill, pigment: 0.5 });
    const s = radius * (0.55 + h3(i, k, 2) * 0.58);
    m.scale.set(s * 1.28, s * 0.68, s);
    m.position.set((k - n / 2) * radius * 0.78, h3(i, k, 9) * radius * 0.3, (h3(i, k, 4) - 0.5) * radius);
    g.add(m);
  }
  return g;
}

export function buildIsland(glows: GlowLayer): Island {
  resetWorldLamps();
  const root = new THREE.Group();
  const rnd = lcg(2026);

  // ---- 岛体：草坡 + 13 层阶梯岩崖 ----
  const grass = paintMesh(grassPlateau(), { color: '#FFFFFF', cls: CLS.fill, pigment: 0.9, vertexColors: true, grainKind: 3 });
  const cliff = paintMesh(steppedCliff(), { color: '#FFFFFF', cls: CLS.fill, flat: true, pigment: 1.0, vertexColors: true, grainKind: 2 });
  root.add(grass, cliff);

  // ---- 岩壁嵌石、支撑岩柱与垂悬藤蔓（合并到一个 envKit） ----
  const envKit = new PaintKit();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rnd() * 0.28;
    const t = 0.16 + rnd() * 0.42;
    const rr = rimR(a) * (1 - t * 0.48) * 0.96;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const y = BOTTOM - CLIFF_DEPTH * t;
    const sz = 0.55 + rnd() * 0.65;
    const col = i % 3 === 0 ? '#9C7B5E' : i % 3 === 1 ? '#826758' : '#735D5B';
    envKit.add(new THREE.DodecahedronGeometry(sz, 0), col, [x, y, z], {
      cls: CLS.fill,
      flat: true,
      scale: [0.9 + rnd() * 0.4, 1.4 + rnd() * 1.1, 0.85 + rnd() * 0.4],
      rot: [rnd() * 0.5, -a, rnd() * 0.5],
      grainKind: 2,
    });
  }
  // 悬崖边垂下的青藤与细树根
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + rnd() * 0.35;
    const rr = rimR(a) * 0.98;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const y0 = topY(x, z) - 0.04;
    const len = 1.4 + rnd() * 2.2;
    const isVine = i % 2 === 0;
    envKit.tube(
      [
        [x, y0, z],
        [x * 1.01, y0 - len * 0.45, z * 1.01],
        [x * 0.97 + (rnd() - 0.5) * 0.3, y0 - len, z * 0.97 + (rnd() - 0.5) * 0.3],
      ],
      isVine ? 0.048 : 0.04,
      isVine ? '#568557' : '#745640',
      { cls: CLS.detail, sway: 0.4 },
      4,
    );
  }

  // ---- 三栋差异化建筑 ----
  const rooms: Room[] = [];
  const placeAt = (x: number, z: number, ry: number, scale = 1) => (g: THREE.Group) => {
    g.position.set(x, topY(x, z) - 0.05, z);
    g.rotation.y = ry;
    g.scale.setScalar(scale);
  };

  const r1 = buildTongluCottage(glows, placeAt(-4.4, 1.25, 0.42, 0.95));
  const r2 = buildFenchaTheater(glows, placeAt(2.2, -3.55, -0.22, 0.96));
  const r3 = buildMatouPavilion(glows, placeAt(4.95, 2.25, -0.72, 0.92));

  rooms.push(
    { id: 'tonglu', name: '同路人小屋', tagline: '想被理解：听听经历过的人怎么说', group: r1.group, glows: r1.glows, focus: r1.group.position.clone() },
    { id: 'fencha', name: '分岔剧场', tagline: '想想清楚：每条路背后是一派真实回答', group: r2.group, glows: r2.glows, focus: r2.group.position.clone() },
    { id: 'matou', name: '热榜码头', tagline: '想透口气：看看岛外发生了什么', group: r3.group, glows: r3.glows, focus: r3.group.position.clone() },
  );
  for (const r of rooms) {
    r.group.userData.roomId = r.id;
    root.add(r.group);
  }

  // ---- 码头木栈桥 + 云海小船 ----
  const pierAngle = Math.atan2(3.55, 7.35);
  const { pier, boat, boatBase } = buildPierAndBoat({ pierAngle, rimR, topY, bottomY: BOTTOM }, glows);
  root.add(pier, boat);

  // ---- 石径与广场地砖：从看山小广场蜿蜒通往三间屋 ----
  const kanshanSpot = new THREE.Vector3(0.3, topY(0.3, 3.2), 3.2);
  // 广场中心几块宽大的暖色石板
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const rr = 0.65 + (i % 2) * 0.25;
    const sx = kanshanSpot.x + Math.cos(a) * rr;
    const sz = kanshanSpot.z + Math.sin(a) * rr;
    envKit.cyl(0.34, 0.38, 0.08, 8, '#E7DAC0', [sx, topY(sx, sz) + 0.02, sz], {
      cls: CLS.detail,
      scale: [1.15, 1, 0.85],
      rot: [0, a, 0],
      vary: 0.08,
    });
  }
  const pathTargets: [number, number][] = [
    [-3.1, 2.3],
    [1.8, -1.6],
    [3.8, 2.8],
  ];
  for (let p = 0; p < pathTargets.length; p++) {
    const [tx, tz] = pathTargets[p];
    const steps = 6;
    for (let k = 1; k <= steps; k++) {
      const t = k / (steps + 0.6);
      const curve = Math.sin(t * Math.PI) * (p === 1 ? -0.45 : 0.35);
      const x = kanshanSpot.x + (tx - kanshanSpot.x) * t + curve * 0.6;
      const z = kanshanSpot.z + (tz - kanshanSpot.z) * t + curve * 0.3;
      envKit.cyl(0.28 + rnd() * 0.08, 0.32 + rnd() * 0.08, 0.08, 8, '#E5D7BC', [x, topY(x, z) + 0.025, z], {
        cls: CLS.detail,
        scale: [1.15, 1, 0.82],
        rot: [0, rnd() * Math.PI, 0],
        vary: 0.09,
      });
    }
  }

  // ---- 铁艺暖光路灯（看山身侧 + 通往剧场的路拐角） ----
  addStreetLamp(envKit, glows, -1.35, topY(-1.35, 4.15), 4.15, 0.35, true);
  addStreetLamp(envKit, glows, 0.85, topY(0.85, -0.35), -0.35, -1.2, true);

  // ---- 沿岛沿的手作矮木栅栏 ----
  addFenceArc(envKit, { startA: 1.55, endA: 2.35, radiusMul: 0.91, posts: 6, rimR, topY, seed: 801 });
  addFenceArc(envKit, { startA: -2.25, endA: -1.45, radiusMul: 0.9, posts: 6, rimR, topY, seed: 802 });

  // ---- 多层次水彩树 + 灌木花丛 + 零星园艺石块 ----
  const treeShadows = new THREE.Group();
  const treeSpots: [number, number, number][] = [
    [-7.1, -1.5, 1.08],
    [-5.8, -4.4, 1.18],
    [-2.4, -6.2, 1.05],
    [0.2, -6.9, 0.92],
    [5.8, -4.4, 1.14],
    [7.2, -1.3, 0.96],
    [-6.6, 4.4, 1.02],
    [-3.8, 6.2, 0.88],
    [2.6, 6.4, 0.98],
    [5.4, 5.5, 0.86],
    [-1.4, -2.5, 0.84],
    [7.1, 0.4, 0.78],
  ];
  treeSpots.forEach(([tx, tz, sc], i) => {
    addPaintedTree(envKit, treeShadows, tx, topY(tx, tz) - 0.02, tz, i + 1, sc);
  });

  // 灌木与野花点缀在屋角、路边和悬崖边
  const bushSpots: [number, number, boolean][] = [
    [-2.6, 2.9, true],
    [-5.7, 2.7, true],
    [0.2, -2.2, true],
    [4.4, -2.6, true],
    [3.5, 4.5, true],
    [-1.9, 5.4, true],
    [1.6, 4.9, true],
    [-3.7, -4.0, false],
    [6.1, -2.6, false],
    [-6.2, 0.4, true],
    [6.5, 3.6, true],
    [-0.2, 5.9, true],
  ];
  bushSpots.forEach(([bx, bz, flowers], i) => {
    addBushAndFlowers(envKit, bx, topY(bx, bz) - 0.02, bz, 600 + i * 19, flowers);
  });

  // 路边和草坡散落的小石头
  for (let i = 0; i < 16; i++) {
    const a = rnd() * Math.PI * 2;
    const rr = rimR(a) * (0.45 + rnd() * 0.44);
    const rx = Math.cos(a) * rr, rz = Math.sin(a) * rr;
    if (rooms.some((r) => Math.hypot(r.focus.x - rx, r.focus.z - rz) < 2.3)) continue;
    envKit.add(new THREE.DodecahedronGeometry(0.16 + rnd() * 0.14, 0), '#9E9386', [rx, topY(rx, rz) + 0.04, rz], {
      cls: CLS.detail,
      flat: true,
      scale: [1.2, 0.68, 0.95],
      rot: [0, rnd() * 3, 0],
    });
  }

  envKit.finish(root);
  root.add(treeShadows);

  // 看山脚底柔影
  const ks = new THREE.Mesh(
    new THREE.CircleGeometry(1, 24),
    paintMaterial({ color: '#37324D', cls: CLS.bare, opacity: 0.22, pigment: 0.2 }),
  );
  ks.rotation.x = -Math.PI / 2;
  ks.scale.set(0.92, 0.56, 1);
  ks.position.copy(kanshanSpot).add(new THREE.Vector3(0, 0.025, 0));
  ks.renderOrder = 1;
  root.add(ks);

  // ---- 云海 + 远云 ----
  const clouds = new THREE.Group();
  for (let i = 0; i < 24; i++) {
    const a = h3(i, 4, 4) * Math.PI * 2;
    const rr = 13 + h3(i, 5, 5) * 22;
    const p = cloudPuff(i, 1.7 + h3(i, 6, 6) * 1.8);
    p.position.set(Math.cos(a) * rr, -8.6 - h3(i, 7, 7) * 4.2, Math.sin(a) * rr);
    clouds.add(p);
  }
  for (let i = 0; i < 7; i++) {
    const a = h3(i, 9, 1) * Math.PI * 2;
    const rr = 35 + h3(i, 9, 2) * 14;
    const p = cloudPuff(i + 40, 2.5 + h3(i, 9, 3) * 2.1);
    p.position.set(Math.cos(a) * rr, 1.5 + h3(i, 9, 4) * 6, Math.sin(a) * rr);
    clouds.add(p);
  }
  root.add(clouds);

  // ---- 卫星小浮石（部分带小块绿草帽与小灌木） ----
  const islets: { g: THREE.Group; y: number; ph: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const a = 0.55 + i * 1.28;
    const rr = 12.2 + h3(i, 3, 8) * 3.2;
    const sz = 0.55 + h3(i, 1, 1) * 0.65;
    const ig = new THREE.Group();
    const ik = new PaintKit();
    ik.add(new THREE.DodecahedronGeometry(sz, 0), '#9E7D60', [0, 0, 0], {
      cls: CLS.fill,
      flat: true,
      scale: [1.05, 1.35, 1.0],
      grainKind: 2,
    });
    if (i % 2 === 0) {
      ik.cyl(sz * 0.78, sz * 0.88, sz * 0.34, 8, '#7CA467', [0, sz * 0.72, 0], { cls: CLS.fill });
      ik.sphere(sz * 0.36, 6, 5, '#62915B', [sz * 0.15, sz * 1.02, 0], { cls: CLS.detail, sway: 0.4 });
    }
    ik.finish(ig);
    const y = -2.2 + h3(i, 2, 2) * 3.8;
    ig.position.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
    islets.push({ g: ig, y, ph: i * 1.7 });
    root.add(ig);
  }

  return {
    root,
    rooms,
    kanshanSpot,
    update(t: number) {
      const wind = WORLD.uWind.value;
      clouds.rotation.y = t * (0.006 + wind * 0.008);
      for (const r of islets) {
        r.g.position.y = r.y + Math.sin(t * 0.7 + r.ph) * 0.3;
        r.g.rotation.y = t * 0.04 + r.ph;
      }
      // 暴雨时码头小船晃得更有戏剧感（呼应 V0.2 彩蛋！）
      const waveK = 1 + wind * 2.1;
      boat.position.y = boatBase.y + Math.sin(t * (1.15 + wind * 0.8)) * 0.12 * waveK;
      boat.rotation.z = Math.sin(t * (0.95 + wind * 0.7) + 1) * 0.045 * waveK;
      boat.rotation.x = Math.cos(t * (0.8 + wind * 0.5)) * 0.03 * waveK;

      const iy = Math.sin(t * 0.35) * 0.16;
      root.position.y = iy;
      WORLD.uIslandY.value = iy;
      r1.update?.(t);
    },
  };
}
