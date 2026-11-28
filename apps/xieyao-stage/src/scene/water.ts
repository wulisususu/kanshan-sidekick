/**
 * 水系（M2）：穿岛溪流、源头泉池、落入云海的悬崖瀑布、跨溪的小桥。
 */
import * as THREE from 'three';
import { PaintKit } from '../painted/kit';
import { CLS, normalMaterial, waterMaterial } from '../painted/materials';
import { RIVER_HALF_W, river, topY, waterY } from './terrain';

/** 沿中线拉一条带 uv 的水带：u 横向 0..1，v 顺流累计长度 */
function ribbon(center: THREE.Vector3[], halfW: (i: number) => number, side: (i: number) => THREE.Vector3): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let acc = 0;
  center.forEach((c, i) => {
    if (i > 0) acc += c.distanceTo(center[i - 1]);
    const s = side(i).multiplyScalar(halfW(i));
    pos.push(c.x - s.x, c.y - s.y, c.z - s.z, c.x + s.x, c.y + s.y, c.z + s.z);
    uv.push(0, acc, 1, acc);
    if (i > 0) {
      const a = (i - 1) * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface WaterSystem {
  group: THREE.Group;
  /** 瀑布底部（落进云海处），给水雾云团定位 */
  fallBottom: THREE.Vector3;
  /** 小桥位置（岛坐标）与走向，给小路接上 */
  bridges: { pos: THREE.Vector3; dir: THREE.Vector2 }[];
}

export function buildWater(opts: { cloudY: number; bridgeAt: THREE.Vector2[] }): WaterSystem {
  const group = new THREE.Group();

  // ---- 溪流：顺台地流下，过坎处成小跌水 ----
  const P = river.pts;
  const center = P.map((p) => new THREE.Vector3(p.x, waterY(p.x, p.y), p.y));
  // 泉眼处更窄，往下游渐宽
  const n = center.length;
  const halfW = (i: number) => RIVER_HALF_W * (0.55 + 0.45 * Math.min(1, i / (n * 0.25)));
  const side = (i: number) => {
    const a = center[Math.max(0, i - 1)], b = center[Math.min(n - 1, i + 1)];
    return new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize();
  };
  const riverMesh = new THREE.Mesh(ribbon(center, halfW, side), waterMaterial({ flow: 0.55 }));
  riverMesh.userData.normalMat = normalMaterial(CLS.fill, 0, false, true);
  group.add(riverMesh);

  // ---- 源头泉池：一汪圆水，压在泉眼上 ----
  const src = river.source;
  const pool = new THREE.CircleGeometry(1.15, 28);
  pool.rotateX(-Math.PI / 2);
  const puv = pool.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < puv.count; i++) puv.setXY(i, puv.getX(i), puv.getY(i) * 2.3);
  const poolMesh = new THREE.Mesh(pool, waterMaterial({ flow: 0.12 }));
  poolMesh.position.set(src.x, waterY(src.x, src.y) + 0.02, src.y);
  poolMesh.userData.normalMat = normalMaterial(CLS.fill, 0, false, true);
  group.add(poolMesh);

  // ---- 悬崖瀑布：从瀑布口落进云海，略向外抛 ----
  const ex = river.exit, out = new THREE.Vector3(river.out.x, 0, river.out.y).normalize();
  const top = new THREE.Vector3(ex.x, waterY(ex.x, ex.y), ex.y);
  const drop = top.y - opts.cloudY;
  const fallPts: THREE.Vector3[] = [];
  for (let k = 0; k <= 40; k++) {
    const s = k / 40;
    const throwOut = 0.35 + 2.2 * Math.pow(s, 0.6) + 0.5 * s; // 先贴着崖口，再被抛出去
    fallPts.push(top.clone().add(out.clone().multiplyScalar(throwOut)).add(new THREE.Vector3(0, -drop * s, 0)));
  }
  // 崖口那一小段水平水面，接上溪流
  fallPts.unshift(top.clone().add(out.clone().multiplyScalar(-0.4)));
  const fallSide = new THREE.Vector3(-out.z, 0, out.x);
  let fallLen = 0;
  for (let i = 1; i < fallPts.length; i++) fallLen += fallPts[i].distanceTo(fallPts[i - 1]);
  const fall = new THREE.Mesh(
    ribbon(fallPts, (i) => RIVER_HALF_W * (0.95 + 1.3 * (i / fallPts.length)), () => fallSide.clone()),
    waterMaterial({ flow: 3.2, fall: true, length: fallLen }),
  );
  fall.renderOrder = 3;
  group.add(fall);

  // ---- 跨溪小桥：石拱桥（主路）+ 木板桥（小径） ----
  const kit = new PaintKit();
  const bridges: WaterSystem['bridges'] = [];
  opts.bridgeAt.forEach((at, bi) => {
    // 桥找溪流上离 at 最近的点，桥身横跨水流
    let best = 0, bd = 1e9;
    P.forEach((p, i) => { const d = p.distanceTo(at); if (d < bd) { bd = d; best = i; } });
    const c = P[best];
    const a = P[Math.max(0, best - 2)], b = P[Math.min(P.length - 1, best + 2)];
    const flow = b.clone().sub(a).normalize();
    const across = new THREE.Vector2(-flow.y, flow.x);
    const yaw = Math.atan2(across.x, across.y);
    const ya = topY(c.x + across.x * 1.6, c.y + across.y * 1.6), yb = topY(c.x - across.x * 1.6, c.y - across.y * 1.6);
    const y0 = Math.max(ya, yb) - 0.02;
    const pos = new THREE.Vector3(c.x, y0, c.y);
    const rot: [number, number, number] = [0, yaw, 0];
    const local = (lx: number, ly: number, lz: number): [number, number, number] => {
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      return [pos.x + lx * cs + lz * sn, pos.y + ly, pos.z - lx * sn + lz * cs];
    };
    const L = 3.4;
    if (bi === 0) {
      // 石拱桥：弧形桥面（一段段石板）+ 两侧矮石栏
      const segs = 9;
      for (let k = 0; k < segs; k++) {
        const t = (k + 0.5) / segs - 0.5;
        const h = 0.42 * Math.cos(t * Math.PI);
        const slope = -0.42 * Math.PI * Math.sin(t * Math.PI) / L;
        kit.box(1.25, 0.16, L / segs + 0.04, '#B9AE9C', local(0, h, t * L), { cls: CLS.wash, rot: [Math.atan(slope), yaw, 0], vary: 0.1 });
        for (const sx of [-0.6, 0.6]) kit.box(0.14, 0.26, L / segs + 0.03, '#A79B8A', local(sx, h + 0.2, t * L), { cls: CLS.detail, rot: [Math.atan(slope), yaw, 0] });
      }
      // 拱下桥墩（两头）
      for (const tz of [-L / 2, L / 2]) kit.box(1.3, 0.55, 0.4, '#9C907F', local(0, -0.2, tz * 0.92), { cls: CLS.wash, rot });
    } else {
      // 木板桥：几块错落的木板 + 一侧扶手
      for (let k = 0; k < 8; k++) {
        const t = (k + 0.5) / 8 - 0.5;
        kit.box(0.95, 0.07, 0.36, '#A57C58', local((k % 2 ? 0.03 : -0.03), 0.06 + 0.05 * Math.cos(t * Math.PI), t * L), { cls: CLS.detail, rot: [0, yaw + (k % 3 - 1) * 0.04, 0], vary: 0.12, grainKind: 1 });
      }
      for (const tz of [-1.4, 0, 1.4]) kit.cyl(0.04, 0.05, 0.75, 6, '#6E5240', local(0.5, 0.35, tz), { cls: CLS.detail });
      kit.box(0.05, 0.05, 3.0, '#7A5B47', local(0.5, 0.68, 0), { cls: CLS.detail, rot });
    }
    bridges.push({ pos, dir: across });
  });
  kit.finish(group);

  return { group, fallBottom: top.clone().add(out.clone().multiplyScalar(3.1)).setY(opts.cloudY), bridges };
}
