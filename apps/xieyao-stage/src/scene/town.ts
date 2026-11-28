/**
 * 依山傍水的陪衬屋群（M3）。
 *
 * 原则：
 * - **形体概括**：陪衬屋不做逐片瓦，屋顶是两块厚水彩色面 + 两三道深色瓦痕；窗是一块色 + 一道窗棂。
 *   细节密度明显低于三间主屋，主次自然分开。
 * - **灯不抢戏**：陪衬屋的窗大多不亮；亮的也用暗一档的暖色、不登记墙面回弹，只有茶寮灯笼有小光晕。
 * - **顺地势**：不压平地面，每栋屋坐在一块石砌台基上，台基一直落到坡下最低处（"依山"）。
 * - **自动选址**：给一个大致位置，在附近找一块不碰主屋、路、溪、门前视线走廊的地；门朝最近的路。
 * - 全部进一个 PaintKit（合批后十个以内网格）；只有水车轮单独一组（要转）。
 */
import * as THREE from 'three';
import type { GlowLayer } from '../painted/effects';
import { PaintKit, type KitPartOpts } from '../painted/kit';
import { CLS, registerWorldLamp } from '../painted/materials';
import { PAL } from '../painted/palette';
import { pavilion } from './islets';

function lcg(seed: number) {
  let s = seed >>> 0 || 3;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const UP = new THREE.Vector3(0, 1, 0);
type V3 = [number, number, number];
type PartOpts = KitPartOpts & { r?: V3; s?: V3 };

/** 一块地：局部坐标（+z 是门面）→ 岛坐标 */
class Lot {
  readonly m: THREE.Matrix4;
  constructor(readonly kit: PaintKit, readonly x: number, readonly y: number, readonly z: number, readonly yaw: number) {
    this.m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(UP, yaw), new THREE.Vector3(1, 1, 1));
  }
  add(geo: THREE.BufferGeometry, col: THREE.ColorRepresentation, p: V3 = [0, 0, 0], o: PartOpts = {}) {
    const { r = [0, 0, 0], s = [1, 1, 1], ...rest } = o;
    const g = geo.clone();
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s)));
    g.applyMatrix4(this.m);
    this.kit.add(g, col, [0, 0, 0], rest);
  }
  box(w: number, h: number, d: number, col: THREE.ColorRepresentation, p: V3, o: PartOpts = {}) { this.add(new THREE.BoxGeometry(w, h, d), col, p, o); }
  cyl(rt: number, rb: number, h: number, seg: number, col: THREE.ColorRepresentation, p: V3, o: PartOpts = {}) { this.add(new THREE.CylinderGeometry(rt, rb, h, seg), col, p, o); }
  cone(r: number, h: number, seg: number, col: THREE.ColorRepresentation, p: V3, o: PartOpts = {}) { this.add(new THREE.ConeGeometry(r, h, seg), col, p, o); }
  sphere(r: number, col: THREE.ColorRepresentation, p: V3, o: PartOpts = {}) { this.add(new THREE.IcosahedronGeometry(r, 1), col, p, o); }
  world(p: V3) { return new THREE.Vector3(...p).applyMatrix4(this.m); }
}

const WALLS = ['#F1E5CE', '#EADBC4', '#E9D3C1', '#DDE3D4', '#F0DCC6', '#E4DACB'];
// 陪衬屋顶：比三间主屋（陶红 / 暮紫 / 青碧）更沉、更灰的一组，远看是同一个调子，焦点留给主屋
const ROOFS = ['#9E6452', '#7E6352', '#5A6884', '#687F5C', '#A07E58', '#8A5A4C', '#6A7488'];
const TRIM = '#5C4840';
const LIT = '#E9BA72';   // 陪衬窗：比主屋暗一档的暖
const GLASS = '#56607A'; // 不亮的窗

// ---------- 部件 ----------
function plinth(l: Lot, w: number, d: number, drop: number) {
  l.box(w + 0.24, drop + 0.14, d + 0.24, '#9C9082', [0, -drop / 2 + 0.02, 0], { cls: CLS.wash, grainKind: 2, vary: 0.08 });
}

function gableRoof(l: Lot, w: number, d: number, eave: number, rise: number, col: string, oh = 0.26, rnd: () => number = Math.random) {
  const half = d / 2 + oh;
  const slope = Math.atan2(rise, half), len = Math.hypot(rise, half);
  for (const dir of [1, -1]) {
    l.box(w + oh * 2, 0.13, len, col, [0, eave + rise / 2, dir * half / 2], { cls: CLS.wash, flat: true, r: [dir * slope, 0, 0], vary: 0.07 });
    // 两三道深色瓦痕：概括的瓦，不逐片画
    for (let k = 1; k <= 2; k++) {
      const t = k / 3;
      l.box(w + oh * 2 - 0.05, 0.035, 0.05, new THREE.Color(col).multiplyScalar(0.72), [0, eave + rise * (1 - t) + 0.08, dir * half * t], { cls: CLS.detail, r: [dir * slope, 0, 0] });
    }
  }
  l.cyl(0.07, 0.07, w + oh * 2 + 0.06, 6, new THREE.Color(col).multiplyScalar(0.7), [0, eave + rise + 0.05, 0], { cls: CLS.detail, r: [0, 0, Math.PI / 2] });
  // 山墙三角
  const sh = new THREE.Shape();
  sh.moveTo(-d / 2, eave - 0.02);
  sh.lineTo(d / 2, eave - 0.02);
  sh.lineTo(0, eave + rise - 0.03);
  sh.closePath();
  const g = new THREE.ShapeGeometry(sh);
  for (const side of [-1, 1]) {
    const gg = g.clone();
    gg.rotateY(side > 0 ? Math.PI / 2 : -Math.PI / 2);
    l.add(gg, '#E8D9C2', [side * w / 2, 0, 0], { cls: CLS.wash, doubleSide: true });
  }
  void rnd;
}

function hipRoof(l: Lot, w: number, d: number, eave: number, rise: number, col: string, oh = 0.26) {
  const r = 1;
  const sx = (w + oh * 2) / (r * Math.SQRT2), sz = (d + oh * 2) / (r * Math.SQRT2);
  l.cone(r, rise, 4, col, [0, eave + rise / 2, 0], { cls: CLS.wash, flat: true, r: [0, Math.PI / 4, 0], s: [sx, 1, sz] });
  l.box(w + oh * 2, 0.08, d + oh * 2, new THREE.Color(col).multiplyScalar(0.75), [0, eave + 0.02, 0], { cls: CLS.detail });
}

function windowAt(l: Lot, x: number, y: number, z: number, ry: number, w: number, h: number, lit: boolean) {
  const c = Math.cos(ry), s = Math.sin(ry);
  const at = (lx: number, lz: number): V3 => [x + lx * c + lz * s, y, z - lx * s + lz * c];
  l.box(w + 0.1, h + 0.1, 0.06, '#4F4258', at(0, 0.01), { cls: CLS.detail, r: [0, ry, 0] });
  l.box(w, h, 0.05, lit ? PAL.ochre : GLASS, at(0, 0.035), lit ? { cls: CLS.bare, emissive: 0.85, emissiveColor: LIT, r: [0, ry, 0] } : { cls: CLS.detail, r: [0, ry, 0] });
  l.box(0.04, h, 0.05, '#4A3D52', at(0, 0.06), { cls: CLS.detail, r: [0, ry, 0] });
}

interface HouseSpec { w: number; d: number; floors: 1 | 2; wall: string; roof: string; hip: boolean; litP: number; chimney: boolean; awning?: string; flowers?: boolean }

/** 通用民居 */
function house(l: Lot, o: HouseSpec, rnd: () => number) {
  const H = o.floors * 1.12;
  l.box(o.w, H, o.d, o.wall, [0, H / 2, 0], { cls: CLS.wash, grainKind: 1, vary: 0.05 });
  // 楼层腰线
  if (o.floors === 2) l.box(o.w + 0.06, 0.08, o.d + 0.06, TRIM, [0, 1.12, 0], { cls: CLS.detail });
  // 门
  const dx = (rnd() - 0.5) * o.w * 0.4;
  l.box(0.5, 0.9, 0.08, '#6E4E3E', [dx, 0.45, o.d / 2 + 0.02], { cls: CLS.detail, grainKind: 1 });
  l.box(0.66, 0.08, 0.3, '#A79B8A', [dx, 0.04, o.d / 2 + 0.16], { cls: CLS.detail });
  // 窗：正面每层一到两扇，侧面一扇
  for (let f = 0; f < o.floors; f++) {
    const y = f * 1.12 + 0.68;
    const n = o.w > 2.1 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      let x = n === 1 ? (dx > 0 ? -o.w * 0.25 : o.w * 0.25) : (i === 0 ? -o.w * 0.28 : o.w * 0.28);
      if (f === 0 && Math.abs(x - dx) < 0.55) x = -x;
      windowAt(l, x, y, o.d / 2, 0, 0.44, 0.42, rnd() < o.litP);
    }
    windowAt(l, o.w / 2, y, 0, Math.PI / 2, 0.4, 0.4, rnd() < o.litP * 0.6);
    windowAt(l, -o.w / 2, y, 0, -Math.PI / 2, 0.4, 0.4, false);
    if (o.flowers && f === 0) {
      l.box(0.56, 0.12, 0.16, '#8B6248', [n === 1 ? (dx > 0 ? -o.w * 0.25 : o.w * 0.25) : -o.w * 0.28, y - 0.3, o.d / 2 + 0.1], { cls: CLS.detail });
      for (let k = 0; k < 3; k++) l.sphere(0.07, k % 2 ? PAL.rose : '#5D8E58', [(n === 1 ? (dx > 0 ? -o.w * 0.25 : o.w * 0.25) : -o.w * 0.28) - 0.18 + k * 0.18, y - 0.2, o.d / 2 + 0.12], { cls: CLS.detail });
    }
  }
  // 雨棚
  if (o.awning) {
    for (let k = 0; k < 5; k++) {
      l.box(0.2, 0.04, 0.5, k % 2 ? o.awning : PAL.cream, [dx - 0.4 + k * 0.2, 1.05, o.d / 2 + 0.24], { cls: CLS.detail, r: [0.35, 0, 0] });
    }
  }
  const rise = 0.55 + o.d * 0.22;
  if (o.hip) hipRoof(l, o.w, o.d, H, rise, o.roof);
  else gableRoof(l, o.w, o.d, H, rise, o.roof, 0.26, rnd);
  if (o.chimney) {
    l.box(0.26, 0.7, 0.26, '#8C5644', [o.w * 0.28, H + rise * 0.6, -o.d * 0.18], { cls: CLS.wash, grainKind: 2 });
    l.box(0.32, 0.06, 0.32, '#6A4236', [o.w * 0.28, H + rise * 0.6 + 0.37, -o.d * 0.18], { cls: CLS.detail });
  }
  return H + rise;
}

/** 晾衣绳：两根杆 + 一条绳 + 几块随风轻摆的布 */
function laundry(l: Lot, x0: number, z: number, len: number) {
  for (const x of [x0, x0 + len]) l.cyl(0.03, 0.035, 1.25, 5, '#6E5240', [x, 0.62, z], { cls: CLS.detail });
  const pts: V3[] = [];
  for (let k = 0; k <= 8; k++) { const t = k / 8; pts.push([x0 + len * t, 1.2 - 0.12 * Math.sin(Math.PI * t), z]); }
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
  l.add(new THREE.TubeGeometry(curve, 16, 0.012, 3, false), '#C7B08A', [0, 0, 0], { cls: CLS.detail });
  const cloth = [PAL.cream, PAL.rose, '#8EB7C7', PAL.ochre];
  for (let k = 0; k < 4; k++) {
    const t = (k + 0.7) / 4.6;
    l.box(0.3, 0.36, 0.015, cloth[k], [x0 + len * t, 1.0 - 0.1 * Math.sin(Math.PI * t), z], { cls: CLS.detail, sway: 1.6, doubleSide: true });
  }
}

/** 临水茶寮：木桩撑起的临水平台 + 半开敞小屋 + 宽檐 + 两盏灯笼 + 一串风铃。门面（+z）朝水 */
function teaHouse(l: Lot, glows: GlowLayer) {
  for (const x of [-1.15, 0, 1.15]) for (const z of [-0.95, 0.15, 1.2]) l.cyl(0.06, 0.07, 1.8, 6, '#6A4C3C', [x, -0.65, z], { cls: CLS.detail });
  l.box(2.7, 0.14, 2.6, '#9C7655', [0, 0.25, 0.15], { cls: CLS.wash, grainKind: 1 });
  l.box(2.3, 1.05, 1.15, '#EADBC4', [0, 0.85, -0.55], { cls: CLS.wash, grainKind: 1 });
  windowAt(l, -0.55, 0.88, 0.03, 0, 0.6, 0.42, true);
  windowAt(l, 0.55, 0.88, 0.03, 0, 0.6, 0.42, true);
  // 栏杆
  for (const [x, z, w, d] of [[0, 1.42, 2.6, 0.05], [-1.33, 0.4, 0.05, 2.0], [1.33, 0.4, 0.05, 2.0]] as const) {
    l.box(w, 0.05, d, '#7A5B47', [x, 0.62, z], { cls: CLS.detail });
  }
  for (const x of [-1.3, -0.65, 0, 0.65, 1.3]) l.box(0.05, 0.36, 0.05, '#7A5B47', [x, 0.45, 1.42], { cls: CLS.detail });
  for (const x of [-1.25, 1.25]) l.cyl(0.05, 0.055, 1.25, 6, '#6E5240', [x, 0.9, 1.3], { cls: CLS.detail });
  gableRoof(l, 2.5, 2.4, 1.48, 0.62, '#5E6F64', 0.3);
  // 檐下灯笼
  for (const x of [-0.9, 0.9]) {
    l.cyl(0.01, 0.01, 0.2, 4, '#3D3548', [x, 1.32, 1.45], { cls: CLS.detail });
    l.cyl(0.11, 0.11, 0.24, 8, '#E07A5F', [x, 1.12, 1.45], { cls: CLS.bare, emissive: 0.9, emissiveColor: '#FFB27A' });
    glows.add(l.world([x, 1.12, 1.45]), 0.75, '#FFB070', 0.65, 0.3);
  }
  // 风铃
  for (let k = 0; k < 4; k++) l.cyl(0.025, 0.025, 0.24, 5, k % 2 ? '#C9A24E' : '#8EB7C7', [-0.2 + k * 0.13, 1.25, 1.52], { cls: CLS.detail, sway: 1.5 });
}

/** 花房：浅青玻璃 + 深绿铁框 + 玻璃坡顶，夜里透出一点暖 */
function greenhouse(l: Lot) {
  const w = 2.2, d = 1.6, H = 1.05;
  l.box(w, H, d, '#BFD8D0', [0, H / 2, 0], { cls: CLS.wash, emissive: 0.18, emissiveColor: '#F3DDA0', pigment: 0.6 });
  for (let i = 0; i <= 4; i++) {
    const x = -w / 2 + (i / 4) * w;
    for (const z of [-d / 2, d / 2]) l.box(0.04, H, 0.04, '#3E5A4E', [x, H / 2, z], { cls: CLS.detail });
  }
  for (const y of [0.04, H * 0.5, H]) for (const z of [-d / 2, d / 2]) l.box(w, 0.04, 0.04, '#3E5A4E', [0, y, z], { cls: CLS.detail });
  const rise = 0.6, half = d / 2, slope = Math.atan2(rise, half), len = Math.hypot(rise, half);
  for (const dir of [1, -1]) {
    l.box(w + 0.1, 0.05, len, '#CFE3DC', [0, H + rise / 2, dir * half / 2], { cls: CLS.wash, r: [dir * slope, 0, 0], emissive: 0.15, emissiveColor: '#F3DDA0', pigment: 0.6 });
    for (let i = 0; i <= 4; i++) l.box(0.035, 0.06, len, '#3E5A4E', [-w / 2 + (i / 4) * w, H + rise / 2 + 0.02, dir * half / 2], { cls: CLS.detail, r: [dir * slope, 0, 0] });
  }
  // 门口花盆
  for (let k = 0; k < 4; k++) {
    l.cyl(0.11, 0.08, 0.16, 7, '#B8714F', [-0.9 + k * 0.6, 0.08, d / 2 + 0.3], { cls: CLS.detail });
    l.sphere(0.14, [PAL.rose, '#5D8E58', PAL.ochre, '#7FA866'][k], [-0.9 + k * 0.6, 0.27, d / 2 + 0.3], { cls: CLS.detail });
  }
}

/** 旧书店：窄高两层 + 凸窗 + 条纹雨棚 + 门口书架小摊 */
/**
 * 旧书店（M4 升级为「高赞猜猜猜」功能地标）：橱窗点亮、门口挂一盏书灯 + 无字吊牌，
 * 暖光照亮门前石径——全岛只有 6 处地标这样亮，其余陪衬屋保持暗一档。
 */
function bookshop(l: Lot, glows: GlowLayer, rnd: () => number): THREE.Sprite[] {
  house(l, { w: 1.8, d: 1.6, floors: 2, wall: '#E2D2BC', roof: '#5A6884', hip: false, litP: 0.9, chimney: false, awning: '#8A6A7E' }, rnd);
  l.box(0.9, 0.7, 0.3, '#5C4A5E', [-0.3, 0.75, 0.95], { cls: CLS.detail });
  l.box(0.78, 0.58, 0.05, PAL.ochre, [-0.3, 0.75, 1.11], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFDDA0' });
  // 门口小书架
  l.box(0.7, 0.5, 0.25, '#7A5B47', [0.55, 0.25, 1.1], { cls: CLS.detail });
  for (let k = 0; k < 5; k++) l.box(0.1, 0.18, 0.16, [PAL.clay, PAL.teal, PAL.ochre, '#7A5E8C', PAL.cream][k], [0.35 + k * 0.1, 0.42, 1.12], { cls: CLS.detail });
  // 书灯：铁臂 + 方灯笼；无字木吊牌（一本打开的书的形状，只有色块）
  l.box(0.05, 0.05, 0.5, '#3D3548', [0.62, 1.55, 1.05], { cls: CLS.detail });
  l.box(0.2, 0.26, 0.2, PAL.ochre, [0.62, 1.36, 1.28], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE4A0' });
  l.box(0.5, 0.32, 0.04, '#8A6A7E', [-0.25, 1.62, 1.12], { cls: CLS.detail, r: [0, 0, 0.04] });
  l.box(0.2, 0.24, 0.02, PAL.cream, [-0.36, 1.62, 1.15], { cls: CLS.detail, r: [0, 0.25, 0] });
  l.box(0.2, 0.24, 0.02, PAL.cream, [-0.14, 1.62, 1.15], { cls: CLS.detail, r: [0, -0.25, 0] });
  registerWorldLamp(l.world([0.2, 1.1, 1.5]), 4.2);
  return [
    glows.add(l.world([-0.3, 0.75, 1.2]), 0.85, '#FFC870', 0.75),
    glows.add(l.world([0.62, 1.36, 1.3]), 0.7, '#FFD490', 0.8, 0.25),
  ];
}

/** 小钟楼：方塔 + 钟楼开口 + 无字钟面（只有两根指针） + 尖顶 */
function clockTower(l: Lot) {
  l.box(1.3, 3.4, 1.3, '#E6D8C2', [0, 1.7, 0], { cls: CLS.wash, grainKind: 1 });
  l.box(1.42, 0.12, 1.42, TRIM, [0, 3.4, 0], { cls: CLS.detail });
  l.box(1.2, 0.9, 1.2, '#D7C6AC', [0, 3.9, 0], { cls: CLS.wash });
  for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const c = Math.cos(r), s = Math.sin(r);
    l.box(0.5, 0.6, 0.06, '#3E3548', [s * 0.61, 3.9, c * 0.61], { cls: CLS.detail, r: [0, r, 0] });
  }
  // 钟面（正面）：圆盘 + 时针分针，不写数字
  l.cyl(0.42, 0.42, 0.06, 20, PAL.cream, [0, 2.75, 0.68], { cls: CLS.wash, r: [Math.PI / 2, 0, 0] });
  l.cyl(0.46, 0.46, 0.04, 20, TRIM, [0, 2.75, 0.66], { cls: CLS.detail, r: [Math.PI / 2, 0, 0] });
  l.box(0.04, 0.3, 0.03, '#2B2233', [0.05, 2.85, 0.72], { cls: CLS.detail, r: [0, 0, -0.35] });
  l.box(0.03, 0.22, 0.03, '#2B2233', [-0.07, 2.72, 0.72], { cls: CLS.detail, r: [0, 0, 1.9] });
  // 窄窗
  for (const y of [0.9, 1.9]) windowAt(l, 0, y, 0.65, 0, 0.26, 0.42, false);
  l.box(0.5, 0.85, 0.08, '#6E4E3E', [0, 0.43, 0.66], { cls: CLS.detail });
  l.cone(1, 1.7, 4, '#4F5F80', [0, 5.2, 0], { cls: CLS.wash, flat: true, r: [0, Math.PI / 4, 0], s: [1.08, 1, 1.08] });
  l.sphere(0.08, PAL.ochre, [0, 6.1, 0], { cls: CLS.detail });
}

/** 水车坊：小屋 + 侧面伸进溪里的水车（水车轮单独返回，好让它转） */
function millHouse(l: Lot, rnd: () => number): THREE.Group {
  house(l, { w: 1.9, d: 1.7, floors: 1, wall: '#E4DACB', roof: '#A85A42', hip: false, litP: 0.5, chimney: true }, rnd);
  // 水槽：从屋侧伸向水车
  l.box(0.9, 0.08, 0.3, '#7A5B47', [1.35, 1.1, 0], { cls: CLS.detail });
  const wheel = new THREE.Group();
  const wk = new PaintKit();
  const R = 0.85;
  wk.add(new THREE.TorusGeometry(R, 0.05, 6, 28), '#6E5240', [0, 0, 0.16], { cls: CLS.detail });
  wk.add(new THREE.TorusGeometry(R, 0.05, 6, 28), '#6E5240', [0, 0, -0.16], { cls: CLS.detail });
  wk.cyl(0.1, 0.1, 0.5, 8, '#5A4134', [0, 0, 0], { cls: CLS.detail, rot: [Math.PI / 2, 0, 0] });
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    wk.box(0.05, R * 2, 0.05, '#7A5B47', [0, 0, 0], { cls: CLS.detail, rot: [0, 0, a] });
  }
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2;
    wk.box(0.26, 0.05, 0.38, '#9C7655', [Math.cos(a) * R, Math.sin(a) * R, 0], { cls: CLS.detail, rot: [0, 0, a + Math.PI / 2], grainKind: 1 });
  }
  const spin = new THREE.Group();
  wk.finish(spin);
  wheel.add(spin);
  // 轮面在 局部 x = 1.95 处，轮轴沿局部 x
  spin.rotation.y = Math.PI / 2;
  wheel.position.copy(l.world([1.95, 0.55, 0]));
  wheel.rotation.y = l.yaw;
  wheel.userData.spin = spin;
  return wheel;
}

// ---------- 选址与总装 ----------
export interface TownSite {
  /** 这块地能不能放半径 r 的屋（不碰主屋、路、溪、视线走廊、岛沿） */
  ok(x: number, z: number, r: number, waterside: boolean): boolean;
  topY(x: number, z: number): number;
  waterY(x: number, z: number): number;
  /** 最近的路上一点，门朝它 */
  nearestPath(x: number, z: number): THREE.Vector2;
  /** 最近的溪流中线点 */
  nearestRiver(x: number, z: number): THREE.Vector2;
}

export interface TownBuilt {
  group: THREE.Group;
  /** 点亮的旧书店（高赞猜猜猜地标）：单独一组，悬停 / 点击用 */
  book: { group: THREE.Group; glows: THREE.Sprite[]; front: THREE.Vector3 } | null;
  lots: { x: number; z: number; r: number }[];
  /** 每栋屋门口到最近路上的一小段踏石（交给总装去铺） */
  links: [THREE.Vector2, THREE.Vector2][];
  update(t: number): void;
}

type Kind = 'home' | 'tea' | 'mill' | 'green' | 'book' | 'clock';
const PLAN: { kind: Kind; x: number; z: number; r: number }[] = [
  { kind: 'tea', x: -8.6, z: 8.2, r: 1.7 },
  { kind: 'mill', x: -3.6, z: -1.9, r: 1.5 },
  { kind: 'green', x: 4.9, z: 7.0, r: 1.5 },
  { kind: 'book', x: 4.8, z: -5.6, r: 1.3 },
  { kind: 'clock', x: -3.3, z: -5.0, r: 1.0 },
  { kind: 'home', x: -4.2, z: 9.9, r: 1.4 },
  { kind: 'home', x: 7.2, z: 8.6, r: 1.4 },
  { kind: 'home', x: 11.0, z: -1.2, r: 1.4 },
  { kind: 'home', x: 9.6, z: -5.6, r: 1.4 },
  { kind: 'home', x: -10.4, z: -1.4, r: 1.3 },
  { kind: 'home', x: -7.4, z: -3.6, r: 1.3 },
  { kind: 'home', x: 2.8, z: -10.4, r: 1.4 },
  { kind: 'home', x: 7.4, z: -10.0, r: 1.3 },
  { kind: 'home', x: -1.2, z: 11.4, r: 1.2 },
];

export function buildTown(glows: GlowLayer, site: TownSite, bridgeHead: THREE.Vector2 | null): TownBuilt {
  const group = new THREE.Group();
  const kit = new PaintKit();
  const rnd = lcg(5150);
  const lots: TownBuilt['lots'] = [];
  const links: TownBuilt['links'] = [];
  const wheels: THREE.Group[] = [];
  const bookKit = new PaintKit();
  let book: TownBuilt['book'] = null;
  const free = (x: number, z: number, r: number) => lots.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + r + 0.5);

  PLAN.forEach((p, idx) => {
    const water = p.kind === 'tea' || p.kind === 'mill';
    // 在计划位置附近螺旋找地
    let spot: THREE.Vector2 | null = null;
    for (let k = 0; k < 60 && !spot; k++) {
      const a = k * 2.399, rr = Math.sqrt(k) * 0.45;
      const x = p.x + Math.cos(a) * rr, z = p.z + Math.sin(a) * rr;
      if (site.ok(x, z, p.r, water) && free(x, z, p.r)) spot = new THREE.Vector2(x, z);
    }
    if (!spot) return;
    let yaw: number;
    if (water) {
      const rv = site.nearestRiver(spot.x, spot.y).sub(spot).normalize();
      // 茶寮门面（+z）朝水；水车坊侧面（+x）朝水
      yaw = p.kind === 'tea' ? Math.atan2(rv.x, rv.y) : Math.atan2(-rv.y, rv.x);
    } else {
      const pv = site.nearestPath(spot.x, spot.y).sub(spot);
      yaw = Math.atan2(pv.x, pv.y);
    }
    // 台基：坐在最高的角上，台基落到最低的角
    const c = Math.cos(yaw), s = Math.sin(yaw), hw = p.r * 0.75;
    const ys = [[-hw, -hw], [hw, -hw], [-hw, hw], [hw, hw], [0, 0]].map(([lx, lz]) => site.topY(spot!.x + lx * c + lz * s, spot!.y - lx * s + lz * c));
    const yTop = Math.max(...ys), drop = yTop - Math.min(...ys) + 0.25;
    const l = new Lot(p.kind === 'book' ? bookKit : kit, spot.x, (p.kind === 'tea' ? site.topY(spot.x, spot.y) : yTop) + 0.1, spot.y, yaw);
    if (p.kind !== 'tea') plinth(l, p.r * 1.35, p.r * 1.2, drop);
    switch (p.kind) {
      case 'tea': teaHouse(l, glows); break;
      case 'mill': wheels.push(millHouse(l, rnd)); break;
      case 'green': greenhouse(l); break;
      case 'book': book = { group: new THREE.Group(), glows: bookshop(l, glows, rnd), front: new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)) }; break;
      case 'clock': clockTower(l); break;
      default: {
        const spec: HouseSpec = {
          w: 1.7 + rnd() * 0.8, d: 1.5 + rnd() * 0.5, floors: rnd() < 0.45 ? 2 : 1,
          wall: WALLS[idx % WALLS.length], roof: ROOFS[(idx * 3) % ROOFS.length], hip: rnd() < 0.35,
          litP: 0.3, chimney: rnd() < 0.5, awning: rnd() < 0.25 ? PAL.teal : undefined, flowers: rnd() < 0.5,
        };
        house(l, spec, rnd);
        if (idx % 4 === 1) laundry(l, -spec.w / 2 - 0.2, -spec.d / 2 - 0.7, 1.6);
      }
    }
    lots.push({ x: spot.x, z: spot.y, r: p.r });
    if (!water) {
      const doorP = new THREE.Vector2(spot.x + Math.sin(yaw) * (p.r * 0.85), spot.y + Math.cos(yaw) * (p.r * 0.85));
      links.push([doorP, site.nearestPath(doorP.x, doorP.y)]);
    } else if (p.kind === 'mill') {
      const back = new THREE.Vector2(spot.x - Math.cos(yaw) * p.r, spot.y + Math.sin(yaw) * p.r);
      links.push([back, site.nearestPath(back.x, back.y)]);
    } else {
      const back = new THREE.Vector2(spot.x - Math.sin(yaw) * p.r, spot.y - Math.cos(yaw) * p.r);
      links.push([back, site.nearestPath(back.x, back.y)]);
    }
  });

  // 桥头亭：拱桥北头路边
  if (bridgeHead) {
    const bx = bridgeHead.x + 1.6, bz = bridgeHead.y - 0.4;
    if (site.ok(bx, bz, 1.1, false) && free(bx, bz, 1.1)) {
      pavilion(kit, glows, bx, site.topY(bx, bz), bz, { sides: 4, r: 0.8, roof: '#7A3E32' });
      lots.push({ x: bx, z: bz, r: 1.1 });
    }
  }

  kit.finish(group);
  for (const w of wheels) group.add(w);
  if (book) { bookKit.finish((book as NonNullable<TownBuilt['book']>).group); group.add((book as NonNullable<TownBuilt['book']>).group); }
  return {
    group,
    book,
    lots,
    links,
    update(t: number) {
      for (const w of wheels) (w.userData.spin as THREE.Group).rotation.z = -t * 0.7;
    },
  };
}
