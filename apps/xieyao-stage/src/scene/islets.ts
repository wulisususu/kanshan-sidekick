/**
 * 环绕主岛的主题副岛（M2）+ 绳索吊桥。
 *
 *   听雨亭屿（西）   六角小亭 + 一汪听雨池 + 灯笼 + 垂柳，吊桥连主岛：呼应「屋檐下」陪坐
 *   松林老树屿（北） 大冠老树 + 一圈松林 + 石灯，悬得更高，拉宽天际线
 *   风铃水榭屿（东南）临水小榭 + 风铃架 + 花树，吊桥连码头栈桥尽头
 *   花树小屿（西南） 一棵花树、几块石头，点缀前景
 *
 * 有吊桥的副岛不浮动（桥要接得上）；远处几块无名小浮石继续缓缓浮沉。
 */
import * as THREE from 'three';
import type { GlowLayer } from '../painted/effects';
import { PaintKit } from '../painted/kit';
import { CLS, registerWorldLamp } from '../painted/materials';
import { PAL } from '../painted/palette';
import { addPaintedTree, addPineTree, addWillowTree, FLOWER_PALETTES } from './foliage';
import { floatingIslet, roundRock } from './shapes';

function lcg(seed: number) {
  let s = seed >>> 0 || 5;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export interface IsletDef { x: number; y: number; z: number; r: number; seed: number }

/** 副岛顶面高度（局部坐标）：floatingIslet 顶部压平后是个很缓的穹顶 */
export function isletTopLocal(r: number, dx: number, dz: number) {
  const top = r * 0.32;
  const d2 = dx * dx + dz * dz;
  const sph = Math.sqrt(Math.max(0, r * r - d2));
  return sph > top ? top + (sph - top) * 0.18 : sph;
}

/** 六角亭 / 方亭：台基 + 柱 + 出檐屋顶 + 宝顶 + 吊灯 */
export function pavilion(kit: PaintKit, glows: GlowLayer, x: number, y: number, z: number, o: { sides: 4 | 6; r: number; roof: string; stilts?: number }) {
  const { sides, r } = o;
  const rot = sides === 4 ? Math.PI / 4 : 0;
  const base = o.stilts ?? 0;
  if (base > 0) {
    // 水榭：立在水面上的木桩
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + rot;
      kit.cyl(0.07, 0.08, base + 0.3, 6, '#6E5240', [x + Math.cos(a) * r * 0.9, y + base / 2 - 0.15, z + Math.sin(a) * r * 0.9], { cls: CLS.detail });
    }
  }
  kit.cyl(r * 1.08, r * 1.15, 0.22, sides, '#B3A794', [x, y + base + 0.11, z], { cls: CLS.wash, flat: true, rot: [0, rot, 0] });
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + rot;
    kit.cyl(0.06, 0.07, 1.5, 6, '#7A3E32', [x + Math.cos(a) * r * 0.86, y + base + 0.95, z + Math.sin(a) * r * 0.86], { cls: CLS.detail });
  }
  // 坐凳栏
  for (let i = 0; i < sides; i++) {
    if (i === 0) continue; // 留一面当入口
    const a0 = (i / sides) * Math.PI * 2 + rot, a1 = ((i + 1) / sides) * Math.PI * 2 + rot;
    const am = (a0 + a1) / 2, len = 2 * r * 0.86 * Math.sin(Math.PI / sides);
    kit.box(len, 0.06, 0.24, '#8C6A4E', [x + Math.cos(am) * r * 0.8, y + base + 0.55, z + Math.sin(am) * r * 0.8], { cls: CLS.detail, rot: [0, -am + Math.PI / 2, 0] });
  }
  // 出檐屋顶：两层，下层宽而平，上层尖
  kit.cone(r * 1.55, 0.45, sides, o.roof, [x, y + base + 1.9, z], { cls: CLS.wash, flat: true, rot: [0, rot, 0] });
  kit.cone(r * 1.0, 0.85, sides, o.roof, [x, y + base + 2.35, z], { cls: CLS.wash, flat: true, rot: [0, rot, 0] });
  kit.sphere(0.09, 8, 6, PAL.ochre, [x, y + base + 2.85, z], { cls: CLS.detail });
  // 亭中吊灯
  const lamp = new THREE.Vector3(x, y + base + 1.35, z);
  kit.cyl(0.012, 0.012, 0.32, 4, '#3D3548', [x, y + base + 1.6, z], { cls: CLS.detail });
  kit.box(0.2, 0.26, 0.2, PAL.ochre, [lamp.x, lamp.y, lamp.z], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE4A0' });
  glows.add(lamp, 1.2, '#FFD078', 0.8, 0.3);
  return lamp;
}

/** 绳索吊桥：木板沿下垂的悬链线铺开，两侧麻绳 + 端柱 */
export function ropeBridge(kit: PaintKit, a: THREE.Vector3, b: THREE.Vector3, sag = 0.9) {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const yaw = Math.atan2(dir.x, dir.z);
  const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const n = Math.max(6, Math.round(len / 0.42));
  const at = (t: number) => a.clone().lerp(b, t).add(new THREE.Vector3(0, -sag * Math.sin(Math.PI * t), 0));
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const p = at(t), p0 = at(t - 0.5 / n), p1 = at(t + 0.5 / n);
    const pitch = Math.atan2(p1.y - p0.y, Math.hypot(p1.x - p0.x, p1.z - p0.z));
    kit.box(1.0, 0.06, 0.3, '#A27954', [p.x, p.y, p.z], { cls: CLS.detail, rot: [-pitch, yaw, (i % 3 - 1) * 0.03], vary: 0.14, grainKind: 1 });
  }
  for (const sx of [-0.55, 0.55]) {
    const pts: [number, number, number][] = [];
    for (let k = 0; k <= 12; k++) {
      const p = at(k / 12).add(side.clone().multiplyScalar(sx)).add(new THREE.Vector3(0, 0.62 - 0.12 * Math.sin(Math.PI * k / 12), 0));
      pts.push([p.x, p.y, p.z]);
    }
    kit.tube(pts, 0.022, '#C7B08A', { cls: CLS.detail }, 4);
    for (const e of [a, b]) {
      const q = e.clone().add(side.clone().multiplyScalar(sx));
      kit.cyl(0.06, 0.07, 0.95, 6, '#6E5240', [q.x, q.y + 0.35, q.z], { cls: CLS.detail });
    }
  }
}

export interface IsletsBuilt {
  group: THREE.Group;
  /** 无名小浮石，缓缓浮沉 */
  update(t: number): void;
  /** 副岛桥头（世界 = 岛坐标），给主岛那头接桥 */
  ends: { rain: THREE.Vector3; chime: THREE.Vector3 };
  defs: Record<'rain' | 'pine' | 'chime' | 'flower', IsletDef>;
  /** 听雨亭里的座位（亭子地面中心）：静谧陪坐时看山坐这儿 */
  rainSeat: THREE.Vector3;
}

export function buildIslets(glows: GlowLayer, shadows: THREE.BufferGeometry[]): IsletsBuilt {
  const group = new THREE.Group();
  const kit = new PaintKit();
  const defs = {
    rain: { x: -26, y: 0.4, z: -3.0, r: 3.9, seed: 11 },
    pine: { x: 21, y: 7.5, z: -27, r: 4.6, seed: 23 },
    chime: { x: 24, y: -1.6, z: 14, r: 3.8, seed: 37 },
    flower: { x: -18, y: -5.5, z: 19, r: 2.5, seed: 41 },
  } satisfies Record<string, IsletDef>;
  const top = (d: IsletDef, dx: number, dz: number) => d.y + isletTopLocal(d.r, dx, dz) - 0.05;
  const rainSeat = new THREE.Vector3();
  for (const d of Object.values(defs)) {
    kit.add(floatingIslet(d.r, d.seed, true), '#FFFFFF', [d.x, d.y, d.z], { cls: CLS.fill, keepColors: true, grainKind: 2 });
  }

  // 听雨亭屿：亭 + 听雨池 + 垂柳 + 石块
  {
    const d = defs.rain;
    const lamp = pavilion(kit, glows, d.x + 0.6, top(d, 0.6, -0.4), d.z - 0.4, { sides: 6, r: 1.05, roof: '#4F6F78' });
    registerWorldLamp(lamp, 3.4);
    rainSeat.set(lamp.x, lamp.y - 1.35 + 0.22, lamp.z);
    addWillowTree(kit, shadows, d.x - 2.2, top(d, -2.2, 1.2), d.z + 1.2, 301, 1.05);
    addWillowTree(kit, shadows, d.x + 2.6, top(d, 2.6, 1.6), d.z + 1.6, 302, 0.85);
    kit.add(roundRock(0.4, 3.1, '#9E9386'), '#FFFFFF', [d.x - 1.0, top(d, -1, -2.2) + 0.1, d.z - 2.2], { cls: CLS.detail, keepColors: true });
  }
  // 松林老树屿：一棵大冠老树 + 一圈松
  {
    const d = defs.pine;
    addPaintedTree(kit, shadows, d.x, top(d, 0, 0), d.z, 77, 2.1);
    const rnd = lcg(808);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rnd() * 0.4;
      const rr = d.r * (0.55 + rnd() * 0.25);
      const px = Math.cos(a) * rr, pz = Math.sin(a) * rr;
      addPineTree(kit, shadows, d.x + px, top(d, px, pz), d.z + pz, 400 + i, 0.8 + rnd() * 0.45);
    }
    // 石灯
    const sx = d.x + 1.6, sz = d.z + 1.4, sy = top(d, 1.6, 1.4);
    kit.box(0.42, 0.14, 0.42, '#A59C8E', [sx, sy + 0.07, sz], { cls: CLS.wash });
    kit.cyl(0.09, 0.11, 0.5, 6, '#A59C8E', [sx, sy + 0.38, sz], { cls: CLS.wash });
    kit.box(0.34, 0.26, 0.34, PAL.ochre, [sx, sy + 0.76, sz], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE4A0' });
    kit.cone(0.38, 0.28, 4, '#8F877C', [sx, sy + 1.03, sz], { cls: CLS.wash, flat: true, rot: [0, Math.PI / 4, 0] });
    glows.add(new THREE.Vector3(sx, sy + 0.76, sz), 0.9, '#FFD078', 0.7, 0.25);
  }
  // 风铃水榭屿：临水方榭（立在小池上）+ 风铃架 + 花树
  {
    const d = defs.chime;
    const lamp = pavilion(kit, glows, d.x - 0.4, top(d, -0.4, 0.3), d.z + 0.3, { sides: 4, r: 0.95, roof: '#7A5A8E', stilts: 0.35 });
    registerWorldLamp(lamp, 3.2);
    // 风铃架：两柱一梁，挂一排细铃（随风摆）
    const fx = d.x + 1.8, fz = d.z - 1.2, fy = top(d, 1.8, -1.2);
    for (const o of [-0.7, 0.7]) kit.cyl(0.05, 0.06, 1.7, 6, '#6E5240', [fx + o, fy + 0.85, fz], { cls: CLS.detail });
    kit.box(1.65, 0.07, 0.07, '#6E5240', [fx, fy + 1.7, fz], { cls: CLS.detail });
    for (let i = 0; i < 6; i++) {
      kit.cyl(0.035, 0.035, 0.36, 6, i % 2 ? '#C9A24E' : '#8EB7C7', [fx - 0.55 + i * 0.22, fy + 1.4, fz], { cls: CLS.detail, sway: 1.4 });
    }
    addPaintedTree(kit, shadows, d.x - 1.6, top(d, -1.6, -1.5), d.z - 1.5, 88, 0.9, FLOWER_PALETTES[0]);
  }
  // 花树小屿
  {
    const d = defs.flower;
    addPaintedTree(kit, shadows, d.x, top(d, 0, 0), d.z, 91, 0.95, FLOWER_PALETTES[1]);
    kit.add(roundRock(0.35, 9.7, '#9E9386'), '#FFFFFF', [d.x + 0.9, top(d, 0.9, 0.6) + 0.08, d.z + 0.6], { cls: CLS.detail, keepColors: true });
  }
  kit.finish(group);

  // 远处无名小浮石：缓缓浮沉
  const drift: { g: THREE.Group; y: number; ph: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const a = 0.4 + i * 1.07;
    const rr = 34 + (i % 3) * 7;
    const sz = 0.7 + (i % 2) * 0.6;
    const g = new THREE.Group();
    const k = new PaintKit();
    k.add(floatingIslet(sz, 60 + i * 2.3, i % 2 === 0), '#FFFFFF', [0, 0, 0], { cls: CLS.fill, keepColors: true, grainKind: 2 });
    k.finish(g);
    const y = -6 + (i % 4) * 3.5;
    g.position.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
    group.add(g);
    drift.push({ g, y, ph: i * 1.7 });
  }

  // 桥头：副岛面向主岛那一侧的岛沿
  const edge = (d: IsletDef, toward: THREE.Vector2) => {
    const dir = toward.clone().sub(new THREE.Vector2(d.x, d.z)).normalize().multiplyScalar(d.r * 0.82);
    return new THREE.Vector3(d.x + dir.x, top(d, dir.x, dir.y), d.z + dir.y);
  };
  return {
    group,
    defs,
    rainSeat,
    ends: { rain: edge(defs.rain, new THREE.Vector2(0, 0)), chime: edge(defs.chime, new THREE.Vector2(14, 5)) },
    update(t: number) {
      for (const r of drift) {
        r.g.position.y = r.y + Math.sin(t * 0.6 + r.ph) * 0.3;
        r.g.rotation.y = t * 0.03 + r.ph;
      }
    },
  };
}
