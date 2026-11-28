/**
 * 三栋差异化建筑 + 码头栈桥与云海小船。
 * 全部通过 PaintKit 合批建造：几百个细部构件（错缝瓦片、木梁、窗棂、百叶窗、遮雨棚、
 * 屋檐门廊、长椅、油纸伞、阳台、灯串、木箱酒桶、航标灯）只占极少 draw call，
 * 严格遵循水彩调色板与「3D 世界里不写字」规则。
 */
import * as THREE from 'three';
import type { GlowLayer } from '../painted/effects';
import { PaintKit } from '../painted/kit';
import { CLS, paintMaterial, registerWorldLamp } from '../painted/materials';
import { PAL } from '../painted/palette';

function lcg(seed: number) {
  let s = seed >>> 0 || 13;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const pick = <T,>(rnd: () => number, arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length) % arr.length];

export interface BuiltHouse {
  group: THREE.Group;
  glows: THREE.Sprite[];
  /** 可选动画更新（如炊烟袅袅） */
  update?: (t: number) => void;
}

function blobShadow(w: number, d: number): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(1, 28),
    paintMaterial({ color: '#37324D', cls: CLS.bare, opacity: 0.24, pigment: 0.2 }),
  );
  m.rotation.x = -Math.PI / 2;
  m.scale.set(w, d, 1);
  m.position.y = 0.03;
  m.renderOrder = 1;
  return m;
}

/** 共用：精致格栅暖光窗（窗框 + 发光窗芯 + 十字窗棂 + 可选百叶窗与窗台花箱） */
function addWindow(
  kit: PaintKit,
  o: {
    x: number;
    y: number;
    z: number;
    ry?: number;
    w?: number;
    h?: number;
    shutters?: boolean;
    shutterCol?: string;
    flowerBox?: boolean;
    rnd: () => number;
  },
) {
  const w = o.w ?? 0.62;
  const h = o.h ?? 0.58;
  const ry = o.ry ?? 0;
  const c = Math.cos(ry), s = Math.sin(ry);
  const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
    o.x + lx * c + lz * s,
    o.y + ly,
    o.z - lx * s + lz * c,
  ];
  const rot: [number, number, number] = [0, ry, 0];

  // 外窗框 + 凸起窗台
  kit.box(w + 0.12, h + 0.12, 0.08, '#4F4258', pt(0, 0, 0.02), { cls: CLS.detail, rot, grainKind: 1 });
  kit.box(w + 0.2, 0.07, 0.16, '#6B5546', pt(0, -h * 0.5 - 0.05, 0.06), { cls: CLS.detail, rot, grainKind: 1 });
  // 发光暖窗芯（不描线，避免把暖光压暗）
  kit.box(w, h, 0.04, PAL.ochre, pt(0, 0, 0.045), { cls: CLS.bare, rot, emissive: 1, emissiveColor: '#FFE099', vary: 0.02 });
  // 十字窗棂
  kit.box(0.045, h + 0.02, 0.05, '#4A3D52', pt(0, 0, 0.068), { cls: CLS.detail, rot });
  kit.box(w + 0.02, 0.045, 0.05, '#4A3D52', pt(0, 0.02, 0.068), { cls: CLS.detail, rot });

  // 木百叶窗
  if (o.shutters) {
    const sc = o.shutterCol ?? '#537D73';
    for (const side of [-1, 1]) {
      const sx = side * (w * 0.5 + 0.17);
      kit.box(0.22, h + 0.06, 0.04, sc, pt(sx, 0, 0.05), { cls: CLS.detail, rot, grainKind: 1 });
      for (let k = -1; k <= 1; k++) {
        kit.box(0.16, 0.03, 0.02, '#3D5C56', pt(sx, k * 0.14, 0.072), { cls: CLS.detail, rot });
      }
    }
  }

  // 窗台花箱 + 小花簇
  if (o.flowerBox) {
    kit.box(w + 0.1, 0.16, 0.19, '#8B6248', pt(0, -h * 0.5 - 0.12, 0.13), { cls: CLS.detail, rot, grainKind: 1 });
    const flowerCols = [PAL.rose, PAL.cream, PAL.ochre, PAL.clayLt];
    for (let i = 0; i < 6; i++) {
      const fx = -w * 0.4 + (i / 5) * w * 0.8 + (o.rnd() - 0.5) * 0.06;
      kit.sphere(0.08 + o.rnd() * 0.04, 6, 5, '#5D8E58', pt(fx, -h * 0.5 - 0.01, 0.14 + (o.rnd() - 0.5) * 0.06), { cls: CLS.detail });
      if (i % 2 === 0) {
        kit.sphere(0.052, 5, 4, pick(o.rnd, flowerCols), pt(fx, -h * 0.5 + 0.05, 0.15), { cls: CLS.detail });
      }
    }
  }
}

/** 共用：逐排错缝瓦片双坡屋顶 + 屋脊 + 檐椽 + 山墙 */
function addTiledRoof(
  kit: PaintKit,
  o: {
    cx?: number;
    cz?: number;
    eaveY: number;
    ridgeY: number;
    width: number;
    halfDepth: number;
    wallHalfW: number;
    wallHalfD: number;
    gableCol: string;
    tileCols: readonly string[];
    ridgeCol: string;
    rows?: number;
    cols?: number;
    rnd: () => number;
  },
) {
  const cx = o.cx ?? 0, cz = o.cz ?? 0;
  const rows = o.rows ?? 5;
  const cols = o.cols ?? 10;
  const slope = Math.atan2(o.ridgeY - o.eaveY, o.halfDepth);
  const slopeLen = Math.hypot(o.ridgeY - o.eaveY, o.halfDepth);

  // 内层屋顶底板（防止瓦缝漏光）
  for (const dir of [1, -1]) {
    kit.box(o.width - 0.08, 0.08, slopeLen + 0.05, o.ridgeCol, [cx, (o.eaveY + o.ridgeY) * 0.5 - 0.02, cz + dir * o.halfDepth * 0.5], {
      cls: CLS.wash,
      rot: [dir * slope, 0, 0],
      flat: true,
    });
  }

  // 逐排错缝瓦片（CLS.detail：轻墨线、显层叠感、不糊黑）
  const tileW = (o.width - 0.06) / cols;
  const tileD = (slopeLen / rows) * 1.18;
  for (const dir of [1, -1]) {
    for (let r = 0; r < rows; r++) {
      const t = (r + 0.5) / rows;
      const z = cz + dir * o.halfDepth * t;
      const y = o.ridgeY + (o.eaveY - o.ridgeY) * t + 0.045;
      const stagger = (r % 2) * (tileW * 0.35);
      for (let c = 0; c < cols; c++) {
        const x = cx - o.width * 0.5 + tileW * (c + 0.5) + (c === cols - 1 ? 0 : stagger * 0.45);
        const col = pick(o.rnd, o.tileCols);
        kit.box(tileW * 0.96, 0.055, tileD, col, [x, y, z], {
          cls: CLS.detail,
          flat: true,
          rot: [dir * slope, 0, (o.rnd() - 0.5) * 0.03],
          vary: 0.09,
        });
      }
    }
    // 檐口木封板 + 檐下椽木
    kit.box(o.width + 0.08, 0.11, 0.08, '#54423C', [cx, o.eaveY - 0.01, cz + dir * o.halfDepth], { cls: CLS.detail, grainKind: 1 });
    for (let i = 0; i < 7; i++) {
      const rx = cx - o.width * 0.45 + (i / 6) * o.width * 0.9;
      kit.box(0.07, 0.07, 0.38, '#5C4840', [rx, o.eaveY - 0.05, cz + dir * (o.halfDepth - 0.16)], {
        cls: CLS.detail,
        rot: [dir * slope, 0, 0],
      });
    }
  }

  // 屋脊圆筒 + 两端脊兽封头
  kit.cyl(0.085, 0.085, o.width + 0.14, 7, o.ridgeCol, [cx, o.ridgeY + 0.07, cz], { cls: CLS.wash, rot: [0, 0, Math.PI / 2] });
  for (const s of [-1, 1]) {
    kit.box(0.13, 0.17, 0.16, o.ridgeCol, [cx + s * (o.width * 0.5 + 0.04), o.ridgeY + 0.09, cz], { cls: CLS.detail });
  }

  // 左右山墙三角 + 木梁骨架
  for (const side of [-1, 1]) {
    const shape = new THREE.Shape();
    shape.moveTo(-o.wallHalfD, o.eaveY - 0.05);
    shape.lineTo(o.wallHalfD, o.eaveY - 0.05);
    shape.lineTo(0, o.ridgeY - 0.02);
    shape.closePath();
    const g = new THREE.ShapeGeometry(shape);
    g.rotateY(side > 0 ? Math.PI / 2 : -Math.PI / 2);
    kit.add(g, o.gableCol, [cx + side * o.wallHalfW, 0, cz], { cls: CLS.wash, doubleSide: true, grainKind: 1 });
    // 山墙横梁与中柱
    kit.box(0.07, 0.08, o.wallHalfD * 2 + 0.06, '#5A463E', [cx + side * (o.wallHalfW + 0.02), o.eaveY, cz], { cls: CLS.detail });
    kit.box(0.07, (o.ridgeY - o.eaveY) * 0.9, 0.07, '#5A463E', [cx + side * (o.wallHalfW + 0.02), (o.eaveY + o.ridgeY) * 0.5, cz], {
      cls: CLS.detail,
    });
  }
}

/** 1. 同路人小屋：暖陶红瓦 + 宽大「屋檐下」躲雨门廊 + 木长椅 + 油纸伞 + 砖烟囱与炊烟 */
export function buildTongluCottage(
  glows: GlowLayer,
  place: (g: THREE.Group) => void,
): BuiltHouse {
  const rnd = lcg(101);
  const kit = new PaintKit();
  const g = new THREE.Group();

  // 两层石砌台基 + 门前湿石阶
  kit.box(3.1, 0.24, 2.5, '#8A8178', [0, 0.12, 0], { cls: CLS.wash, flat: true, grainKind: 2 });
  kit.box(2.94, 0.12, 2.34, '#9B9186', [0, 0.28, 0], { cls: CLS.detail, flat: true });
  kit.box(1.15, 0.12, 0.45, '#9A8E80', [-0.42, 0.07, 1.38], { cls: CLS.detail, flat: true });
  kit.box(0.95, 0.1, 0.36, '#A69A8A', [-0.42, 0.16, 1.24], { cls: CLS.detail, flat: true });

  // 暖奶油灰泥墙体 + 半木结构立柱、横梁与斜撑
  kit.box(2.74, 1.72, 2.12, '#F1E5CE', [0, 1.18, 0], { cls: CLS.wash, grainKind: 1 });
  const timber = '#634A3E';
  for (const sx of [-1.37, 1.37]) {
    for (const sz of [-1.06, 1.06]) {
      kit.box(0.11, 1.8, 0.11, timber, [sx, 1.18, sz], { cls: CLS.detail, grainKind: 1 });
    }
    kit.box(0.08, 0.09, 2.16, timber, [sx, 1.98, 0], { cls: CLS.detail });
    kit.box(0.08, 0.09, 2.16, timber, [sx, 0.42, 0], { cls: CLS.detail });
  }
  for (const sz of [-1.07, 1.07]) {
    kit.box(2.8, 0.09, 0.08, timber, [0, 1.98, sz], { cls: CLS.detail });
    kit.box(2.8, 0.08, 0.08, timber, [0, 0.42, sz], { cls: CLS.detail });
  }
  // 正面半木斜撑
  kit.box(0.07, 0.65, 0.07, timber, [1.14, 1.66, 1.08], { cls: CLS.detail, rot: [0, 0, -0.52] });
  kit.box(0.07, 0.65, 0.07, timber, [-1.14, 1.66, 1.08], { cls: CLS.detail, rot: [0, 0, 0.52] });

  // 木门 + 门框 + 门上小暖窗 + 黄铜门把手 + 脚垫
  kit.box(0.74, 1.22, 0.1, '#503D36', [-0.46, 0.94, 1.07], { cls: CLS.detail });
  kit.box(0.58, 1.1, 0.06, '#7C5742', [-0.46, 0.91, 1.1], { cls: CLS.detail, grainKind: 1 });
  kit.box(0.32, 0.34, 0.04, PAL.ochre, [-0.46, 1.12, 1.12], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE099' });
  kit.sphere(0.04, 6, 5, PAL.ochre, [-0.24, 0.88, 1.15], { cls: CLS.detail });
  kit.box(0.72, 0.03, 0.36, '#A67A5B', [-0.46, 0.23, 1.24], { cls: CLS.detail });

  // 正面、右侧、左侧暖光窗
  addWindow(kit, { x: 0.62, y: 1.22, z: 1.06, w: 0.72, h: 0.64, shutters: true, shutterCol: '#588276', flowerBox: true, rnd });
  addWindow(kit, { x: 1.37, y: 1.22, z: 0.05, ry: Math.PI / 2, w: 0.64, h: 0.56, shutters: true, shutterCol: '#588276', flowerBox: true, rnd });
  addWindow(kit, { x: -1.37, y: 1.24, z: -0.1, ry: -Math.PI / 2, w: 0.56, h: 0.52, rnd });

  // 错缝陶红瓦双坡屋顶
  addTiledRoof(kit, {
    eaveY: 2.04,
    ridgeY: 3.16,
    width: 3.44,
    halfDepth: 1.56,
    wallHalfW: 1.37,
    wallHalfD: 1.06,
    gableCol: '#EFE2C8',
    tileCols: [PAL.clay, '#CC6B4A', '#DC8060', PAL.clayDk, '#C35F41'],
    ridgeCol: '#8F422D',
    rows: 5,
    cols: 11,
    rnd,
  });

  // 「屋檐下」延伸躲雨门廊：木台 + 挑檐顶 + 两根立柱 + 暖门灯 + 双人木长椅 + 靠墙油纸伞
  kit.box(2.78, 0.14, 0.92, '#8A674C', [0, 0.22, 1.48], { cls: CLS.detail, grainKind: 1 });
  for (const px of [-1.22, 1.22]) {
    kit.cyl(0.055, 0.068, 1.46, 6, timber, [px, 0.98, 1.84], { cls: CLS.detail });
    kit.box(0.08, 0.36, 0.08, timber, [px, 1.56, 1.7], { cls: CLS.detail, rot: [0.55, 0, 0] });
  }
  // 门廊小斜坡遮雨檐
  kit.box(2.96, 0.08, 1.08, PAL.clay, [0, 1.84, 1.5], { cls: CLS.wash, flat: true, rot: [0.28, 0, 0] });
  kit.box(2.98, 0.07, 0.07, timber, [0, 1.7, 2.0], { cls: CLS.detail });
  // 门廊吊灯
  kit.cyl(0.015, 0.015, 0.24, 4, '#3D3548', [-0.46, 1.66, 1.68], { cls: CLS.detail });
  kit.box(0.18, 0.24, 0.18, PAL.ochre, [-0.46, 1.48, 1.68], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE4A0' });
  // 屋檐下的木长椅（右侧）
  kit.box(0.95, 0.07, 0.34, '#9B6F4F', [0.62, 0.52, 1.54], { cls: CLS.detail, grainKind: 1 });
  kit.box(0.95, 0.3, 0.06, '#8B6144', [0.62, 0.72, 1.38], { cls: CLS.detail, rot: [-0.14, 0, 0] });
  for (const bx of [0.22, 1.02]) {
    kit.box(0.06, 0.26, 0.28, timber, [bx, 0.38, 1.54], { cls: CLS.detail });
  }
  // 靠墙收起的青色油纸伞
  kit.cyl(0.04, 0.075, 0.85, 7, PAL.teal, [-1.05, 0.68, 1.18], { cls: CLS.detail, rot: [0.12, 0, -0.18] });
  kit.cyl(0.015, 0.015, 0.3, 5, '#78543B', [-1.14, 1.12, 1.22], { cls: CLS.detail, rot: [0.12, 0, -0.18] });

  // 阶梯状砖石烟囱
  kit.box(0.46, 1.05, 0.46, '#9B5642', [0.85, 2.95, -0.45], { cls: CLS.wash, flat: true, grainKind: 2 });
  kit.box(0.56, 0.14, 0.56, '#7C4234', [0.85, 3.5, -0.45], { cls: CLS.detail, flat: true });
  kit.cyl(0.11, 0.13, 0.22, 7, '#64463C', [0.85, 3.64, -0.45], { cls: CLS.detail });

  kit.finish(g);
  g.add(blobShadow(2.4, 2.1));

  // 袅袅炊烟（4 个柔软的水彩小烟团，缓慢上升消散）
  const smokeMat = paintMaterial({ color: '#F2ECE2', cls: CLS.bare, opacity: 0.42, pigment: 0.35, cloudTint: 0.55 }); // 炊烟跟云一样随天气变色
  const smokeGeo = new THREE.IcosahedronGeometry(0.18, 2);
  const puffs = Array.from({ length: 4 }, (_, i) => {
    const m = new THREE.Mesh(smokeGeo, smokeMat);
    m.renderOrder = 2;
    g.add(m);
    return { m, phase: i * 0.25 };
  });

  place(g);
  g.updateMatrixWorld(true);

  const wpWin = new THREE.Vector3(0.62, 1.22, 1.25).applyMatrix4(g.matrixWorld);
  const wpLamp = new THREE.Vector3(-0.46, 1.48, 1.72).applyMatrix4(g.matrixWorld);
  const wpSide = new THREE.Vector3(1.55, 1.22, 0.05).applyMatrix4(g.matrixWorld);
  registerWorldLamp(wpLamp, 4.4);
  registerWorldLamp(wpWin, 3.6);

  return {
    group: g,
    glows: [
      glows.add(wpWin, 1.2, '#FFC866', 0.78),
      glows.add(wpLamp, 1.35, '#FFD078', 0.92, 0.35),
      glows.add(wpSide, 0.95, '#FFC866', 0.58),
    ],
    update(t: number) {
      for (const p of puffs) {
        const life = (t * 0.22 + p.phase) % 1;
        p.m.position.set(
          0.85 + Math.sin(life * 5 + p.phase * 12) * 0.16 + life * 0.48,
          3.8 + life * 1.55,
          -0.45 + Math.cos(life * 4 + p.phase * 9) * 0.1,
        );
        const s = (0.45 + life * 1.35) * Math.sin(life * Math.PI);
        p.m.scale.setScalar(Math.max(0.01, s));
      }
    },
  };
}

/** 2. 分岔剧场：双层暮紫斜顶戏院 + 条纹雨棚 + 二楼阳台与老虎窗 + 悬垂灯串 + 门口告示架 */
export function buildFenchaTheater(
  glows: GlowLayer,
  place: (g: THREE.Group) => void,
): BuiltHouse {
  const rnd = lcg(202);
  const kit = new PaintKit();
  const g = new THREE.Group();

  // 厚重石基座与双级宽台阶
  kit.box(3.55, 0.28, 2.75, '#7E7886', [0, 0.14, 0], { cls: CLS.wash, flat: true, grainKind: 2 });
  kit.box(1.6, 0.14, 0.55, '#928B99', [0, 0.08, 1.56], { cls: CLS.detail, flat: true });
  kit.box(1.3, 0.12, 0.38, '#A19AA6', [0, 0.18, 1.4], { cls: CLS.detail, flat: true });

  // 一楼深木质护墙 + 二楼暖米灰泥外墙
  kit.box(3.2, 1.36, 2.38, '#D9CCB8', [0, 0.96, 0], { cls: CLS.wash, grainKind: 1 });
  kit.box(3.34, 0.14, 2.54, '#6A5350', [0, 1.66, 0], { cls: CLS.detail, grainKind: 1 }); // 腰线挑檐
  kit.box(3.16, 1.18, 2.34, '#ECE2D2', [0, 2.28, 0], { cls: CLS.wash, grainKind: 1 });

  // 四角与立面暗木柱
  const trim = '#4C3E58';
  for (const sx of [-1.6, -0.58, 0.58, 1.6]) {
    kit.box(0.09, 2.66, 0.09, trim, [sx, 1.56, 1.19], { cls: CLS.detail });
  }
  for (const sx of [-1.6, 1.6]) {
    kit.box(0.09, 2.66, 0.09, trim, [sx, 1.56, -1.19], { cls: CLS.detail });
  }

  // 一楼戏院双开木门 + 拱形门楣 + 两侧对称壁灯
  kit.box(0.96, 1.24, 0.1, '#463750', [0, 0.9, 1.2], { cls: CLS.detail });
  kit.box(0.41, 1.12, 0.06, '#6E4C5E', [-0.22, 0.87, 1.23], { cls: CLS.detail, grainKind: 1 });
  kit.box(0.41, 1.12, 0.06, '#6E4C5E', [0.22, 0.87, 1.23], { cls: CLS.detail, grainKind: 1 });
  kit.box(0.24, 0.42, 0.04, PAL.ochre, [-0.22, 1.05, 1.25], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE099' });
  kit.box(0.24, 0.42, 0.04, PAL.ochre, [0.22, 1.05, 1.25], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE099' });
  // 门两侧暖光壁灯
  for (const sx of [-0.66, 0.66]) {
    kit.box(0.08, 0.08, 0.14, trim, [sx, 1.28, 1.26], { cls: CLS.detail });
    kit.box(0.14, 0.2, 0.14, PAL.ochre, [sx, 1.16, 1.32], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE4A0' });
  }

  // 一楼入口条纹布雨棚（奶白 × 暮紫红交替，带金属支架）
  const awCols = 8;
  const awW = 2.04;
  const sw = awW / awCols;
  for (let i = 0; i < awCols; i++) {
    const ax = -awW * 0.5 + sw * (i + 0.5);
    const col = i % 2 === 0 ? '#7E5A94' : '#F3E8D4';
    kit.box(sw + 0.005, 0.04, 0.72, col, [ax, 1.55, 1.54], { cls: CLS.detail, rot: [0.34, 0, 0] });
    // 下垂波浪流苏
    kit.box(sw * 0.92, 0.12, 0.03, col, [ax, 1.38, 1.88], { cls: CLS.detail });
  }
  for (const sx of [-0.98, 0.98]) {
    kit.tube([[sx, 1.2, 1.22], [sx, 1.42, 1.86]], 0.02, '#4A3E54', { cls: CLS.detail });
  }

  // 一楼左右橱窗 + 二楼三扇剧场大窗 + 侧窗
  addWindow(kit, { x: -1.12, y: 0.98, z: 1.19, w: 0.58, h: 0.62, rnd });
  addWindow(kit, { x: 1.12, y: 0.98, z: 1.19, w: 0.58, h: 0.62, rnd });
  addWindow(kit, { x: 0, y: 2.28, z: 1.17, w: 0.86, h: 0.66, shutters: true, shutterCol: '#69528A', rnd });
  addWindow(kit, { x: -1.08, y: 2.28, z: 1.17, w: 0.5, h: 0.56, flowerBox: true, rnd });
  addWindow(kit, { x: 1.08, y: 2.28, z: 1.17, w: 0.5, h: 0.56, flowerBox: true, rnd });
  addWindow(kit, { x: 1.58, y: 2.26, z: 0, ry: Math.PI / 2, w: 0.66, h: 0.56, rnd });
  addWindow(kit, { x: -1.58, y: 2.26, z: 0, ry: -Math.PI / 2, w: 0.66, h: 0.56, rnd });

  // 二楼前挑小阳台（木地板 + 围栏）
  kit.box(1.52, 0.08, 0.48, '#6B524A', [0, 1.84, 1.4], { cls: CLS.detail });
  kit.box(1.52, 0.06, 0.06, trim, [0, 2.24, 1.62], { cls: CLS.detail });
  for (let i = 0; i < 7; i++) {
    kit.box(0.045, 0.38, 0.045, trim, [-0.7 + (i / 6) * 1.4, 2.05, 1.62], { cls: CLS.detail });
  }
  for (const sx of [-0.72, 0.72]) {
    kit.box(0.05, 0.06, 0.44, trim, [sx, 2.24, 1.4], { cls: CLS.detail });
  }

  // 暮紫色错缝瓦顶 + 屋顶小老虎窗
  addTiledRoof(kit, {
    eaveY: 2.86,
    ridgeY: 4.08,
    width: 3.92,
    halfDepth: 1.72,
    wallHalfW: 1.58,
    wallHalfD: 1.17,
    gableCol: '#E7DCCB',
    tileCols: [PAL.violet, '#6A4E94', '#8669B2', '#5A407F', '#785CA3'],
    ridgeCol: '#483467',
    rows: 6,
    cols: 12,
    rnd,
  });

  // 老虎窗（屋顶前坡）
  kit.box(0.84, 0.64, 0.72, '#ECE2D2', [0, 3.32, 0.88], { cls: CLS.wash });
  kit.box(0.5, 0.42, 0.05, PAL.ochre, [0, 3.32, 1.25], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE099' });
  kit.box(0.04, 0.42, 0.06, trim, [0, 3.32, 1.27], { cls: CLS.detail });
  kit.box(0.52, 0.04, 0.06, trim, [0, 3.32, 1.27], { cls: CLS.detail });
  for (const s of [-1, 1]) {
    kit.box(0.64, 0.07, 0.94, '#5C4384', [s * 0.24, 3.74, 0.88], { cls: CLS.detail, flat: true, rot: [0, 0, -s * 0.62] });
  }

  // 悬垂暖色灯串（沿二楼檐下轻挂）
  kit.tube([[-1.72, 2.8, 1.66], [0, 2.52, 1.74], [1.72, 2.8, 1.66]], 0.014, '#3F354C', { cls: CLS.detail });
  for (let i = 0; i < 7; i++) {
    const t = (i + 0.5) / 7;
    const lx = -1.55 + t * 3.1;
    const ly = 2.78 - Math.sin(t * Math.PI) * 0.28 - 0.06;
    kit.sphere(0.055, 6, 5, PAL.ochre, [lx, ly, 1.72], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE7AA' });
  }

  // 门口小木画架/告示牌（纯抽象粉笔线条意象，不写文字）
  kit.box(0.52, 0.68, 0.05, '#5C463B', [1.28, 0.56, 1.64], { cls: CLS.detail, rot: [-0.16, -0.25, 0] });
  kit.box(0.42, 0.54, 0.03, '#3B4252', [1.29, 0.58, 1.67], { cls: CLS.detail, rot: [-0.16, -0.25, 0] });
  kit.box(0.24, 0.03, 0.02, '#EFE3CC', [1.29, 0.68, 1.69], { cls: CLS.detail, rot: [-0.16, -0.25, 0] });
  kit.box(0.18, 0.03, 0.02, '#E29E7D', [1.29, 0.58, 1.7], { cls: CLS.detail, rot: [-0.16, -0.25, 0] });

  kit.finish(g);
  g.add(blobShadow(2.7, 2.3));

  place(g);
  g.updateMatrixWorld(true);

  const wpDoor = new THREE.Vector3(0, 1.25, 1.55).applyMatrix4(g.matrixWorld);
  const wpBalcony = new THREE.Vector3(0, 2.35, 1.55).applyMatrix4(g.matrixWorld);
  const wpDormer = new THREE.Vector3(0, 3.35, 1.45).applyMatrix4(g.matrixWorld);
  registerWorldLamp(wpDoor, 4.8);
  registerWorldLamp(wpBalcony, 4.2);

  return {
    group: g,
    glows: [
      glows.add(wpDoor, 1.5, '#FFC96E', 0.88, 0.2),
      glows.add(wpBalcony, 1.45, '#FFD37A', 0.85),
      glows.add(wpDormer, 0.9, '#FFD882', 0.65),
    ],
  };
}

/** 3. 热榜码头：青碧瓦亭阁 + 临崖灯塔小阁楼 + 邮筒/货箱/酒桶 */
export function buildMatouPavilion(
  glows: GlowLayer,
  place: (g: THREE.Group) => void,
): BuiltHouse {
  const rnd = lcg(303);
  const kit = new PaintKit();
  const g = new THREE.Group();

  // 架空木平台 + 支撑桩
  kit.box(3.15, 0.16, 2.35, '#8A674C', [0, 0.28, 0], { cls: CLS.wash, grainKind: 1 });
  for (const sx of [-1.42, 0, 1.42]) {
    for (const sz of [-1.02, 1.02]) {
      kit.cyl(0.08, 0.09, 0.34, 6, '#5D4438', [sx, 0.12, sz], { cls: CLS.detail });
    }
  }

  // 主体小铺（偏左）
  kit.box(2.05, 1.56, 1.82, '#EFE6D5', [-0.36, 1.14, -0.05], { cls: CLS.wash, grainKind: 1 });
  // 木墙角柱与吧台窗台
  for (const sx of [-1.38, 0.66]) {
    for (const sz of [-0.96, 0.86]) {
      kit.box(0.09, 1.62, 0.09, '#4D5C62', [sx, 1.14, sz], { cls: CLS.detail });
    }
  }
  // 开放式暖光小铺窗口 + 吧台板
  addWindow(kit, { x: -0.38, y: 1.24, z: 0.86, w: 0.96, h: 0.6, shutters: true, shutterCol: '#388584', rnd });
  kit.box(1.16, 0.07, 0.28, '#9A7252', [-0.38, 0.86, 1.02], { cls: CLS.detail, grainKind: 1 });
  // 条纹遮阳小棚
  for (let i = 0; i < 6; i++) {
    const ax = -0.94 + i * 0.22;
    kit.box(0.225, 0.035, 0.56, i % 2 === 0 ? PAL.teal : '#F5EBD7', [ax, 1.72, 1.1], { cls: CLS.detail, rot: [0.35, 0, 0] });
  }
  // 侧门
  kit.box(0.58, 1.08, 0.08, '#536A6E', [-1.39, 0.92, 0.08], { cls: CLS.detail, rot: [0, -Math.PI / 2, 0] });

  // 主体青碧错缝瓦顶
  addTiledRoof(kit, {
    cx: -0.36,
    cz: -0.05,
    eaveY: 1.94,
    ridgeY: 2.88,
    width: 2.58,
    halfDepth: 1.32,
    wallHalfW: 1.02,
    wallHalfD: 0.91,
    gableCol: '#EAE0CE',
    tileCols: [PAL.teal, '#2D8380', '#48A9A5', '#34908D', '#2A7675'],
    ridgeCol: '#245F62',
    rows: 4,
    cols: 8,
    rnd,
  });

  // 右侧附属高挑灯塔小阁楼（拉出整座岛的天际线高低错落！）
  const tx = 1.02, tz = -0.18;
  kit.box(0.98, 2.38, 0.98, '#E7DEC9', [tx, 1.54, tz], { cls: CLS.wash, grainKind: 1 });
  for (const dx of [-0.49, 0.49]) {
    for (const dz of [-0.49, 0.49]) {
      kit.box(0.08, 2.42, 0.08, '#46585E', [tx + dx, 1.54, tz + dz], { cls: CLS.detail });
    }
  }
  // 阁楼观景台 + 护栏 + 四面暖光玻璃灯室 + 尖顶
  kit.box(1.22, 0.1, 1.22, '#6A5244', [tx, 2.74, tz], { cls: CLS.detail });
  kit.box(0.72, 0.62, 0.72, PAL.ochre, [tx, 3.12, tz], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE5A3' });
  for (const dx of [-0.36, 0.36]) {
    for (const dz of [-0.36, 0.36]) {
      kit.box(0.06, 0.68, 0.06, '#3B4952', [tx + dx, 3.12, tz + dz], { cls: CLS.detail });
    }
  }
  kit.cone(0.84, 0.78, 4, PAL.teal, [tx, 3.84, tz], { cls: CLS.wash, flat: true, rot: [0, Math.PI / 4, 0] });
  kit.cyl(0.025, 0.04, 0.32, 5, '#3E4D56', [tx, 4.3, tz], { cls: CLS.detail });
  kit.sphere(0.06, 6, 5, PAL.ochre, [tx, 4.46, tz], { cls: CLS.detail });

  // 码头小道具：堆叠木箱 + 铁箍木桶 + 暖红色邮筒
  kit.box(0.42, 0.42, 0.42, '#A77B55', [0.85, 0.56, 0.76], { cls: CLS.detail, rot: [0, 0.18, 0], grainKind: 1 });
  kit.box(0.32, 0.32, 0.32, '#B68A62', [0.88, 0.93, 0.73], { cls: CLS.detail, rot: [0, -0.25, 0], grainKind: 1 });
  kit.cyl(0.18, 0.2, 0.48, 8, '#8C6245', [-1.24, 0.59, 0.78], { cls: CLS.detail });
  kit.cyl(0.195, 0.195, 0.04, 8, '#4A4652', [-1.24, 0.48, 0.78], { cls: CLS.detail });
  kit.cyl(0.195, 0.195, 0.04, 8, '#4A4652', [-1.24, 0.7, 0.78], { cls: CLS.detail });
  // 小邮筒
  kit.cyl(0.04, 0.04, 0.55, 5, '#4A4652', [1.34, 0.62, 0.68], { cls: CLS.detail });
  kit.box(0.24, 0.3, 0.22, PAL.clay, [1.34, 0.98, 0.68], { cls: CLS.detail });
  kit.cyl(0.11, 0.11, 0.24, 7, PAL.clayDk, [1.34, 1.13, 0.68], { cls: CLS.detail, rot: [0, 0, Math.PI / 2] });

  kit.finish(g);
  g.add(blobShadow(2.4, 1.9));

  place(g);
  g.updateMatrixWorld(true);

  const wpShop = new THREE.Vector3(-0.38, 1.24, 1.1).applyMatrix4(g.matrixWorld);
  const wpBeacon = new THREE.Vector3(tx, 3.12, tz).applyMatrix4(g.matrixWorld);
  registerWorldLamp(wpShop, 3.8);
  registerWorldLamp(wpBeacon, 5.0);

  return {
    group: g,
    glows: [
      glows.add(wpShop, 1.15, '#FFC96E', 0.8),
      glows.add(wpBeacon, 1.7, '#FFE08A', 1.0, 0.28),
    ],
  };
}

/** 码头木栈桥（带护桩、拉绳、端头航标灯）+ 泊在云海上的带灯风帆小船 */
export function buildPierAndBoat(
  opts: {
    pierAngle: number;
    rimR: (a: number) => number;
    topY: (x: number, z: number) => number;
    bottomY: number;
  },
  glows: GlowLayer,
): { pier: THREE.Group; boat: THREE.Group; boatBase: THREE.Vector3; beaconGlow: THREE.Sprite } {
  const rnd = lcg(404);
  const pr = opts.rimR(opts.pierAngle) - 0.8;
  const px = Math.cos(opts.pierAngle) * pr;
  const pz = Math.sin(opts.pierAngle) * pr;
  const py = opts.topY(px, pz) - 0.06;

  const pier = new THREE.Group();
  const pkit = new PaintKit();

  // 两根主纵梁
  for (const sz of [-0.62, 0.62]) {
    pkit.box(3.8, 0.14, 0.12, '#6A4C3A', [1.8, -0.09, sz], { cls: CLS.detail, grainKind: 1 });
  }
  // 10 块错落手工木栈板
  for (let k = 0; k < 10; k++) {
    pkit.box(0.32, 0.1, 1.66 + (rnd() - 0.5) * 0.08, '#A97E58', [k * 0.39, 0, (rnd() - 0.5) * 0.04], {
      cls: CLS.detail,
      rot: [0, (rnd() - 0.5) * 0.05, 0],
      grainKind: 1,
      vary: 0.1,
    });
  }
  // 支撑桩 + 系船木桩 + 垂坠麻绳
  const postXs = [0.4, 1.8, 3.45];
  for (const x of postXs) {
    for (const sz of [-0.82, 0.82]) {
      pkit.cyl(0.075, 0.09, 1.55, 6, '#5A4134', [x, -0.35, sz], { cls: CLS.detail });
    }
  }
  for (const sz of [-0.82, 0.82]) {
    pkit.tube([[0.4, 0.38, sz], [1.1, 0.22, sz], [1.8, 0.38, sz]], 0.02, '#C7B08A', { cls: CLS.detail });
    pkit.tube([[1.8, 0.38, sz], [2.62, 0.22, sz], [3.45, 0.38, sz]], 0.02, '#C7B08A', { cls: CLS.detail });
  }
  // 栈桥端头航标灯柱
  pkit.cyl(0.04, 0.055, 1.45, 6, '#483D52', [3.45, 1.05, -0.82], { cls: CLS.detail });
  pkit.box(0.32, 0.05, 0.05, '#483D52', [3.6, 1.72, -0.82], { cls: CLS.detail });
  pkit.box(0.22, 0.28, 0.22, PAL.ochre, [3.72, 1.54, -0.82], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE4A0' });
  pkit.finish(pier);

  pier.position.set(px, py, pz);
  pier.rotation.y = -opts.pierAngle;
  pier.updateMatrixWorld(true);

  const wpPierLamp = new THREE.Vector3(3.72, 1.54, -0.82).applyMatrix4(pier.matrixWorld);
  registerWorldLamp(wpPierLamp, 3.8);
  const beaconGlow = glows.add(wpPierLamp, 1.25, '#FFD078', 0.9, 0.4);

  // 云海小木船：弧形船壳 + 舷缘 + 坐板 + 桅杆 + 微鼓奶油帆 + 船头小灯
  const boat = new THREE.Group();
  const bkit = new PaintKit();
  const hullGeo = new THREE.CylinderGeometry(0.62, 0.56, 2.35, 14, 1, false, Math.PI / 2, Math.PI);
  hullGeo.rotateZ(Math.PI / 2);
  bkit.add(hullGeo, PAL.clayLt, [0, 0.16, 0], { cls: CLS.wash, doubleSide: true, grainKind: 1 });
  // 船舷加深木条 + 三条横坐板
  for (const sz of [-0.58, 0.58]) {
    bkit.box(2.38, 0.09, 0.08, '#7A4E3B', [0, 0.22, sz], { cls: CLS.detail });
  }
  for (const bx of [-0.62, 0, 0.62]) {
    bkit.box(0.24, 0.06, 1.12, '#B68960', [bx, 0.14, 0], { cls: CLS.detail });
  }
  // 船首尾尖端饰木 + 桅杆 + 鼓起布帆
  bkit.cone(0.32, 0.55, 5, '#C97B5E', [1.32, 0.18, 0], { cls: CLS.wash, rot: [0, 0, -Math.PI / 2] });
  bkit.cyl(0.045, 0.06, 2.0, 6, '#6B4C3B', [0.1, 1.05, 0], { cls: CLS.detail });
  bkit.cyl(0.025, 0.025, 1.25, 5, '#6B4C3B', [0.1, 1.72, 0], { cls: CLS.detail, rot: [Math.PI / 2, 0, 0] });
  // 略微鼓起的帆面
  const sailGeo = new THREE.PlaneGeometry(0.95, 1.28, 4, 4);
  const sp = sailGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < sp.count; i++) {
    const u = sp.getX(i), v = sp.getY(i);
    sp.setZ(i, Math.cos(u * 1.4) * Math.cos(v * 1.1) * 0.14);
  }
  sailGeo.computeVertexNormals();
  bkit.add(sailGeo, PAL.cream, [0.56, 1.18, 0], { cls: CLS.wash, doubleSide: true, sway: 0.35 });
  // 船头小灯笼
  bkit.box(0.16, 0.2, 0.16, PAL.ochre, [1.22, 0.44, 0], { cls: CLS.bare, emissive: 1, emissiveColor: '#FFE4A0' });
  bkit.finish(boat);

  const boatBase = new THREE.Vector3(
    Math.cos(opts.pierAngle) * (pr + 5.15),
    opts.bottomY + 0.12,
    Math.sin(opts.pierAngle) * (pr + 5.15),
  );
  boat.position.copy(boatBase);
  boat.rotation.y = -opts.pierAngle + Math.PI / 2;

  return { pier, boat, boatBase, beaconGlow };
}
