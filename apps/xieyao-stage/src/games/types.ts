/**
 * 运动副岛的插件约定：**场地**（venue，scene/sports.ts 负责造）和**玩法**（games/*）解耦。
 *
 * - 场地只提供空间信息（场心、场地轴向、边界、地面高度、最佳观赛机位）和场边灯塔；
 * - 玩法拿到场地 + 共用服务（计分 HUD、粒子、音效、战绩回调）就能跑；
 * - 二期的篮球半场、投壶、飞盘……只要再写一个 SportGame，挂到场地的预留空地（venue.slots）上。
 */
import type * as THREE from 'three';
import type { Hud } from './hud';
import type { Particles } from './fx';
import type { Sfx } from './audio';

export interface Venue {
  /** 场心（地面，岛坐标） */
  center: THREE.Vector3;
  /** 场地长轴 / 短轴（水平单位向量） */
  axisX: THREE.Vector3;
  axisZ: THREE.Vector3;
  /** 白线以内的半长、半宽 */
  half: THREE.Vector2;
  /** 草面高度 */
  groundY: number;
  /** 两个球门口中心（地面） */
  goals: THREE.Vector3[];
  /** 最佳观赛机位 */
  shot: { pos: THREE.Vector3; target: THREE.Vector3 };
  /** 灯塔当前亮度 0..1（暴雨、深夜自动点亮） */
  lampK(): number;
  /** 场边灯塔微闪一下（高连击彩蛋） */
  flash(strength?: number): void;
  /** 预留给二期运动的空地（场心 + 半尺寸） */
  slots: Record<string, { center: THREE.Vector3; half: THREE.Vector2 }>;
  /** 球门几何：门柱内侧半宽、横梁高、网兜深（米） */
  goal: { halfWidth: number; height: number; depth: number; post: number };
  /** 球打进网：at = 撞网点（岛坐标），power 0..1 → 球网真实鼓起、抖几下 */
  netHit(at: THREE.Vector3, power: number): void;
}

/** 红土篮球半场（scene/sports.ts 造，games/hoopShot.ts 玩） */
export interface CourtVenue {
  /** 半场中心（地面，岛坐标）与红土面高度 */
  center: THREE.Vector3;
  groundY: number;
  /** 篮筐：圈心（岛坐标）、内半径、圈管半径 */
  rim: { center: THREE.Vector3; radius: number; tube: number };
  /** 篮板：板面中心、半宽 / 半高、朝球场的法线 */
  board: { center: THREE.Vector3; halfW: number; halfH: number; normal: THREE.Vector3 };
  /** 投篮点（看山站的位置，地面）：罚球线 → 左底角 → 右底角 → 左 45° → 弧顶 → 右 45° */
  spots: { at: THREE.Vector3; name: string }[];
  /** 红土场边界（球滚出去会被场边挡住） */
  bounds: { min: THREE.Vector2; max: THREE.Vector2 };
  lampK(): number;
  flash(strength?: number): void;
  /** 进球刷网：power 0..1，swish 时篮网大幅抖动 */
  netKick(power: number): void;
}

export interface GameResult { game: string; score: number; best: number; isRecord: boolean; mode?: string }

export interface GameServices {
  camera: THREE.PerspectiveCamera;
  hud: Hud;
  fx: Particles;
  sfx: Sfx;
  /** 玩家点了"回到主岛" */
  exit(): void;
  /** 一局结束：M5 接 DesktopBridge（prefs.juggleBest） */
  result(r: GameResult): void;
}

export interface SportGame {
  readonly id: string;
  readonly title: string;
  /** 挂在岛坐标下（和场地同一坐标系） */
  readonly group: THREE.Group;
  /** 点了设施、镜头切到观赛机位时调用：进入"准备开球"（先把球带回开球点） */
  start(): void;
  /** 退出球局（回到副岛漫游）：HUD 收起，人和球留在原地不瞬移 */
  stop(): void;
  /** 上岛 / 离岛：角色在场地上站着等你（漫游时可见），离岛时收起、场地复位 */
  present?(on: boolean): void;
  /** 点击 / 空格。at = performance.now() 时间戳（按下那一刻，用于亚帧精确判定） */
  tap(at: number): void;
  /** dt：秒（已被调用方截断）；now：performance.now() */
  update(dt: number, now: number): void;
  readonly active: boolean;
}

export type GameFactory = (venue: Venue, services: GameServices) => SportGame;

/**
 * 运动公园里的一个可玩项目（M6）：在 SportGame 之上补齐镜头、指针和"站场"约定，
 * main.ts 只认这个接口，三种玩法（颠球 / 点球大战 / 篮球投篮）可以随时切换。
 */
export interface ParkGame extends SportGame {
  readonly debug: Record<string, unknown>;
  /** 上岛漫游时站在场上等你（true）/ 收起（false） */
  present(on: boolean): void;
  /**
   * 观赛机位：dir = 从取景中心指向镜头的方向；wide = 整片场地该装下的点；
   * focus = 此刻该装下的点；zoom = 'near' 时镜头可以稍微推近（但不比 wide 更远、不近于它的六成）
   */
  view(): { dir: THREE.Vector3; wide: THREE.Vector3[]; focus: THREE.Vector3[]; zoom: 'wide' | 'near' };
  /** 拖动瞄准（点球 / 投篮）；没有这个方法的玩法用 tap() */
  pointer?(type: 'down' | 'move' | 'up', ray: THREE.Ray, screen: { x: number; y: number }): void;
  /** 结算卡上的"再来一局" */
  restart?(): void;
  /** 玩法自带的模式标签（如红土篮球：轻松换点 / 一命挑战）；没有就用场地的玩法标签 */
  readonly modes?: { id: string; label: string }[];
  readonly mode?: string;
  setMode?(id: string): void;
}
