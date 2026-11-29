/**
 * 岛的记忆灯（V5.0 模块 2.2）：广场南沿 7 盏小纸灯笼，按 islandLamps 点亮对应天气色的柔和光晕。
 * 灯笼本体在 island.ts 里进了 env 合批（不新增网格）；亮灯只用 GlowLayer 精灵（不占 MAX_LAMPS 墙面回弹名额）。
 * 只有日期和天气，没有天数统计、没有连续、没有徽章。
 */
import * as THREE from 'three';
import type { GlowLayer } from '../painted/effects';
import { LAMP_COLOR, MAX_LAMPS, lampLabel, type IslandLamp } from '../heart/logic';

export class MemoryLamps {
  private sprites: THREE.Sprite[] = [];
  private halos: THREE.Sprite[] = [];
  private list: IslandLamp[] = [];

  constructor(private readonly glows: GlowLayer, spots: THREE.Vector3[]) {
    for (const p of spots.slice(0, MAX_LAMPS)) {
      // 一小团灯芯 + 一圈很淡的大光晕（落在石板上的暖意）
      this.sprites.push(glows.add(p, 0.38, '#FFE6A8', 0, 0.25));
      this.halos.push(glows.add(p.clone().add(new THREE.Vector3(0, -0.35, 0)), 1.1, '#FFE6A8', 0, 0.15));
    }
  }

  get lamps(): readonly IslandLamp[] { return this.list; }

  /** 最近的灯排在最靠中间（看山脚边）：按日期从两侧往中间点 */
  set(list: IslandLamp[]) {
    this.list = list.slice(-MAX_LAMPS);
    const order = [3, 2, 4, 1, 5, 0, 6];
    const recentFirst = [...this.list].reverse();
    this.sprites.forEach((sp, i) => {
      const k = order.indexOf(i);
      const lamp = recentFirst[k];
      const col = new THREE.Color(lamp ? LAMP_COLOR[lamp.weather] : '#FFE6A8');
      (sp.material as THREE.SpriteMaterial).color.copy(col);
      (this.halos[i].material as THREE.SpriteMaterial).color.copy(col);
      this.glows.setBase(sp, lamp ? 0.95 : 0);
      this.glows.setBase(this.halos[i], lamp ? 0.32 : 0);
      sp.userData.lamp = lamp ?? null;
    });
  }

  /** 悬停：离指针最近、亮着的那盏（屏幕像素 r 以内）→ 一句柔和的日期与天气 */
  hover(px: number, py: number, camera: THREE.Camera, offset: THREE.Vector3, w: number, h: number, r = 22): { label: string; x: number; y: number } | null {
    let best: { label: string; x: number; y: number; d: number } | null = null;
    for (const sp of this.sprites) {
      const lamp = sp.userData.lamp as IslandLamp | null;
      if (!lamp) continue;
      const v = sp.position.clone().add(offset).project(camera);
      if (v.z > 1) continue;
      const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h, d = Math.hypot(x - px, y - py);
      if (d < r && (!best || d < best.d)) best = { label: lampLabel(lamp), x, y, d };
    }
    return best;
  }

  /** 调试：每盏灯的屏幕位置与是否亮着 */
  screen(camera: THREE.Camera, offset: THREE.Vector3, w: number, h: number) {
    return this.sprites.map((sp) => {
      const v = sp.position.clone().add(offset).project(camera);
      const lamp = sp.userData.lamp as IslandLamp | null;
      return { lit: Boolean(lamp), label: lamp ? lampLabel(lamp) : null, x: Math.round((v.x * 0.5 + 0.5) * w), y: Math.round((-v.y * 0.5 + 0.5) * h) };
    });
  }
}
