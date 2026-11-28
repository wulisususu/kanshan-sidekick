/**
 * PaintKit：手绘水彩合批建造器（借鉴 reverie-src/kit.js 的材质桶思想）。
 *
 * 为什么需要它：
 * - 单件 paintMesh 每次绘制都要过主通道 / 法线通道 / 深度遮挡 3 遍；
 * - 用 PaintKit 拼装建筑瓦片、木梁、窗框、栏杆、花草、石块时，几百上千个零件会按着色参数
 *   自动合并成寥寥几个 Mesh，兼顾"微缩模型级细节"与"60fps 性能预算"。
 * - 每个零件自带微弱的确定性顶点色扰动（vary），告别死板纯色块，像水彩一笔笔叠出来的。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CLS, paintMesh, type PaintClass, type PaintMesh, type PaintOptions } from './materials';

export interface KitPartOpts {
  cls?: PaintClass;
  flat?: boolean;
  emissive?: number;
  emissiveColor?: THREE.ColorRepresentation;
  pigment?: number;
  sway?: number;
  grainKind?: 0 | 1 | 2 | 3;
  doubleSide?: boolean;
  /** 0..1：随天气换成云色（见 PaintOptions.cloudTint） */
  cloudTint?: number;
  /** 远景大气透视（见 PaintOptions.haze / peakClear） */
  haze?: number;
  peakClear?: number;
  moonlit?: number;
  mistBase?: number;
  /** 顶点色明暗微差幅度（0 = 关闭，默认 0.06） */
  vary?: number;
  /** 保留几何体已有的 color 属性（如自定义渐变草/岩色） */
  keepColors?: boolean;
  /** 旋转 [rx, ry, rz] */
  rot?: [number, number, number];
  /** 缩放 [sx, sy, sz] */
  scale?: [number, number, number];
}

interface Bucket {
  opts: PaintOptions;
  geos: THREE.BufferGeometry[];
}

export class PaintKit {
  private buckets = new Map<string, Bucket>();
  private counter = 0;

  private keyOf(o: KitPartOpts): string {
    const cls = o.cls ?? CLS.wash;
    const flat = o.flat ? 1 : 0;
    const em = Math.round((o.emissive ?? 0) * 100);
    const emc = em > 0 ? new THREE.Color(o.emissiveColor ?? '#FFD27A').getHexString() : '0';
    const pig = Math.round((o.pigment ?? 1) * 100);
    const sw = Math.round((o.sway ?? 0) * 100);
    const gk = o.grainKind ?? 0;
    const ds = o.doubleSide ? 1 : 0;
    const ct = Math.round((o.cloudTint ?? 0) * 100);
    const hz = `${Math.round((o.haze ?? 1) * 100)}:${Math.round((o.peakClear ?? 0) * 100)}:${Math.round((o.moonlit ?? 0) * 100)}:${Math.round(o.mistBase ?? -9999)}`;
    return `${cls}|${flat}|${em}|${emc}|${pig}|${sw}|${gk}|${ds}|${ct}|${hz}`;
  }

  add(
    geo: THREE.BufferGeometry,
    color: THREE.ColorRepresentation,
    pos: [number, number, number] = [0, 0, 0],
    o: KitPartOpts = {},
  ) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    // 清理多余属性，确保所有待合并几何体属性一致
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'color') g.deleteAttribute(name);
    }
    const rot = o.rot ?? [0, 0, 0];
    const scl = o.scale ?? [1, 1, 1];
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(pos[0], pos[1], pos[2]),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
      new THREE.Vector3(scl[0], scl[1], scl[2]),
    );
    g.applyMatrix4(m);
    if (!g.getAttribute('normal')) g.computeVertexNormals();

    const posAttr = g.getAttribute('position') as THREE.BufferAttribute;
    const count = posAttr.count;
    const seed = ++this.counter;

    if (!o.keepColors || !g.getAttribute('color')) {
      const base = new THREE.Color(color);
      const vary = o.vary ?? 0.06;
      // 零件级整体色差（让相邻瓦片/木板各有浓淡）
      const pieceHash = ((Math.imul(seed * 73 + 19, 2654435761) >>> 16) & 255) / 255;
      const pieceF = 1 + (pieceHash - 0.5) * vary * 1.4;
      const arr = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const vh = ((Math.imul(i + seed * 31 + 17, 2654435761) >>> 16) & 255) / 255;
        const f = pieceF * (1 + (vh - 0.5) * vary * 0.65);
        arr[i * 3] = Math.min(1.18, base.r * f);
        arr[i * 3 + 1] = Math.min(1.18, base.g * f);
        arr[i * 3 + 2] = Math.min(1.18, base.b * f);
      }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }

    const k = this.keyOf(o);
    let b = this.buckets.get(k);
    if (!b) {
      b = {
        opts: {
          color: '#FFFFFF',
          cls: o.cls ?? CLS.wash,
          flat: o.flat,
          emissive: o.emissive,
          emissiveColor: o.emissiveColor,
          pigment: o.pigment,
          sway: o.sway,
          grainKind: o.grainKind,
          doubleSide: o.doubleSide,
          cloudTint: o.cloudTint,
          haze: o.haze,
          peakClear: o.peakClear,
          moonlit: o.moonlit,
          mistBase: o.mistBase,
          vertexColors: true,
        },
        geos: [],
      };
      this.buckets.set(k, b);
    }
    b.geos.push(g);
  }

  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, pos: [number, number, number], o: KitPartOpts = {}) {
    this.add(new THREE.BoxGeometry(w, h, d), color, pos, o);
  }

  cyl(
    rt: number,
    rb: number,
    h: number,
    seg: number,
    color: THREE.ColorRepresentation,
    pos: [number, number, number],
    o: KitPartOpts = {},
    open = false,
  ) {
    this.add(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), color, pos, o);
  }

  cone(r: number, h: number, seg: number, color: THREE.ColorRepresentation, pos: [number, number, number], o: KitPartOpts = {}) {
    this.add(new THREE.ConeGeometry(r, h, seg), color, pos, o);
  }

  sphere(r: number, ws: number, hs: number, color: THREE.ColorRepresentation, pos: [number, number, number], o: KitPartOpts = {}) {
    this.add(new THREE.SphereGeometry(r, ws, hs), color, pos, o);
  }

  plane(w: number, h: number, color: THREE.ColorRepresentation, pos: [number, number, number], o: KitPartOpts = {}) {
    this.add(new THREE.PlaneGeometry(w, h), color, pos, { doubleSide: true, ...o });
  }

  tube(
    points: [number, number, number][],
    radius: number,
    color: THREE.ColorRepresentation,
    o: KitPartOpts = {},
    radialSeg = 5,
  ) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const geo = new THREE.TubeGeometry(curve, Math.max(6, points.length * 4), radius, radialSeg, false);
    this.add(geo, color, [0, 0, 0], o);
  }

  /** 将所有桶合并成极少数 PaintMesh 并加入目标 Group。 */
  finish(target = new THREE.Group()): THREE.Group {
    for (const b of this.buckets.values()) {
      if (!b.geos.length) continue;
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      for (const g of b.geos) if (g !== merged) g.dispose();
      if (!merged) continue;
      const mesh: PaintMesh = paintMesh(merged, b.opts);
      target.add(mesh);
    }
    this.buckets.clear();
    return target;
  }
}
