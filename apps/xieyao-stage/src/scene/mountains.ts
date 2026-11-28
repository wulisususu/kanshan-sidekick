/**
 * 远景画卷（M2）：连绵的水彩雪山与青黛远峰，从云海里升起，四周一圈。
 *
 * - 不是一座座孤立的圆锥，而是一段段**山脉**：每段是一块朝向主岛的山脊面片，
 *   沿山脊排几座高低不一的峰（取最大值拼成参差的天际线），再用"脊状噪声"刻出沟壑。
 * - 远圈：高、雪顶大、偏冷蓝灰；近圈：矮、青黛色、只有零星残雪。
 * - 雪线带噪声、陡处不积雪：雪沿山脊往下伸，沟里先化。
 * - 天气只靠共享的光、雾、阴影色驱动：细雨烟雨朦胧、暴雨乌云压峰、晚霞日照金山（低角度暖光打在雪面上）、
 *   深夜月照雪峰（冷银光）。每圈合成一张网格（共 2 个网格）。
 */
import * as THREE from 'three';
import { PaintKit } from '../painted/kit';
import { CLS } from '../painted/materials';
import { n3 } from './shapes';

function lcg(seed: number) {
  let s = seed >>> 0 || 7;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

interface RangeOpts {
  width: number; depth: number; height: number; base: number; seed: number;
  peaks: number; peakW?: [number, number]; rock: THREE.Color; rockHi: THREE.Color; snow: THREE.Color; snowLine: number;
  nu?: number; nv?: number;
}

/** 一段山脉：局部 x = 沿山脊，z = 朝主岛（+z 是向岛的一面） */
function range(o: RangeOpts): THREE.BufferGeometry {
  const nu = o.nu ?? 72, nv = o.nv ?? 26;
  const rnd = lcg(o.seed * 977 + 13);
  const peaks = Array.from({ length: o.peaks }, (_, i) => ({
    u: (i + 0.25 + rnd() * 0.5) / o.peaks * 2 - 1, // -1..1
    h: 0.5 + rnd() * 0.5,
    w: (o.peakW ?? [0.26, 0.46])[0] + rnd() * ((o.peakW ?? [0.26, 0.46])[1] - (o.peakW ?? [0.26, 0.46])[0]),
  }));
  // 主峰之间再撒几座小峰，天际线才参差（矮而宽，不起尖刺）
  for (let i = 0; i < o.peaks + 2; i++) peaks.push({ u: rnd() * 1.8 - 0.9, h: 0.22 + rnd() * 0.22, w: 0.12 + rnd() * 0.08 });
  const ridged = (x: number, y: number) => 1 - Math.abs(n3(x, y, o.seed) * 2 - 1);
  const H = (u: number, v: number) => {
    // 山脊线：几座峰取最大，峰间是鞍部
    let crest = 0.18;
    for (const p of peaks) crest = Math.max(crest, p.h * Math.exp(-((u - p.u) ** 2) / (p.w * p.w)));
    crest *= 1 - Math.pow(Math.abs(u), 6); // 两端收进山脚
    // 横剖面：脊线略偏后（向岛一面坡长）
    const vv = v < 0 ? -v / 0.8 : v / 1.2;
    const across = Math.pow(Math.max(0, 1 - vv), 1.35);
    // 沟壑：脊状噪声，越往下越明显
    const gully = 0.82 + 0.3 * ridged(u * 6 + o.seed, v * 4) - 0.12 * (1 - across);
    return o.height * crest * across * gully;
  };
  const pos: number[] = [], cols: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const v = (j / nv) * 2 - 1;
    for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * 2 - 1;
      const h = H(u, v);
      const x = u * o.width * 0.5, z = v * o.depth * 0.5;
      pos.push(x, o.base + h, z);
      const h01 = h / o.height;
      const c = o.rock.clone().lerp(o.rockHi, Math.min(1, h01 * 1.3));
      const e = 0.02;
      const slope = Math.abs(H(u + e, v) - H(u - e, v)) / (e * o.width) + Math.abs(H(u, v + e) - H(u, v - e)) / (e * o.depth);
      const snowN = o.snowLine + 0.16 * (n3(u * 9 + o.seed, v * 5, 3.1) - 0.5) + Math.min(0.12, slope * 0.15);
      c.lerp(o.snow, THREE.MathUtils.smoothstep(h01, snowN - 0.03, snowN + 0.05));
      cols.push(c.r, c.g, c.b);
    }
  }
  const row = nu + 1;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * row + i;
    idx.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildMountains(opts: { base: number; mistY: number; low?: boolean }): THREE.Group {
  const group = new THREE.Group();
  const rnd = lcg(1949);
  const snow = new THREE.Color('#F7F2EA');
  const ring = (kit: PaintKit, n: number, radius: [number, number], mk: (i: number) => RangeOpts, haze: number, peakClear: number, phase: number) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + phase + (rnd() - 0.5) * 0.15;
      const rr = radius[0] + rnd() * (radius[1] - radius[0]);
      // 面片 +z 朝向主岛
      kit.add(range(mk(i)), '#FFFFFF', [Math.cos(a) * rr, 0, Math.sin(a) * rr], {
        // 远山不勾墨线（没骨）：只靠水彩色块和大气透视；也就没有山脚与云海相交的硬直线
        cls: CLS.bare, keepColors: true, haze, peakClear, moonlit: 1, mistBase: opts.mistY, pigment: 1.25, rot: [0, -a - Math.PI / 2, 0],
      });
    }
  };
  const far = new PaintKit();
  const nFar = opts.low ? 9 : 12;
  ring(far, nFar, [175, 200], (i) => ({
    width: 2 * Math.PI * 188 / nFar * 1.5, depth: 80, height: 58 + rnd() * 22, base: opts.base, seed: i * 7.1 + 3,
    peaks: 2 + (i % 2), rock: new THREE.Color('#4F5D84'), rockHi: new THREE.Color('#68779A'), snow, snowLine: 0.6 + rnd() * 0.08,
    nu: opts.low ? 48 : 72, nv: opts.low ? 18 : 26,
  }), 0.46, 0.7, 0);
  far.finish(group);

  const near = new PaintKit();
  const nNear = opts.low ? 8 : 11;
  ring(near, nNear, [105, 125], (i) => ({
    width: 2 * Math.PI * 115 / nNear * 1.4, depth: 50, height: 44 + rnd() * 14, base: opts.base, seed: i * 3.3 + 50,
    peaks: 2 + (i % 2), peakW: [0.4, 0.62], rock: new THREE.Color('#3F5E62'), rockHi: new THREE.Color('#5B7E74'), snow, snowLine: 0.88 + rnd() * 0.08,
    nu: opts.low ? 36 : 54, nv: opts.low ? 14 : 20,
  }), 0.6, 0.35, Math.PI / nNear);
  near.finish(group);
  return group;
}
