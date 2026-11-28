/**
 * 浮空小岛：全部由代码生成，不加载任何模型和贴图。
 * 三间屋 = 同路人小屋 / 分岔剧场 / 热榜码头（见 docs/谢邀入戏_概念完善_V0.2.md），岛下是云海。
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CLS, paintMaterial, paintMesh, type PaintMesh } from '../painted/materials';
import { PAL } from '../painted/palette';
import type { GlowLayer } from '../painted/effects';

// ---------- 确定性噪声（同一份代码 = 同一座岛） ----------
const fr = (x: number) => x - Math.floor(x);
const h3 = (x: number, y: number, z: number) => fr(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
function n3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(x - xi), v = s(y - yi), w = s(z - zi);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => h3(xi + dx, yi + dy, zi + dz);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const R = 9;
const TOP = 0.6;
const BOTTOM = -0.6;
export const rimR = (a: number) => R * (1 + 0.08 * Math.sin(3 * a + 1) + 0.05 * Math.sin(7 * a + 2) + 0.03 * Math.sin(13 * a + 0.5));
const hill = (x: number, z: number) => 0.32 * Math.sin(x * 0.45 + 0.6) * Math.cos(z * 0.38) + 0.35 * Math.exp(-((x + 3.5) ** 2 + (z + 3) ** 2) / 9);
export function topY(x: number, z: number) {
  const k = Math.hypot(x, z) / rimR(Math.atan2(z, x));
  return TOP + hill(x, z) * (1 - smooth(0.8, 1, k) * 0.6);
}

function polarDisk(rings = 14, segs = 96): THREE.BufferGeometry {
  const pos: number[] = [0, topY(0, 0), 0];
  const idx: number[] = [];
  for (let r = 1; r <= rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2, rr = (rimR(a) * r) / rings, x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      pos.push(x, topY(x, z), z);
    }
  }
  for (let s = 0; s < segs; s++) idx.push(0, 1 + ((s + 1) % segs), 1 + s);
  for (let r = 1; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const i0 = 1 + (r - 1) * segs + s, i1 = 1 + (r - 1) * segs + ((s + 1) % segs), j0 = i0 + segs, j1 = i1 + segs;
      idx.push(i0, i1, j1, i0, j1, j0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 岛沿的一圈土层：从草面边缘垂到岩体顶 */
function skirt(segs = 96): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s < segs; s++) {
    const a = (s / segs) * Math.PI * 2, rr = rimR(a), x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    pos.push(x, topY(x, z), z, x * 0.97, BOTTOM - 0.05, z * 0.97);
  }
  for (let s = 0; s < segs; s++) {
    const ta = s * 2, ba = ta + 1, tb = ((s + 1) % segs) * 2, bb = tb + 1;
    idx.push(ta, tb, ba, tb, bb, ba);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 岛底岩体：倒锥 + 噪声，分面着色 */
function rock(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(R, 10, 44, 8, true);
  g.rotateX(Math.PI);
  g.translate(0, BOTTOM - 5, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x), k = (rimR(a) / R) * 0.97;
    const top = y > BOTTOM - 0.2;
    const j = top ? 1 : 1 + (n3(x * 0.35, y * 0.35, z * 0.35) - 0.5) * 0.42;
    x *= k * j;
    z *= k * j;
    if (!top) y += (n3(x * 0.5 + 9, y * 0.5, z * 0.5) - 0.5) * 0.9;
    p.setXYZ(i, x, y, z);
  }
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

function blobShadow(w: number, d: number): THREE.Mesh {
  // 地面上的一小块淡墨阴影：不进法线通道（不描线）
  const m = new THREE.Mesh(new THREE.CircleGeometry(1, 28), paintMaterial({ color: '#3A3550', cls: CLS.fill, opacity: 0.22, pigment: 0.3 }));
  m.rotation.x = -Math.PI / 2;
  m.scale.set(w, d, 1);
  m.renderOrder = 1;
  return m;
}

function house(o: { roof: string; wall: string; scale?: number; chimney?: boolean }, glows: GlowLayer, place: (g: THREE.Group) => void): { group: THREE.Group; glows: THREE.Sprite[] } {
  const g = new THREE.Group();
  const walls = paintMesh(new THREE.BoxGeometry(2.2, 1.7, 1.9).translate(0, 0.85, 0), { color: o.wall });
  const roofGeo = new THREE.CylinderGeometry(1.45, 1.45, 2.6, 3, 1, false, Math.PI / 2);
  roofGeo.rotateZ(Math.PI / 2);
  roofGeo.scale(1, 0.8, 1);
  const roof = paintMesh(roofGeo, { color: o.roof, flat: true });
  roof.position.y = 1.7 + 0.58 - 0.04;
  const door = paintMesh(new THREE.BoxGeometry(0.55, 0.95, 0.06), { color: '#4B4466' });
  door.position.set(-0.45, 0.48, 0.96);
  const win = paintMesh(new THREE.PlaneGeometry(0.52, 0.52), { color: PAL.ochre, emissive: 1, emissiveColor: '#FFD27A' });
  win.position.set(0.5, 1.0, 0.955);
  g.add(walls, roof, door, win, blobShadow(1.9, 1.6));
  if (o.chimney) {
    const ch = paintMesh(new THREE.BoxGeometry(0.32, 0.8, 0.32), { color: PAL.clayDk });
    ch.position.set(0.6, 2.55, -0.25);
    g.add(ch);
  }
  g.scale.setScalar(o.scale ?? 1);
  place(g);
  g.updateMatrixWorld(true);
  const wp = new THREE.Vector3(0.5, 1.0, 1.25).applyMatrix4(g.matrixWorld);
  return { group: g, glows: [glows.add(wp, 1.25 * (o.scale ?? 1), '#FFC766', 0.85)] };
}

/** 不规则的圆团：细分球 + 低频噪声起伏，合并顶点后求平滑法线 */
function blob(r: number, seed: number): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(r, 3);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let k = 0; k < p.count; k++) {
    const v = new THREE.Vector3(p.getX(k), p.getY(k), p.getZ(k));
    const n = n3(v.x * 1.6 + seed, v.y * 1.6, v.z * 1.6 - seed);
    v.multiplyScalar(0.85 + n * 0.3);
    v.y *= 0.88;
    p.setXYZ(k, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function tree(x: number, z: number, i: number): THREE.Group {
  const g = new THREE.Group();
  const s = 0.75 + h3(i, 2, 3) * 0.6;
  const trunk = paintMesh(new THREE.CylinderGeometry(0.1, 0.16, 0.9, 6).translate(0, 0.45, 0), { color: '#7A5A44' });
  const greens = [PAL.sap, '#5E8F5A', '#7FAE6A', PAL.teal];
  const c1 = paintMesh(blob(0.85, i), { color: greens[i % greens.length], sway: 0.6 });
  c1.position.y = 1.35;
  const c2 = paintMesh(blob(0.55, i + 7), { color: greens[(i + 1) % greens.length], sway: 0.8 });
  c2.position.set(0.15, 2.0, 0.05);
  g.add(trunk, c1, c2, blobShadow(0.8, 0.7));
  g.scale.setScalar(s);
  g.position.set(x, topY(x, z) - 0.02, z);
  g.rotation.y = h3(i, 5, 1) * Math.PI * 2;
  return g;
}

function cloudPuff(i: number, radius: number): THREE.Group {
  const g = new THREE.Group();
  const n = 3 + Math.floor(h3(i, 1, 7) * 3);
  for (let k = 0; k < n; k++) {
    const m = paintMesh(new THREE.IcosahedronGeometry(1, 1), { color: '#F7F1E7', cls: CLS.fill, pigment: 0.55 });
    const s = radius * (0.55 + h3(i, k, 2) * 0.6);
    m.scale.set(s * 1.25, s * 0.7, s);
    m.position.set((k - n / 2) * radius * 0.8, h3(i, k, 9) * radius * 0.3, (h3(i, k, 4) - 0.5) * radius);
    g.add(m);
  }
  return g;
}

export interface Island {
  root: THREE.Group;
  rooms: Room[];
  kanshanSpot: THREE.Vector3;
  update(t: number): void;
}

export function buildIsland(glows: GlowLayer): Island {
  const root = new THREE.Group();

  const grass = paintMesh(polarDisk(), { color: '#8DB070', cls: CLS.fill, pigment: 1.2 });
  const soil = paintMesh(skirt(), { color: '#9C7556', cls: CLS.fill });
  const under = paintMesh(rock(), { color: '#B08A66', cls: CLS.fill, flat: true, pigment: 1.3 });
  root.add(grass, soil, under);

  // ---- 三间屋 ----
  const rooms: Room[] = [];
  const at = (x: number, z: number, ry: number) => (g: THREE.Group) => { g.position.set(x, topY(x, z) - 0.03, z); g.rotation.y = ry; };
  const r1 = house({ roof: PAL.clay, wall: '#EFE3CC', chimney: true }, glows, at(-4.3, 1.2, 0.35));
  const r2 = house({ roof: PAL.violet, wall: '#E9E0D2', scale: 1.18 }, glows, at(2.6, -3.4, -0.2));
  const r3 = house({ roof: PAL.teal, wall: '#EEE6D6', scale: 0.92 }, glows, at(5.0, 2.4, -0.7));
  rooms.push(
    { id: 'tonglu', name: '同路人小屋', tagline: '想被理解：听听经历过的人怎么说', ...r1, focus: r1.group.position.clone() },
    { id: 'fencha', name: '分岔剧场', tagline: '想想清楚：每条路背后是一派真实回答', ...r2, focus: r2.group.position.clone() },
    { id: 'matou', name: '热榜码头', tagline: '想透口气：看看岛外发生了什么', ...r3, focus: r3.group.position.clone() },
  );
  for (const r of rooms) {
    r.group.userData.roomId = r.id;
    root.add(r.group);
  }

  // 码头：从岛沿伸出的栈板 + 一只泊在云上的小船
  const pierA = Math.atan2(3.4, 7.2);
  const pier = new THREE.Group();
  for (let k = 0; k < 6; k++) {
    const plank = paintMesh(new THREE.BoxGeometry(0.42, 0.12, 1.5), { color: '#A9805C' });
    plank.position.set(k * 0.5, 0, 0);
    plank.rotation.y = (h3(k, 3, 3) - 0.5) * 0.08;
    pier.add(plank);
  }
  const pr = rimR(pierA) - 0.6;
  pier.position.set(Math.cos(pierA) * pr, topY(Math.cos(pierA) * pr, Math.sin(pierA) * pr) - 0.08, Math.sin(pierA) * pr);
  pier.rotation.y = -pierA;
  root.add(pier);
  const hullGeo = new THREE.CylinderGeometry(0.55, 0.55, 2.0, 12, 1, true, Math.PI / 2, Math.PI);
  hullGeo.rotateZ(Math.PI / 2);
  const boat = new THREE.Group();
  boat.add(paintMesh(hullGeo, { color: PAL.clayLt }));
  const mast = paintMesh(new THREE.CylinderGeometry(0.04, 0.04, 1.4, 5).translate(0, 0.6, 0), { color: '#7A5A44' });
  const sail = paintMesh(new THREE.PlaneGeometry(0.7, 0.9).translate(0.38, 0.8, 0), { color: PAL.cream });
  (sail.material as THREE.ShaderMaterial).side = THREE.DoubleSide;
  boat.add(mast, sail);
  const boatBase = new THREE.Vector3(Math.cos(pierA) * (pr + 4.2), BOTTOM + 0.1, Math.sin(pierA) * (pr + 4.2));
  boat.position.copy(boatBase);
  boat.rotation.y = -pierA + Math.PI / 2;
  root.add(boat);

  // ---- 树：沿岛沿一圈，避开屋子和中间的空地 ----
  let ti = 0;
  for (let k = 0; k < 40 && ti < 15; k++) {
    const a = h3(k, 7, 1) * Math.PI * 2, rr = rimR(a) * (0.62 + h3(k, 8, 2) * 0.3);
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
    if (rooms.some((r) => Math.hypot(r.focus.x - x, r.focus.z - z) < 2.6) || Math.hypot(x - 0.6, z - 3.6) < 2.4) continue;
    root.add(tree(x, z, ti++));
  }

  // ---- 石径：从中间空地通往三间屋 ----
  const kanshanSpot = new THREE.Vector3(0.4, topY(0.4, 3.4), 3.4);
  for (const r of rooms) {
    for (let k = 1; k <= 5; k++) {
      const t = k / 6, x = kanshanSpot.x + (r.focus.x - kanshanSpot.x) * t, z = kanshanSpot.z + (r.focus.z - kanshanSpot.z) * t;
      const st = paintMesh(new THREE.CylinderGeometry(0.28, 0.32, 0.08, 9), { color: '#E8DBC2', pigment: 0.6 });
      st.position.set(x + (h3(k, 1, r.focus.x) - 0.5) * 0.3, topY(x, z) + 0.02, z);
      st.scale.set(1 + h3(k, 2, 2) * 0.3, 1, 0.8 + h3(k, 3, 3) * 0.3);
      root.add(st);
    }
  }

  // ---- 灯笼：看山身边的一盏灯 ----
  const lx = -1.3, lz = 4.3;
  const pole = paintMesh(new THREE.CylinderGeometry(0.05, 0.07, 1.8, 6).translate(0, 0.9, 0), { color: '#4B4466' });
  pole.position.set(lx, topY(lx, lz), lz);
  const lamp = paintMesh(new THREE.BoxGeometry(0.32, 0.4, 0.32), { color: PAL.ochre, emissive: 1, emissiveColor: '#FFDC8A' });
  lamp.position.set(lx, topY(lx, lz) + 1.95, lz);
  root.add(pole, lamp);
  glows.add(lamp.position.clone(), 1.6, '#FFC766', 1, 0.35);
  const ks = blobShadow(0.9, 0.55);
  ks.position.copy(kanshanSpot).add(new THREE.Vector3(0, 0.02, 0));
  root.add(ks);

  // ---- 云海 + 远云 ----
  const clouds = new THREE.Group();
  for (let i = 0; i < 26; i++) {
    const a = h3(i, 4, 4) * Math.PI * 2, rr = 12 + h3(i, 5, 5) * 22;
    const p = cloudPuff(i, 1.6 + h3(i, 6, 6) * 1.8);
    p.position.set(Math.cos(a) * rr, -8 - h3(i, 7, 7) * 4, Math.sin(a) * rr);
    clouds.add(p);
  }
  for (let i = 0; i < 7; i++) {
    const a = h3(i, 9, 1) * Math.PI * 2, rr = 34 + h3(i, 9, 2) * 14;
    const p = cloudPuff(i + 40, 2.4 + h3(i, 9, 3) * 2);
    p.position.set(Math.cos(a) * rr, 1 + h3(i, 9, 4) * 6, Math.sin(a) * rr);
    clouds.add(p);
  }
  root.add(clouds);

  // ---- 小浮石 ----
  const rocks: { m: PaintMesh; y: number; ph: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const a = 0.6 + i * 1.3, rr = 11.5 + h3(i, 3, 8) * 3;
    const m = paintMesh(new THREE.DodecahedronGeometry(0.45 + h3(i, 1, 1) * 0.6, 0), { color: '#B08A66', cls: CLS.fill, flat: true });
    const y = -2.5 + h3(i, 2, 2) * 4;
    m.position.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
    rocks.push({ m, y, ph: i * 1.7 });
    root.add(m);
  }

  return {
    root,
    rooms,
    kanshanSpot,
    update(t: number) {
      clouds.rotation.y = t * 0.008;
      for (const r of rocks) { r.m.position.y = r.y + Math.sin(t * 0.7 + r.ph) * 0.3; r.m.rotation.y = t * 0.05 + r.ph; }
      boat.position.y = boatBase.y + Math.sin(t * 1.1) * 0.12;
      boat.rotation.z = Math.sin(t * 0.9 + 1) * 0.05;
      root.position.y = Math.sin(t * 0.35) * 0.18; // 整座岛轻轻浮动：画面里没有静止的东西
    },
  };
}
