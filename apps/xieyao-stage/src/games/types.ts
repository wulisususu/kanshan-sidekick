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
}

export interface GameResult { game: string; score: number; best: number; isRecord: boolean }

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
