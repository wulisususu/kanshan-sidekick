/**
 * 主岛总装（M2「宏大山水骨架」）。
 *
 * 从远到近三层画卷：
 *   远景  两圈水彩雪山 / 青黛远峰，从云海里升起（mountains.ts）
 *   中景  云海 + 多层台地主岛（terrain.ts）+ 穿岛溪流、泉池、悬崖瀑布、小桥（water.ts）
 *         + 四座主题副岛与吊桥（islets.ts）+ 成片多品种林海（foliage.ts）
 *   近景  三间可进入的主屋（buildings.ts）、看山小广场、石径、路灯、栅栏
 * 全部 PaintKit 合批：零件上万，网格只有几十个。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GlowLayer } from '../painted/effects';
import { PaintKit } from '../painted/kit';
import { CLS, paintMaterial, paintMesh, resetWorldLamps, WORLD } from '../painted/materials';
import { buildFenchaTheater, buildMatouPavilion, buildPierAndBoat, buildTongluCottage } from './buildings';
import { addBushAndFlowers, addFenceArc, addPaintedTree, addPineTree, addStreetLamp, addWillowTree, FLOWER_PALETTES } from './foliage';
import { buildIslets, ropeBridge } from './islets';
import { buildMountains } from './mountains';
import { cloudPuffGeometry, roundRock } from './shapes';
import { buildCat, buildWalkers } from './life';
import { addPad, BOTTOM, CLIFF_DEPTH, cliffGeometry, pads, R, rimR, river, riverDist, slopeAt, terraceGeometry, topY, waterY } from './terrain';
import { buildSportsIslet, type SportsIslet } from './sports';
import { buildTown } from './town';
import { buildWater } from './water';

export { rimR, topY };
const PAL_BULB = '#FFE29A';

const fr = (x: number) => x - Math.floor(x);
const h3 = (x: number, y: number, z: number) => fr(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
function lcg(seed: number) {
  let s = seed >>> 0 || 77;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** 云海海面高度：主岛岩尖、瀑布、远山山脚都没入这里 */
export const CLOUD_Y = -16;

/**
 * 可点的功能地标（M4 三档交互）：
 *   overlay 第一档：不转场，轻滑镜 + 半透明宣纸浮层（随手问 / 今日看山报 / 高赞猜猜猜）
 *   room    第二档：推门 + 毛边转场进剧场（分岔剧场 / 同路人小屋）
 *   sit     静谧陪坐：滑镜去听雨亭，不弹任何窗
 *   play    第三档：飞渡吊桥上岛自由漫游，再点草地足球场开踢
 */
export type Tier = 'overlay' | 'room' | 'sit' | 'play';
export type LandmarkId = 'tonglu' | 'fencha' | 'matou' | 'book' | 'rain' | 'sports' | 'kanshan';
export interface Landmark {
  id: LandmarkId;
  tier: Tier;
  name: string;
  tagline: string;
  /** 射线检测对象（含不渲染的点选代理） */
  pick: THREE.Object3D[];
  /** 悬停时"站起来"一点的那组（建筑） */
  group?: THREE.Group;
  glows: THREE.Sprite[];
  /** 门口朝向（水平单位向量，岛坐标） */
  front: THREE.Vector3;
  /** 包围盒（岛坐标）：镜头按体量推进，不穿屋顶 */
  box: THREE.Box3;
}
/** 兼容旧名 */
export type Room = Landmark;

export interface Island {
  root: THREE.Group;
  /** 岛上自带的 6 处地标（广场刘看山由 main 补上：它是立牌，归 main 管） */
  landmarks: Landmark[];
  kanshanSpot: THREE.Vector3;
  sports: SportsIslet;
  /** 听雨亭座位 */
  rainSeat: THREE.Vector3;
  /** M7 岛的记忆灯：广场南沿 7 个纸灯笼的灯心（岛坐标）。灯笼本体进了 env 合批，亮不亮只靠辉光层 */
  lampSpots: THREE.Vector3[];
  /** 屋檐避雨区（xyz 檐口中心，w 半径）：雨系统据此在檐下不下雨 */
  shelters: THREE.Vector4[];
  update(t: number): void;
}

// ---------- 布局：先登记平地，再造地形 ----------
const HOUSES = {
  tonglu: { x: -4.4, z: 4.2, ry: 0.35, s: 1.1, pad: 2.9 },
  fencha: { x: 0.4, z: -6.4, ry: -0.1, s: 1.12, pad: 3.3 },
  matou: { x: 8.4, z: 3.2, ry: -0.75, s: 1.05, pad: 3.0 },
} as const;
const PLAZA = new THREE.Vector2(1.6, 4.0);
const PIER_ANGLE = 0.32;

function setupPads() {
  pads.length = 0;
  for (const h of Object.values(HOUSES)) addPad(h.x, h.z, h.pad);
  addPad(PLAZA.x, PLAZA.y, 2.5);
}

/** 点到线段距离（xz） */
function segDist(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2) {
  const ab = b.clone().sub(a), t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / ab.lengthSq()));
  return p.distanceTo(a.clone().add(ab.multiplyScalar(t)));
}

/** 云海海面：同心环网格，低频起伏，颜色跟天气云色走 */
function cloudSeaGeometry(radius = 300, rings = 40, segs = 96): THREE.BufferGeometry {
  const pos: number[] = [0, 0, 0], cols: number[] = [1, 1, 1], idx: number[] = [];
  for (let r = 1; r <= rings; r++) {
    const rr = radius * Math.pow(r / rings, 1.6); // 近处密、远处疏
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      pos.push(x, 1.4 * Math.sin(x * 0.11 + 1.3) * Math.cos(z * 0.09) + 0.8 * Math.sin(x * 0.27 - z * 0.21), z);
      const v = 0.9 + 0.1 * Math.sin(x * 0.13 + z * 0.07);
      cols.push(v, v, v);
    }
  }
  for (let s = 0; s < segs; s++) idx.push(0, 1 + ((s + 1) % segs), 1 + s);
  for (let r = 1; r < rings; r++) for (let s = 0; s < segs; s++) {
    const i0 = 1 + (r - 1) * segs + s, i1 = 1 + (r - 1) * segs + ((s + 1) % segs);
    idx.push(i0, i1, i1 + segs, i0, i1 + segs, i0 + segs);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildIsland(glows: GlowLayer, opts: { low?: boolean } = {}): Island {
  resetWorldLamps();
  setupPads();
  const root = new THREE.Group();
  const rnd = lcg(2026);

  // ---- 岛体：台地草坡 + 阶梯岩崖 ----
  root.add(
    paintMesh(terraceGeometry(), { color: '#FFFFFF', cls: CLS.fill, pigment: 0.9, vertexColors: true, grainKind: 3 }),
    paintMesh(cliffGeometry(), { color: '#FFFFFF', cls: CLS.fill, pigment: 1.1, vertexColors: true, grainKind: 2 }),
  );

  const env = new PaintKit();
  const shadows: THREE.BufferGeometry[] = [];

  // 崖壁嵌石与垂藤
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + rnd() * 0.22;
    const t = 0.14 + rnd() * 0.4;
    const base = rimR(a);
    const edgeTop = topY(Math.cos(a) * base, Math.sin(a) * base);
    const rr = base * (1 - t * 0.42) * 0.97;
    const y = BOTTOM - CLIFF_DEPTH * t + edgeTop * (1 - t) * 0.6;
    const col = ['#9C7B5E', '#826758', '#735D5B'][i % 3];
    env.add(roundRock(0.7 + rnd() * 0.8, i * 3.7 + 1, col), '#FFFFFF', [Math.cos(a) * rr, y, Math.sin(a) * rr], {
      cls: CLS.fill, keepColors: true, grainKind: 2,
      scale: [0.9 + rnd() * 0.4, 1.4 + rnd() * 1.1, 0.85 + rnd() * 0.4], rot: [rnd() * 0.5, -a, rnd() * 0.5],
    });
  }
  // 垂藤：贴着崖面自然弯曲下垂，沿途挂几簇小叶（不是直棍）
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + rnd() * 0.3;
    const rr = rimR(a) * 0.985;
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr, y0 = topY(x, z) - 0.04;
    const len = 1.8 + rnd() * 2.8, vine = i % 3 !== 0;
    const ox = Math.cos(a), oz = Math.sin(a), sx = -oz, sz = ox; // 朝外、沿崖
    const swing = (rnd() - 0.5) * 1.2, ph = rnd() * 6;
    const pts: [number, number, number][] = [];
    for (let k = 0; k <= 7; k++) {
      const t = k / 7;
      const bulge = 0.18 * Math.sin(t * Math.PI) + 0.05; // 先鼓出崖沿，再贴回去
      const side = swing * Math.sin(t * 2.4 + ph) * t * 0.5;
      pts.push([x + ox * bulge + sx * side, y0 - len * t, z + oz * bulge + sz * side]);
    }
    env.tube(pts, vine ? 0.035 : 0.03, vine ? '#5A8657' : '#745640', { cls: CLS.detail, sway: 0.5 }, 4);
    if (vine) {
      for (let k = 1; k <= 6; k += 1 + (k % 2)) {
        const p = pts[k];
        const leaf = new THREE.IcosahedronGeometry(0.11 + rnd() * 0.08, 1);
        env.add(leaf, k % 2 ? '#6E9A5C' : '#5C8A54', [p[0] + ox * 0.05, p[1], p[2] + oz * 0.05], { cls: CLS.detail, sway: 0.6, scale: [1.3, 0.8, 1] });
      }
    }
  }

  // ---- 三间主屋 ----
  const place = (h: (typeof HOUSES)[keyof typeof HOUSES]) => (g: THREE.Group) => {
    g.position.set(h.x, topY(h.x, h.z) - 0.05, h.z);
    g.rotation.y = h.ry;
    g.scale.setScalar(h.s);
  };
  const r1 = buildTongluCottage(glows, place(HOUSES.tonglu));
  const r2 = buildFenchaTheater(glows, place(HOUSES.fencha));
  const r3 = buildMatouPavilion(glows, place(HOUSES.matou));
  const meta = (g: THREE.Group) => {
    g.updateMatrixWorld(true);
    const box = new THREE.Box3();
    g.children.forEach((c) => { if ((c as THREE.Mesh).isMesh && c.userData.normalMat) box.expandByObject(c); });
    return { front: new THREE.Vector3(Math.sin(g.rotation.y), 0, Math.cos(g.rotation.y)), box };
  };
  const rooms: Landmark[] = [
    { id: 'tonglu', tier: 'room', name: '同路人小屋', tagline: '心事剧场：今晚哪扇窗还亮着，看山记得', group: r1.group, pick: [r1.group], glows: r1.glows, ...meta(r1.group) },
    { id: 'fencha', tier: 'room', name: '分岔剧场', tagline: '这里不判对错，只看看走过每条路的人提醒你什么', group: r2.group, pick: [r2.group], glows: r2.glows, ...meta(r2.group) },
    { id: 'matou', tier: 'overlay', name: '热榜码头', tagline: '今日看山报：不离岛，摊开一张纸看看岛外', group: r3.group, pick: [r3.group], glows: r3.glows, ...meta(r3.group) },
  ];
  for (const r of rooms) root.add(r.group!);
  const shelters = rooms.map((r) => {
    const c = r.box.getCenter(new THREE.Vector3()), sz = r.box.getSize(new THREE.Vector3());
    return new THREE.Vector4(c.x, r.box.min.y + sz.y * 0.45, c.z, Math.max(sz.x, sz.z) * 0.55);
  });
  const door = (r: Room, out = 2.3) => {
    const c = r.box.getCenter(new THREE.Vector3());
    return new THREE.Vector2(c.x + r.front.x * out, c.z + r.front.z * out);
  };

  // ---- 码头栈桥 + 云海小船 ----
  const pierR = rimR(PIER_ANGLE) - 0.8;
  const pierY = topY(Math.cos(PIER_ANGLE) * pierR, Math.sin(PIER_ANGLE) * pierR) - 0.06;
  const { pier, boat, boatBase } = buildPierAndBoat({ pierAngle: PIER_ANGLE, rimR, topY, bottomY: pierY - 0.6 }, glows);
  root.add(pier, boat);
  const pierStart = new THREE.Vector2(Math.cos(PIER_ANGLE) * pierR, Math.sin(PIER_ANGLE) * pierR);
  const pierEnd = new THREE.Vector3(pierStart.x + Math.cos(PIER_ANGLE) * 3.7, pierY + 0.05, pierStart.y + Math.sin(PIER_ANGLE) * 3.7);

  // ---- 水系：溪流、泉池、瀑布、两座小桥 ----
  const westHead = (() => { const a = 3.0, rr = rimR(a) - 0.7; return new THREE.Vector2(Math.cos(a) * rr, Math.sin(a) * rr); })();
  const water = buildWater({ cloudY: CLOUD_Y, bridgeAt: [new THREE.Vector2(1.2, -1.3), new THREE.Vector2(-6.9, 2.1)] });
  root.add(water.group);
  const [archBridge, plankBridge] = water.bridges;

  // ---- 石径：广场通往三间屋、过桥、去码头、去西边吊桥 ----
  const paths: [THREE.Vector2, THREE.Vector2][] = [];
  const stonePath = (pts: THREE.Vector2[], width = 1) => {
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1];
      paths.push([a, b]);
      const n = Math.max(2, Math.round(a.distanceTo(b) / 0.62));
      const dir = b.clone().sub(a).normalize();
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const wig = Math.sin((s * 7 + k) * 1.9) * 0.18 * width;
        const x = a.x + (b.x - a.x) * t - dir.y * wig, z = a.y + (b.y - a.y) * t + dir.x * wig;
        if (riverDist(x, z).d < 1.0) continue; // 水里不铺，桥接上
        if (slopeAt(x, z) > 0.45) {
          // 陡坎上改成一级级石阶
          env.box(1.05 * width, 0.1, 0.46, '#D6C8AE', [x, topY(x, z) + 0.01, z], { cls: CLS.detail, rot: [0, Math.atan2(dir.x, dir.y), 0], vary: 0.08 });
          continue;
        }
        env.cyl(0.27 + rnd() * 0.08, 0.31 + rnd() * 0.08, 0.08, 8, '#E5D7BC', [x, topY(x, z) + 0.03, z], {
          cls: CLS.detail, scale: [1.15 * width, 1, 0.82], rot: [0, rnd() * Math.PI, 0], vary: 0.09,
        });
      }
    }
  };
  /** 桥的两头：near = 靠近 p 的那头 */
  const ends = (b: { pos: THREE.Vector3; dir: THREE.Vector2 }, p: THREE.Vector2) => {
    const c = new THREE.Vector2(b.pos.x, b.pos.z);
    const s = b.dir.dot(p.clone().sub(c)) > 0 ? 1 : -1;
    return { near: c.clone().add(b.dir.clone().multiplyScalar(2.1 * s)), far: c.clone().add(b.dir.clone().multiplyScalar(-2.1 * s)) };
  };
  const plaza = PLAZA.clone();
  stonePath([plaza, door(rooms[0])]);
  stonePath([plaza, door(rooms[2])]);
  const arch = ends(archBridge, plaza);
  stonePath([plaza, arch.near]);
  stonePath([arch.far, door(rooms[1])]);
  stonePath([door(rooms[2], -0.2).add(new THREE.Vector2(1.6, 0.6)), pierStart], 0.8);
  const tongluFront = door(rooms[0]);
  const plank = ends(plankBridge, tongluFront);
  stonePath([tongluFront, plank.near], 0.8);
  stonePath([plank.far, westHead], 0.8);

  // 看山小广场：几块宽大的暖色石板
  const kanshanSpot = new THREE.Vector3(PLAZA.x, topY(PLAZA.x, PLAZA.y), PLAZA.y);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3, rr = 0.7 + (i % 2) * 0.35;
    const sx = PLAZA.x + Math.cos(a) * rr, sz = PLAZA.y + Math.sin(a) * rr;
    env.cyl(0.36, 0.4, 0.08, 8, '#E7DAC0', [sx, topY(sx, sz) + 0.02, sz], { cls: CLS.detail, scale: [1.15, 1, 0.85], rot: [0, a, 0], vary: 0.08 });
  }

  // ---- M7 岛的记忆灯：广场南沿一排 7 盏小纸灯笼（不亮时就是安静的木桩 + 纸罩；亮灯只走辉光层，不占墙面回弹名额） ----
  const lampSpots: THREE.Vector3[] = [];
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * (0.22 + (i / 6) * 0.56), rr = 2.2 + (i % 2) * 0.12;
    const x = PLAZA.x + Math.cos(a) * rr, z = PLAZA.y + Math.sin(a) * rr, y = topY(x, z);
    env.cyl(0.035, 0.045, 0.62, 6, '#5A4636', [x, y + 0.31, z], { cls: CLS.detail });
    env.cyl(0.09, 0.075, 0.2, 8, '#EADCC2', [x, y + 0.72, z], { cls: CLS.detail, vary: 0.05 });
    env.cyl(0.05, 0.1, 0.05, 8, '#6A4A3A', [x, y + 0.845, z], { cls: CLS.detail });
    lampSpots.push(new THREE.Vector3(x, y + 0.72, z));
  }

  // ---- 路灯：广场两盏、拱桥头、木桥头 ----
  const lamp = (p: THREE.Vector2, yaw: number) => addStreetLamp(env, glows, p.x, topY(p.x, p.y), p.y, yaw, true);
  lamp(new THREE.Vector2(PLAZA.x - 2.1, PLAZA.y + 0.9), 0.35);
  lamp(new THREE.Vector2(PLAZA.x + 2.2, PLAZA.y - 0.6), 2.6);
  lamp(arch.near.clone().add(new THREE.Vector2(0.9, 0.3)), -1.2);
  lamp(plank.near.clone().add(new THREE.Vector2(0.4, 0.8)), 0.8);

  // ---- 沿岛沿的矮木栅栏（南沿低台、东北） ----
  addFenceArc(env, { startA: 1.2, endA: 1.95, radiusMul: 0.93, posts: 9, rimR, topY, seed: 801 });
  addFenceArc(env, { startA: -1.2, endA: -0.55, radiusMul: 0.92, posts: 7, rimR, topY, seed: 802 });

  // ---- 陪衬屋群：依山傍水，自动避开主屋、路、溪、门前视线走廊 ----
  const viewLanes = rooms.map((r) => [door(r, 1.5), door(r, 9)] as [THREE.Vector2, THREE.Vector2]);
  // 去运动副岛的吊桥桥头（东北高台岛沿）
  const SPORTS_A = -0.36;
  const sportsHead = (() => { const rr = rimR(SPORTS_A) - 0.75; return new THREE.Vector2(Math.cos(SPORTS_A) * rr, Math.sin(SPORTS_A) * rr); })();
  const keepClear = [westHead, pierStart, sportsHead];
  const nearestOnPaths = (x: number, z: number) => {
    const p = new THREE.Vector2(x, z);
    let best = p.clone(), bd = 1e9;
    for (const [a, b] of paths) {
      const ab = b.clone().sub(a), t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / ab.lengthSq()));
      const q = a.clone().add(ab.multiplyScalar(t)), d = q.distanceTo(p);
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  };
  const town = buildTown(glows, {
    ok(x, z, r, waterside) {
      const p = new THREE.Vector2(x, z);
      if ((p.length() + r) / rimR(Math.atan2(z, x)) > 0.9) return false;
      if (pads.some((pd) => Math.hypot(x - pd.x, z - pd.z) < pd.r + r + 0.2)) return false;
      const rd = riverDist(x, z).d;
      if (waterside ? rd < 1.55 || rd > 2.35 : rd < r + 0.6) return false;
      if (paths.some(([a, b]) => segDist(p, a, b) < r + 0.3)) return false;
      if (viewLanes.some(([a, b]) => segDist(p, a, b) < r + 1.2)) return false;
      if (keepClear.some((k) => k.distanceTo(p) < r + 1.4)) return false;
      if (waterside) return true;
      const ys = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].map(([dx, dz]) => topY(x + dx * 0.8, z + dz * 0.8));
      return Math.max(...ys) - Math.min(...ys) < 0.95;
    },
    topY,
    waterY,
    nearestPath: nearestOnPaths,
    nearestRiver(x, z) {
      let best = river.pts[0], bd = 1e9;
      for (const q of river.pts) { const d = Math.hypot(q.x - x, q.y - z); if (d < bd) { bd = d; best = q; } }
      return best.clone();
    },
  }, arch.far);
  root.add(town.group);
  for (const [a, b] of town.links) if (a.distanceTo(b) > 0.4) stonePath([a, b], 0.7);
  if (town.book) {
    const g = town.book.group;
    const box = new THREE.Box3();
    g.children.forEach((c) => box.expandByObject(c));
    rooms.push({ id: 'book', tier: 'overlay', name: '旧书店 · 高赞猜猜猜', tagline: '猜猜哪一条回答收获了高赞', group: g, pick: [g], glows: town.book.glows, front: town.book.front, box });
  }
  // 运动副岛桥头 → 接进镇上的路
  {
    const to = nearestOnPaths(sportsHead.x, sportsHead.y);
    if (to.distanceTo(sportsHead) < 7) stonePath([sportsHead.clone().add(sportsHead.clone().normalize().multiplyScalar(-0.6)), to], 0.75);
  }

  // ---- 街灯（只有光晕，不占墙面回弹名额）+ 广场上空的灯串 ----
  const softLamp = (p: THREE.Vector2, yaw: number) => addStreetLamp(env, glows, p.x, topY(p.x, p.y), p.y, yaw, false);
  const mid = (a: THREE.Vector2, b: THREE.Vector2, t = 0.5, off = 0.9) => {
    const d = b.clone().sub(a).normalize();
    return a.clone().lerp(b, t).add(new THREE.Vector2(-d.y, d.x).multiplyScalar(off));
  };
  softLamp(mid(plaza, door(rooms[2]), 0.55), 1.4);
  softLamp(mid(arch.far, door(rooms[1]), 0.5, -0.9), 0.2);
  softLamp(mid(door(rooms[2], -0.2).add(new THREE.Vector2(1.6, 0.6)), pierStart, 0.6), -0.6);
  softLamp(mid(plank.far, westHead, 0.5), 2.2);
  softLamp(sportsHead.clone().add(new THREE.Vector2(-0.9, -0.9)), -0.4);
  {
    const p1 = new THREE.Vector2(PLAZA.x - 2.3, PLAZA.y - 1.6), p2 = new THREE.Vector2(PLAZA.x + 2.4, PLAZA.y - 2.0);
    const y1 = topY(p1.x, p1.y), y2 = topY(p2.x, p2.y);
    for (const [p, y] of [[p1, y1], [p2, y2]] as const) env.cyl(0.04, 0.05, 2.5, 6, '#5A4636', [p.x, y + 1.25, p.y], { cls: CLS.detail });
    const pts: [number, number, number][] = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      pts.push([p1.x + (p2.x - p1.x) * t, y1 + (y2 - y1) * t + 2.42 - 0.5 * Math.sin(Math.PI * t), p1.y + (p2.y - p1.y) * t]);
    }
    env.tube(pts, 0.012, '#4A3D52', { cls: CLS.detail }, 3);
    for (let k = 1; k < 12; k++) {
      const [x, y, z] = pts[k];
      env.sphere(0.06, 6, 5, k % 3 === 0 ? '#FFB27A' : PAL_BULB, [x, y - 0.08, z], { cls: CLS.bare, emissive: 1, emissiveColor: k % 3 === 0 ? '#FFC290' : '#FFE6A8' });
      if (k % 4 === 2) glows.add(new THREE.Vector3(x, y - 0.08, z), 0.45, '#FFD490', 0.55, 0.3);
    }
  }
  // 码头岸边小品：木箱、酒桶、缆桩
  {
    const base = pierStart.clone().add(new THREE.Vector2(-0.9, -1.3));
    const by = topY(base.x, base.y);
    env.box(0.5, 0.42, 0.5, '#A27954', [base.x, by + 0.21, base.y], { cls: CLS.detail, rot: [0, 0.3, 0], grainKind: 1 });
    env.box(0.4, 0.34, 0.4, '#8E6848', [base.x + 0.15, by + 0.6, base.y - 0.05], { cls: CLS.detail, rot: [0, 0.9, 0], grainKind: 1 });
    for (let k = 0; k < 2; k++) env.cyl(0.2, 0.2, 0.48, 10, '#7A5640', [base.x - 0.6 - k * 0.45, by + 0.24, base.y + 0.3], { cls: CLS.detail, grainKind: 1 });
    env.cyl(0.08, 0.1, 0.5, 7, '#5A4134', [pierStart.x + 0.3, by + 0.25, pierStart.y + 1.1], { cls: CLS.detail });
  }

  // ---- 副岛与吊桥 ----
  const islets = buildIslets(glows, shadows);
  root.add(islets.group);
  const sports = buildSportsIslet(glows, shadows);
  root.add(sports.group);
  const bridgeKit = new PaintKit();
  ropeBridge(bridgeKit, new THREE.Vector3(westHead.x, topY(westHead.x, westHead.y), westHead.y), islets.ends.rain, 1.1);
  ropeBridge(bridgeKit, pierEnd, islets.ends.chime, 1.4);
  ropeBridge(bridgeKit, new THREE.Vector3(sportsHead.x, topY(sportsHead.x, sportsHead.y), sportsHead.y), sports.bridgeEnd, 1.0);
  bridgeKit.finish(root);
  // 听雨亭副岛：点选代理（不渲染）
  const rainPick = new THREE.Mesh(new THREE.BoxGeometry(8.4, 4.5, 8.4), new THREE.MeshBasicMaterial({ visible: false }));
  rainPick.position.set(islets.defs.rain.x, islets.defs.rain.y + 1.4, islets.defs.rain.z);
  rainPick.updateMatrixWorld();
  rooms.push({
    id: 'rain', tier: 'sit', name: '听雨亭', tagline: '屋檐下：什么也不做，陪看山看一会儿雨', pick: [rainPick], glows: [],
    front: new THREE.Vector3(1, 0, 0), box: new THREE.Box3().setFromObject(rainPick),
  });
  rooms.push({
    id: 'sports', tier: 'play', name: '看山运动公园', tagline: '飞过吊桥上岛逛逛：足球场、红土篮球场、看台与松林', pick: sports.pick, glows: sports.glows,
    front: new THREE.Vector3(0, 0, 1), box: new THREE.Box3().setFromCenterAndSize(sports.venue.center.clone().add(new THREE.Vector3(1, 1, -6.4)), new THREE.Vector3(22, 3, 27)),
  });

  // ---- 林海：按区域成片，避开屋、路、溪、岛沿 ----
  const blocked = (x: number, z: number, riverGap = 1.5) => {
    const p = new THREE.Vector2(x, z);
    if (p.length() / rimR(Math.atan2(z, x)) > 0.92) return true;
    if (pads.some((pd) => Math.hypot(x - pd.x, z - pd.z) < pd.r + 0.5)) return true;
    if (riverDist(x, z).d < riverGap) return true;
    if (paths.some(([a, b]) => segDist(p, a, b) < 1.0)) return true;
    // 门前视线走廊：进屋镜头从这里推进，不能有树挡在前面
    if (viewLanes.some(([a, b]) => segDist(p, a, b) < 2.4)) return true;
    if (town.lots.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + 0.45)) return true;
    if (Math.hypot(x - sportsHead.x, z - sportsHead.y) < 2.2) return true;
    return Math.hypot(x - river.source.x, z - river.source.y) < 2.0;
  };
  let treeId = 1;
  const scatter = (n: number, cx: number, cz: number, rad: number, plant: (x: number, z: number, i: number) => void, seed: number, gap = 1.5) => {
    const r2 = lcg(seed);
    const spots: THREE.Vector2[] = [];
    for (let tries = 0; spots.length < n && tries < n * 60; tries++) {
      const a = r2() * Math.PI * 2, rr = Math.sqrt(r2()) * rad;
      const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      const p = new THREE.Vector2(x, z);
      if (blocked(x, z) || spots.some((s) => s.distanceTo(p) < gap)) continue;
      plant(x, z, spots.length);
      spots.push(p);
    }
  };
  const pine = (x: number, z: number) => addPineTree(env, shadows, x, topY(x, z) - 0.02, z, treeId++, 0.85 + h3(x, z, 1) * 0.45);
  const broad = (x: number, z: number) => addPaintedTree(env, shadows, x, topY(x, z) - 0.02, z, treeId++, 0.95 + h3(x, z, 2) * 0.35);
  const flower = (x: number, z: number, i: number) => addPaintedTree(env, shadows, x, topY(x, z) - 0.02, z, treeId++, 0.85, FLOWER_PALETTES[i % 2]);
  scatter(15, -6.5, -7.2, 4.6, pine, 11);                                                   // 西北高丘：松林
  scatter(10, 5.5, -8.0, 4.5, (x, z, i) => (i % 3 === 0 ? pine(x, z) : broad(x, z)), 12);   // 东北高台：松阔混交
  scatter(5, -3.5, -9.5, 3.0, broad, 13);                                                   // 剧场身后
  scatter(6, 11.0, -1.5, 3.0, broad, 14);                                                   // 码头身后
  scatter(4, -4.5, 10.0, 3.0, (x, z, i) => (i % 2 === 0 ? flower(x, z, i) : broad(x, z)), 15); // 南沿低台两侧（中间留出看广场的视线）
  scatter(4, 7.0, 9.0, 2.8, (x, z, i) => (i % 2 === 0 ? broad(x, z) : flower(x, z, i)), 19);
  scatter(5, -10.5, -3.5, 2.8, (x, z, i) => (i % 2 ? pine(x, z) : broad(x, z)), 16);        // 西沿
  scatter(2, -1.8, 7.4, 1.6, flower, 17);                                                   // 广场边花树
  scatter(2, 5.2, 6.6, 1.6, flower, 18);
  // M3：屋群之间、岛沿一圈补林，让小镇"长在林子里"
  scatter(6, 0.5, -11.0, 3.2, (x, z, i) => (i % 2 ? pine(x, z) : broad(x, z)), 31);  // 北沿
  scatter(5, 12.0, 4.5, 2.6, broad, 32);                                              // 东沿码头两侧
  scatter(5, -11.8, 3.5, 2.8, (x, z, i) => (i % 3 === 0 ? flower(x, z, i) : broad(x, z)), 33); // 西南溪口
  scatter(4, -6.8, 11.2, 2.4, (x, z, i) => (i % 2 ? broad(x, z) : flower(x, z, i)), 34); // 茶寮旁
  scatter(4, 9.5, 8.8, 2.4, broad, 35);                                               // 东南
  scatter(4, -9.0, -6.5, 2.4, pine, 36);                                              // 西北坡下
  // 临水垂柳：沿溪两岸交替
  for (let i = 12; i < river.pts.length - 6; i += 19) {
    const p = river.pts[i], q = river.pts[i + 2];
    const n = new THREE.Vector2(-(q.y - p.y), q.x - p.x).normalize();
    const side = i % 2 ? 1 : -1;
    const x = p.x + n.x * 1.9 * side, z = p.y + n.y * 1.9 * side;
    if (blocked(x, z, 1.4)) continue;
    addWillowTree(env, shadows, x, topY(x, z) - 0.02, z, treeId++, 0.9 + h3(x, z, 3) * 0.25);
  }
  // 灌木花丛与散石
  scatter(18, 0, 0, R * 0.9, (x, z, i) => addBushAndFlowers(env, x, topY(x, z) - 0.02, z, 600 + i * 19, i % 3 !== 2), 21, 1.2);
  scatter(18, 0, 0, R * 0.9, (x, z, i) => env.add(roundRock(0.16 + h3(x, z, 4) * 0.16, i * 5.3 + 9, '#9E9386', 1), '#FFFFFF', [x, topY(x, z) + 0.04, z], {
    cls: CLS.detail, keepColors: true, scale: [1.2, 0.68, 0.95], rot: [0, i, 0],
  }), 22, 1.0);

  env.finish(root);
  const shadowMesh = new THREE.Mesh(mergeGeometries(shadows, false)!, paintMaterial({ color: '#34304B', cls: CLS.bare, opacity: 0.2, pigment: 0.2 }));
  shadowMesh.renderOrder = 1;
  root.add(shadowMesh);

  // 看山脚底柔影
  const ks = new THREE.Mesh(new THREE.CircleGeometry(1, 24), paintMaterial({ color: '#37324D', cls: CLS.bare, opacity: 0.22, pigment: 0.2 }));
  ks.rotation.x = -Math.PI / 2;
  ks.scale.set(1.1, 0.66, 1);
  ks.position.copy(kanshanSpot).add(new THREE.Vector3(0, 0.025, 0));
  ks.renderOrder = 1;
  root.add(ks);

  // ---- 云海：起伏的海面 + 浮在上面的云团 + 远山腰的云带（全部随天气变色） ----
  const sea = paintMesh(cloudSeaGeometry(), { color: '#FFFFFF', cls: CLS.fill, vertexColors: true, cloudTint: 1, pigment: 0.7 });
  sea.position.y = CLOUD_Y - 0.6;
  root.add(sea);
  const cloudKit = new PaintKit();
  // 远处的云团用低细分（看不出区别，三角面少四倍）
  const puff = (seed: number, radius: number, x: number, y: number, z: number) => {
    for (const g of cloudPuffGeometry(radius, seed, Math.hypot(x, z) > 40 ? 1 : 2)) cloudKit.add(g, '#FFFFFF', [x, y, z], { cls: CLS.fill, keepColors: true, cloudTint: 1, pigment: 0.6 });
  };
  const nSea = opts.low ? 26 : 42;
  for (let i = 0; i < nSea; i++) {
    const a = h3(i, 4, 4) * Math.PI * 2, rr = 17 + h3(i, 5, 5) * 50;
    puff(i, 1.8 + h3(i, 6, 6) * 2.4, Math.cos(a) * rr, CLOUD_Y + 0.2 + h3(i, 7, 7) * 1.2, Math.sin(a) * rr);
  }
  for (let i = 0; i < 4; i++) {
    const a = h3(i, 9, 1) * Math.PI * 2, rr = 55 + h3(i, 9, 2) * 25;
    puff(i + 40, 1.8 + h3(i, 9, 3) * 1.4, Math.cos(a) * rr, 8 + h3(i, 9, 4) * 8, Math.sin(a) * rr);
  }
  // 远山腰的云带：暴雨时像乌云压峰，晚霞时被染成橘粉
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + h3(i, 3, 3) * 0.3, rr = 130 + h3(i, 3, 4) * 45;
    puff(i + 80, 5 + h3(i, 3, 5) * 4, Math.cos(a) * rr, -13 + h3(i, 3, 6) * 6, Math.sin(a) * rr);
  }
  const clouds = cloudKit.finish();
  root.add(clouds);
  // 瀑布落进云海处的水雾（不随云团转）
  const mistKit = new PaintKit();
  for (let i = 0; i < 4; i++) {
    for (const g of cloudPuffGeometry(1.4 + i * 0.3, 200 + i)) {
      mistKit.add(g, '#FFFFFF', [water.fallBottom.x + (i - 1.5) * 1.1, CLOUD_Y + 0.6 + i * 0.35, water.fallBottom.z + (i % 2) * 0.8], { cls: CLS.fill, keepColors: true, cloudTint: 0.45, pigment: 0.5 });
    }
  }
  mistKit.finish(root);

  // ---- 微活物：门廊下打盹的小猫、雨中撑伞的人 ----
  const cat = buildCat();
  {
    const g = r1.group;
    g.updateMatrixWorld(true);
    cat.position.copy(new THREE.Vector3(-0.05, 0.3, 1.66).applyMatrix4(g.matrixWorld));
    cat.rotation.y = g.rotation.y + 0.5;
    cat.scale.setScalar(1.15);
    root.add(cat);
  }
  const edge = (to: THREE.Vector2) => plaza.clone().add(to.clone().sub(plaza).normalize().multiplyScalar(1.8));
  const walkers = buildWalkers([
    [edge(door(rooms[0])), door(rooms[0])],
    [edge(door(rooms[2])), door(rooms[2])],
    [arch.far, door(rooms[1])],
  ], topY);
  root.add(walkers.group);

  // ---- 远山 ----
  root.add(buildMountains({ base: CLOUD_Y - 28, mistY: CLOUD_Y - 1, low: opts.low }));

  return {
    root,
    landmarks: rooms,
    kanshanSpot,
    sports,
    rainSeat: islets.rainSeat,
    lampSpots,
    shelters,
    update(t: number) {
      const wind = WORLD.uWind.value;
      clouds.rotation.y = t * (0.004 + wind * 0.006);
      islets.update(t);
      const waveK = 1 + wind * 2.1;
      boat.position.y = boatBase.y + Math.sin(t * (1.15 + wind * 0.8)) * 0.12 * waveK;
      boat.rotation.z = Math.sin(t * (0.95 + wind * 0.7) + 1) * 0.045 * waveK;
      boat.rotation.x = Math.cos(t * (0.8 + wind * 0.5)) * 0.03 * waveK;
      // 主岛静止（墨线不爬）；漂浮感交给浮石、云、船
      root.position.y = 0;
      WORLD.uIslandY.value = 0;
      r1.update?.(t);
      town.update(t);
      walkers.update(t);
      cat.scale.y = 1.15 * (1 + 0.035 * Math.sin(t * 1.7)); // 呼吸
    },
  };
}
