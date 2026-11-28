/**
 * 微活物（M3）：只添一点"有人住"的气息，安静、不抢戏。
 *
 * - 檐下打盹的小猫：蜷成一团，呼吸时身子微微起伏（同路人小屋门廊）。
 * - 雨中撑伞的小剪影：只在下雨时出现，沿石径慢慢来回走；雨停就回家（缩小消失）。
 * 都是纯色概括的小件（PaintKit 合批），没有脸、没有文字。
 */
import * as THREE from 'three';
import { PaintKit } from '../painted/kit';
import { CLS, WORLD } from '../painted/materials';
import { PAL } from '../painted/palette';

/** 蜷睡的小猫，局部原点在地面 */
export function buildCat(color = '#D9995C'): THREE.Group {
  const g = new THREE.Group();
  const k = new PaintKit();
  k.sphere(0.2, 12, 9, color, [0, 0.11, 0], { cls: CLS.wash, scale: [1, 0.55, 0.72] });
  k.sphere(0.1, 10, 8, color, [0.15, 0.1, 0.06], { cls: CLS.wash, scale: [1, 0.85, 1] });
  for (const z of [0.0, 0.11]) k.cone(0.035, 0.07, 5, color, [0.17, 0.19, z], { cls: CLS.detail, rot: [0, 0, -0.3] });
  // 尾巴绕过身前
  k.tube([[-0.18, 0.06, 0], [-0.2, 0.05, 0.14], [-0.04, 0.04, 0.2], [0.12, 0.04, 0.17]], 0.03, color, { cls: CLS.detail }, 5);
  // 一点浅色肚皮
  k.sphere(0.09, 8, 6, PAL.cream, [0.02, 0.07, 0.11], { cls: CLS.detail, scale: [1.3, 0.5, 0.6] });
  k.finish(g);
  return g;
}

/** 撑伞的小人剪影，局部原点在脚下，面朝 +z */
function buildWalker(coat: string, umbrella: string): { root: THREE.Group; canopy: THREE.Group } {
  const root = new THREE.Group();
  const body = new PaintKit();
  body.cone(0.17, 0.56, 8, coat, [0, 0.3, 0], { cls: CLS.wash });
  body.sphere(0.1, 10, 8, '#EFD7BD', [0, 0.66, 0], { cls: CLS.wash });
  body.cyl(0.012, 0.012, 0.5, 4, '#4A3D52', [0.06, 0.82, 0.02], { cls: CLS.detail });
  body.finish(root);
  const canopy = new THREE.Group();
  const ck = new PaintKit();
  ck.cone(0.44, 0.17, 10, umbrella, [0, 0, 0], { cls: CLS.wash, doubleSide: true });
  ck.sphere(0.025, 5, 4, '#4A3D52', [0, 0.1, 0], { cls: CLS.detail });
  ck.finish(canopy);
  canopy.position.set(0.06, 1.08, 0.02);
  root.add(canopy);
  return { root, canopy };
}

export interface Walkers {
  group: THREE.Group;
  update(t: number): void;
}

/**
 * 在给定的几条路上各放一个撑伞的人，来回慢走。
 * route：岛坐标的折线；topY 取地面高度。
 */
export function buildWalkers(routes: THREE.Vector2[][], topY: (x: number, z: number) => number): Walkers {
  const group = new THREE.Group();
  const looks: [string, string][] = [['#5B6A8A', PAL.rose], ['#7A5E52', PAL.teal], ['#4F6F6A', PAL.ochre], ['#8A6A7E', '#8EB7C7']];
  const ws = routes.map((route, i) => {
    const { root, canopy } = buildWalker(...looks[i % looks.length]);
    group.add(root);
    const seg: number[] = [0];
    for (let k = 1; k < route.length; k++) seg.push(seg[k - 1] + route[k].distanceTo(route[k - 1]));
    return { root, canopy, route, seg, len: seg[seg.length - 1], speed: 0.32 + i * 0.05, phase: i * 0.37, k: -1 };
  });
  const at = (w: (typeof ws)[number], s: number) => {
    let i = 1;
    while (i < w.seg.length - 1 && w.seg[i] < s) i++;
    const a = w.route[i - 1], b = w.route[i];
    const t = (s - w.seg[i - 1]) / Math.max(1e-4, w.seg[i] - w.seg[i - 1]);
    return { p: a.clone().lerp(b, Math.min(1, Math.max(0, t))), dir: b.clone().sub(a).normalize() };
  };
  return {
    group,
    update(t: number) {
      const rain = WORLD.uRain.value;
      for (const w of ws) {
        // 雨里出门，雨停回家：平滑地出现 / 消失
        const want = rain > 0.12 ? 1 : 0;
        if (w.k < 0) w.k = want; // 一打开就在下雨：人已经在路上了
        w.k += (want - w.k) * 0.03;
        w.root.visible = w.k > 0.02;
        if (!w.root.visible) continue;
        // 来回走（三角波），到头转身
        const u = ((t * w.speed) / w.len + w.phase) % 2;
        const forward = u < 1;
        const s = (forward ? u : 2 - u) * w.len;
        const { p, dir } = at(w, s);
        const d = forward ? dir : dir.clone().negate();
        const bob = Math.abs(Math.sin(t * 5.5 + w.phase * 9)) * 0.025;
        w.root.position.set(p.x, topY(p.x, p.y) + bob, p.y);
        w.root.rotation.y = Math.atan2(d.x, d.y);
        w.root.scale.setScalar(0.25 + 0.75 * w.k);
        w.canopy.rotation.z = Math.sin(t * 1.3 + w.phase) * 0.06 * (0.5 + WORLD.uWind.value);
      }
    },
  };
}
