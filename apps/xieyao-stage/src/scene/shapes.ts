/**
 * 有机形体：圆润岩块、浮石、云团。
 *
 * 为什么不用 Dodecahedron / 0 级二十面体：硬棱 + 大三角面一眼就是"低多边形游戏"。
 * 这里一律用细分球 + 低频噪声起伏 + 平滑法线，块面感交给材质的三段色阶和水彩晕边去画。
 * 全部确定性（同一 seed = 同一块石头）。
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const fr = (x: number) => x - Math.floor(x);
const h3 = (x: number, y: number, z: number) => fr(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
export function n3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(x - xi), v = s(y - yi), w = s(z - zi);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => h3(xi + dx, yi + dy, zi + dz);
  return L(
    L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v),
    L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}

function sphereBase(r: number, detail: number): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(r, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  return g;
}

function paint(g: THREE.BufferGeometry, colorAt: (v: THREE.Vector3) => THREE.Color) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const c = colorAt(v);
    cols.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

/** 圆润的岩块：用于崖壁嵌石、路边石。col 为基色，自带上亮下暗的水彩渐变。 */
export function roundRock(r: number, seed: number, col: THREE.ColorRepresentation, detail = 2): THREE.BufferGeometry {
  const g = sphereBase(r, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = n3(v.x / r * 1.3 + seed, v.y / r * 1.3, v.z / r * 1.3 - seed);
    const n2 = n3(v.x / r * 3.1 - seed, v.y / r * 3.1 + 5, v.z / r * 3.1);
    v.multiplyScalar(0.8 + n * 0.32 + n2 * 0.08);
    if (v.y < -r * 0.35) v.y = -r * 0.35 + (v.y + r * 0.35) * 0.4; // 底部压平，像坐在地上
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const base = new THREE.Color(col);
  const dark = base.clone().multiplyScalar(0.78);
  return paint(g, (q) => dark.clone().lerp(base, THREE.MathUtils.smoothstep(q.y / r, -0.5, 0.6)));
}

/**
 * 浮空小石屿：上平（草帽）、下尖（倒锥），轮廓圆润。
 * 颜色：顶面草绿 → 侧面暖赭 → 底尖冷紫，跟主岛岩层同一套色。
 */
export function floatingIslet(r: number, seed: number, grassy: boolean): THREE.BufferGeometry {
  const g = sphereBase(r, 3);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const top = r * 0.32;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = n3(v.x / r * 1.6 + seed, v.y / r * 1.6, v.z / r * 1.6 - seed);
    v.x *= 0.9 + n * 0.28;
    v.z *= 0.9 + n * 0.28;
    if (v.y > top) v.y = top + (v.y - top) * 0.18; // 顶面压平成台
    else if (v.y < 0) {
      const k = -v.y / r; // 0..1
      v.y *= 1.55 + n * 0.45; // 往下拉长
      const taper = 1 - k * 0.62;
      v.x *= taper;
      v.z *= taper;
    }
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const grass = new THREE.Color('#7DA466'), turf = new THREE.Color('#8E6E52');
  const ochre = new THREE.Color('#A3815F'), deep = new THREE.Color('#6B5A63');
  return paint(g, (q) => {
    const y = q.y / r;
    if (grassy && y > 0.26) return grass.clone().lerp(turf, THREE.MathUtils.smoothstep(0.34 - y, 0, 0.08) * 0.6);
    const c = ochre.clone().lerp(deep, THREE.MathUtils.smoothstep(-y, 0.0, 1.6));
    return c.multiplyScalar(0.95 + 0.1 * n3(q.x * 2 + seed, q.y * 3, q.z * 2));
  });
}

/** 一团水彩云：几个起伏的圆团挤在一起，底部压平。颜色由材质的 cloudTint 跟天气走。 */
export function cloudPuffGeometry(radius: number, seed: number, detail = 2): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const n = 3 + Math.floor(h3(seed, 1, 7) * 3);
  for (let k = 0; k < n; k++) {
    const s = radius * (0.55 + h3(seed, k, 2) * 0.58);
    const g = sphereBase(1, detail);
    const p = g.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const nn = n3(v.x * 1.7 + seed + k, v.y * 1.7, v.z * 1.7 - k);
      v.multiplyScalar(0.86 + nn * 0.3);
      if (v.y < -0.25) v.y = -0.25 + (v.y + 0.25) * 0.25;
      v.set(v.x * s * 1.3, v.y * s * 0.7, v.z * s);
      v.x += (k - n / 2) * radius * 0.78;
      v.y += h3(seed, k, 9) * radius * 0.3;
      v.z += (h3(seed, k, 4) - 0.5) * radius;
      p.setXYZ(i, v.x, v.y, v.z);
    }
    // 顶亮底深：被天光照着的云
    out.push(paint(g, (q) => new THREE.Color(1, 1, 1).multiplyScalar(0.88 + 0.12 * THREE.MathUtils.smoothstep(q.y, -0.3 * radius, 0.5 * radius))));
  }
  return out;
}
