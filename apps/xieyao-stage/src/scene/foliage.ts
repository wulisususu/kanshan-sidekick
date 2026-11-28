/**
 * 植被、石径、矮木栅栏、野花灌木与暖光铁艺路灯。
 * 借鉴 reverie-src/nature.js 的构型层次（树根抓地 + 分叉树干 + 上下渐变多团树冠 + 灌木花丛），
 * 全部通过 PaintKit 合批，保证画面丰满且网格总数极低。
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { n3 } from './shapes';
import type { GlowLayer } from '../painted/effects';
import { PaintKit } from '../painted/kit';
import { CLS, registerWorldLamp } from '../painted/materials';
import { PAL } from '../painted/palette';

function lcg(seed: number) {
  let s = seed >>> 0 || 29;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const fr = (x: number) => x - Math.floor(x);
const h3 = (x: number, y: number, z: number) => fr(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
/** 柔和蓬松的水彩树冠团：细分二十面体 + 低频起伏 + 上亮下深顶点色渐变 */
function foliageBlob(r: number, seed: number, bottomHex: string, topHex: string): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(r, 2);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position as THREE.BufferAttribute;
  const cBot = new THREE.Color(bottomHex);
  const cTop = new THREE.Color(topHex);
  const cols = new Float32Array(p.count * 3);
  for (let k = 0; k < p.count; k++) {
    const v = new THREE.Vector3(p.getX(k), p.getY(k), p.getZ(k));
    const n = n3(v.x * 1.55 + seed, v.y * 1.55, v.z * 1.55 - seed);
    v.multiplyScalar(0.84 + n * 0.32);
    v.y *= 0.86;
    p.setXYZ(k, v.x, v.y, v.z);
    const t = Math.max(0, Math.min(1, (v.y / (r * 0.9) + 1) * 0.5));
    const col = cBot.clone().lerp(cTop, t * t * (3 - 2 * t));
    cols[k * 3] = col.r;
    cols[k * 3 + 1] = col.g;
    cols[k * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

export const TREE_PALETTES: readonly [string, string][] = [
  ['#457355', '#87B568'], // 暖草绿
  ['#3B6B65', '#6BA585'], // 青绿
  ['#517A50', '#96BC72'], // 嫩芽绿
  ['#3C6E74', '#5CA89F'], // 湖青绿
  ['#6B7E4A', '#B5B869'], // 初秋金绿点缀
];

/** 往 PaintKit 里添加一棵有树根、分叉树干与多团层次树冠的立体水彩树 */
export function addPaintedTree(
  kit: PaintKit,
  shadows: THREE.BufferGeometry[],
  x: number,
  y: number,
  z: number,
  idx: number,
  scale = 1,
  palette?: readonly [string, string],
) {
  const rnd = lcg(idx * 173 + 51);
  const leanX = (rnd() - 0.5) * 0.24 * scale;
  const leanZ = (rnd() - 0.5) * 0.24 * scale;
  const h = (1.15 + rnd() * 0.45) * scale;
  const bark = '#755440';

  // 弯曲树干 + 一条侧枝
  kit.tube(
    [
      [x, y - 0.05, z],
      [x + leanX * 0.4, y + h * 0.5, z + leanZ * 0.4],
      [x + leanX, y + h, z + leanZ],
    ],
    0.13 * scale,
    bark,
    { cls: CLS.wash, grainKind: 1 },
    6,
  );
  const ba = rnd() * Math.PI * 2;
  kit.tube(
    [
      [x + leanX * 0.55, y + h * 0.6, z + leanZ * 0.55],
      [x + leanX + Math.cos(ba) * 0.42 * scale, y + h * 0.96, z + leanZ + Math.sin(ba) * 0.42 * scale],
    ],
    0.075 * scale,
    bark,
    { cls: CLS.detail },
    5,
  );

  // 3 条抓地树根
  for (let r = 0; r < 3; r++) {
    const a = (r / 3) * Math.PI * 2 + rnd() * 0.6;
    const rl = (0.34 + rnd() * 0.16) * scale;
    kit.tube(
      [
        [x + Math.cos(a) * 0.05, y + 0.2 * scale, z + Math.sin(a) * 0.05],
        [x + Math.cos(a) * rl, y - 0.03, z + Math.sin(a) * rl],
      ],
      0.055 * scale,
      bark,
      { cls: CLS.detail },
      4,
    );
  }

  // 3–4 团错落渐变树冠（随风轻摇）
  const [cBot, cTop] = palette ?? TREE_PALETTES[idx % TREE_PALETTES.length];
  const cx = x + leanX, cy = y + h + 0.26 * scale, cz = z + leanZ;
  const mainR = (0.72 + rnd() * 0.18) * scale;
  kit.add(foliageBlob(mainR, idx * 3.1, cBot, cTop), '#FFFFFF', [cx, cy, cz], {
    cls: CLS.wash,
    sway: 0.55,
    keepColors: true,
    pigment: 0.9,
  });

  const subCount = 2 + (idx % 2);
  for (let k = 0; k < subCount; k++) {
    const sa = ba + k * 2.1 + 0.5;
    const sr = mainR * (0.56 + rnd() * 0.16);
    const ox = Math.cos(sa) * mainR * 0.58;
    const oz = Math.sin(sa) * mainR * 0.58;
    const oy = (k === 0 ? 0.36 : -0.1) * mainR;
    kit.add(foliageBlob(sr, idx * 7.3 + k * 11, cBot, cTop), '#FFFFFF', [cx + ox, cy + oy, cz + oz], {
      cls: CLS.wash,
      sway: 0.72,
      keepColors: true,
      pigment: 0.9,
    });
  }

  // 树下柔影（收集几何，由调用方合成一张网格）
  const sh = new THREE.CircleGeometry(1, 20);
  sh.rotateX(-Math.PI / 2);
  sh.scale(0.95 * scale, 1, 0.85 * scale);
  sh.translate(x, y + 0.03, z);
  shadows.push(sh);
}

/** 灌木与野花丛 */
export function addBushAndFlowers(
  kit: PaintKit,
  x: number,
  y: number,
  z: number,
  seed: number,
  withFlowers = true,
) {
  const rnd = lcg(seed);
  const [cBot, cTop] = TREE_PALETTES[seed % 4];
  const n = 2 + Math.floor(rnd() * 2);
  for (let i = 0; i < n; i++) {
    const r = 0.22 + rnd() * 0.14;
    const ox = (rnd() - 0.5) * 0.38;
    const oz = (rnd() - 0.5) * 0.38;
    kit.add(foliageBlob(r, seed + i * 5.7, cBot, cTop), '#FFFFFF', [x + ox, y + r * 0.55, z + oz], {
      cls: CLS.detail,
      sway: 0.35,
      keepColors: true,
    });
  }
  if (withFlowers) {
    const flowerCols = [PAL.cream, PAL.rose, PAL.ochre, '#A6D0EB'];
    const fc = flowerCols[seed % flowerCols.length];
    for (let i = 0; i < 4; i++) {
      kit.sphere(0.055 + rnd() * 0.025, 5, 4, fc, [
        x + (rnd() - 0.5) * 0.52,
        y + 0.22 + rnd() * 0.18,
        z + (rnd() - 0.5) * 0.52,
      ], { cls: CLS.detail });
    }
  }
}

/** 沿弧线搭建一段手作矮木栅栏 */
export function addFenceArc(
  kit: PaintKit,
  opts: {
    startA: number;
    endA: number;
    radiusMul: number;
    posts: number;
    rimR: (a: number) => number;
    topY: (x: number, z: number) => number;
    seed: number;
  },
) {
  const rnd = lcg(opts.seed);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= opts.posts; i++) {
    const a = opts.startA + (opts.endA - opts.startA) * (i / opts.posts);
    const rr = opts.rimR(a) * opts.radiusMul;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const y = opts.topY(x, z);
    pts.push(new THREE.Vector3(x, y, z));
    kit.box(0.08, 0.56 + rnd() * 0.08, 0.08, '#7A5B47', [x, y + 0.26, z], {
      cls: CLS.detail,
      rot: [(rnd() - 0.5) * 0.06, -a, (rnd() - 0.5) * 0.06],
      grainKind: 1,
    });
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const mid = a.clone().lerp(b, 0.5);
    const len = a.distanceTo(b);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    for (const ry of [0.22, 0.42]) {
      kit.box(0.05, 0.065, len + 0.04, '#947056', [mid.x, mid.y + ry, mid.z], {
        cls: CLS.detail,
        rot: [0, yaw, 0],
        grainKind: 1,
      });
    }
  }
}

/** 铁艺弯臂暖光路灯（配水彩暖光回弹与辉光） */
export function addStreetLamp(
  kit: PaintKit,
  glows: GlowLayer,
  x: number,
  y: number,
  z: number,
  yaw: number,
  registerBounce = true,
) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
    x + lx * c + lz * s,
    y + ly,
    z - lx * s + lz * c,
  ];
  // 石底座 + 铸铁灯杆 + 弯臂 + 挂灯罩 + 发光灯芯
  kit.cyl(0.14, 0.18, 0.2, 7, '#7B7480', pt(0, 0.1, 0), { cls: CLS.detail });
  kit.cyl(0.045, 0.065, 1.95, 6, '#433B52', pt(0, 1.12, 0), { cls: CLS.detail });
  kit.tube([pt(0, 2.02, 0), pt(0.22, 2.26, 0), pt(0.46, 2.12, 0)], 0.028, '#433B52', { cls: CLS.detail });
  kit.cone(0.18, 0.14, 6, '#433B52', pt(0.46, 2.04, 0), { cls: CLS.detail });
  kit.box(0.22, 0.28, 0.22, PAL.ochre, pt(0.46, 1.86, 0), { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE5A0' });
  kit.box(0.14, 0.05, 0.14, '#433B52', pt(0.46, 1.7, 0), { cls: CLS.detail });

  const lp = new THREE.Vector3(...pt(0.46, 1.86, 0));
  if (registerBounce) registerWorldLamp(lp, 4.6);
  glows.add(lp, 1.45, '#FFCE70', 0.98, 0.35);
}

/** 花树配色：暖粉（樱）、浅黄（桂） */
export const FLOWER_PALETTES: readonly [string, string][] = [
  ['#C27A8E', '#F2BCC6'],
  ['#B8964E', '#EFD98E'],
];

function shadowDisk(shadows: THREE.BufferGeometry[], x: number, y: number, z: number, sx: number, sz: number) {
  const sh = new THREE.CircleGeometry(1, 18);
  sh.rotateX(-Math.PI / 2);
  sh.scale(sx, 1, sz);
  sh.translate(x, y + 0.03, z);
  shadows.push(sh);
}

/** 一层松针：带噪声起伏的圆锥，底边略翘、上亮下深 */
function pineTier(r: number, h: number, seed: number, bot: THREE.Color, top: THREE.Color): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.ConeGeometry(r, h, 14, 4, false);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k);
    const a = Math.atan2(v.z, v.x);
    const rim = Math.max(0, -v.y / h + 0.5); // 0 顶 .. 1 底
    const n = n3(v.x * 2 + seed, v.y * 2, v.z * 2 - seed);
    const tuft = 1 + 0.16 * Math.sin(a * 7 + seed) * rim + (n - 0.5) * 0.22;
    v.x *= tuft;
    v.z *= tuft;
    if (rim > 0.95) v.y += 0.08 * h * Math.sin(a * 5 + seed); // 底边参差
    p.setXYZ(k, v.x, v.y, v.z);
    const c = bot.clone().lerp(top, 1 - rim * 0.85);
    cols.set([c.r, c.g, c.b], k * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

/** 水彩松柏：3–4 层错落松针 + 直挺树干 */
export function addPineTree(kit: PaintKit, shadows: THREE.BufferGeometry[], x: number, y: number, z: number, idx: number, scale = 1) {
  const rnd = lcg(idx * 211 + 7);
  const h = (2.6 + rnd() * 1.4) * scale;
  const bot = new THREE.Color(rnd() < 0.5 ? '#2F5A55' : '#365F4A'), top = new THREE.Color(rnd() < 0.5 ? '#5E8F72' : '#6E9A6A');
  kit.cyl(0.07 * scale, 0.12 * scale, h * 0.45, 6, '#6A4C3C', [x, y + h * 0.2, z], { cls: CLS.wash });
  const tiers = 3 + (idx % 2);
  for (let t = 0; t < tiers; t++) {
    const k = t / tiers;
    const r = (0.95 - k * 0.55) * scale * (0.9 + rnd() * 0.2);
    const th = (1.25 - k * 0.3) * scale;
    kit.add(pineTier(r, th, idx * 1.7 + t, bot, top), '#FFFFFF', [x + (rnd() - 0.5) * 0.08, y + h * 0.32 + k * h * 0.62, z + (rnd() - 0.5) * 0.08], {
      cls: CLS.wash, keepColors: true, sway: 0.35, pigment: 0.9,
    });
  }
  shadowDisk(shadows, x, y, z, 0.8 * scale, 0.75 * scale);
}

/** 临水垂柳：歪脖树干 + 下垂成条的柳冠（随风摆得最明显） */
export function addWillowTree(kit: PaintKit, shadows: THREE.BufferGeometry[], x: number, y: number, z: number, idx: number, scale = 1) {
  const rnd = lcg(idx * 97 + 3);
  const h = (1.5 + rnd() * 0.4) * scale;
  const lx = (rnd() - 0.5) * 0.6 * scale, lz = (rnd() - 0.5) * 0.6 * scale;
  kit.tube([[x, y - 0.05, z], [x + lx * 0.3, y + h * 0.55, z + lz * 0.3], [x + lx, y + h, z + lz]], 0.12 * scale, '#6E5444', { cls: CLS.wash }, 6);
  const r = 1.0 * scale;
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(r, 3);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(p.count * 3);
  const cTop = new THREE.Color('#B9C77C'), cBot = new THREE.Color('#6E9658');
  const v = new THREE.Vector3();
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k);
    const a = Math.atan2(v.z, v.x);
    v.y *= 0.8;
    if (v.y < 0) {
      // 柳条：按角度分成一缕一缕往下垂
      const strand = 0.5 + 0.5 * Math.sin(a * 9 + idx);
      v.y *= 1.5 + 0.9 * strand;
      v.x *= 1.05 + 0.1 * strand;
      v.z *= 1.05 + 0.1 * strand;
    }
    v.multiplyScalar(0.92 + 0.12 * n3(v.x * 1.5 + idx, v.y * 1.5, v.z * 1.5));
    p.setXYZ(k, v.x, v.y, v.z);
    const c = cBot.clone().lerp(cTop, THREE.MathUtils.smoothstep(v.y, -r * 1.5, r * 0.8));
    cols.set([c.r, c.g, c.b], k * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  kit.add(g, '#FFFFFF', [x + lx, y + h + 0.1 * scale, z + lz], { cls: CLS.wash, keepColors: true, sway: 0.9, pigment: 0.85 });
  shadowDisk(shadows, x + lx * 0.5, y, z + lz * 0.5, 1.0 * scale, 0.9 * scale);
}
