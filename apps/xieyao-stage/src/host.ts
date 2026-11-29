/**
 * 宿主接口：小岛既能单独跑（浏览器原型，浮层里是标明「示例」的占位），
 * 也能被桌面端（apps/desktop 的 stage.html）嵌进去——桌面端在加载 main.ts 之前调用 setHost()，
 * 把真实业务页面（React 组件 + DesktopBridge）挂进宣纸浮层和剧场，并接管颠球最高分的持久化。
 *
 * 这里只放"挂载点"约定，不引用任何桌面端代码：xieyao-stage 自己不依赖 React / Electron。
 */
import type { HeartStoriesResult, IslandLamp, MoodId } from './heart/logic';

export type PaperKind = 'ask' | 'brief' | 'vote';
export type RoomId = 'fencha' | 'tonglu';
export type BestGame = 'penalty' | 'hoop' | 'hoopOne';

export interface StageHost {
  /** 第一档：把真实页面挂进宣纸浮层的内容区；close 让小岛收起浮层（镜头回去）。返回卸载函数。 */
  mountPaper?(kind: PaperKind, el: HTMLElement, close: () => void): () => void;
  /** 第二档：推门转场后把剧场页面挂进剧场纸卡；back 让小岛退出剧场。返回卸载函数。 */
  mountRoom?(id: RoomId, el: HTMLElement, back: () => void): () => void;
  /** 颠球最高分：桌面端存在 prefs.juggleBest（和桌宠老颠球共用一份）。 */
  juggleBest?: { load(): Promise<number>; save(best: number): void };
  /** M6：点球大战（5 球进几个）与篮球投篮（一局得分；hoopOne = 一命挑战）的最佳成绩；桌面端存在 prefs.penaltyBest / hoopBest / hoopOneBest。 */
  bests?: { load(game: BestGame): Promise<number>; save(game: BestGame, best: number): void };
  /** 看山序列帧的地址前缀（默认 'kanshan/'；桌面端走 kanshan://stage/ 协议）。 */
  assetBase?: string;
  /** M7 同路人小屋 · 心事剧场的数据与出口。不给就用内置示意剧本（网页原型）。 */
  heart?: HeartHost;
  /** M7 岛的记忆灯：桌面端存 prefs.islandLamps（最多 7 条 { day, weather }）；不给就存本机 localStorage。 */
  lamps?: { load(): Promise<IslandLamp[]>; save(list: IslandLamp[]): void };
  /** 开场直达某个地标（桌宠请帖「赴约」、调试）：'tonglu' 推门进心事剧场，'rain' 去听雨亭陪坐。 */
  startAt?: 'tonglu' | 'rain' | null;
}

/** 写给自己时存下的内容（桌面端存进加密的「看山记得」；网页原型只留在当前页面里） */
export interface HeartNote {
  mood: MoodId;
  /** 用户的话（默认原话；用户自己点了「用整理后的」才是整理稿） */
  text: string;
  /** 过几天问问我：0 = 不问，3 / 7 天后 */
  revisitDays: 0 | 3 | 7;
  /** 那晚更像哪一位（可能没选） */
  like: { name: string; question: string } | null;
}

export interface HeartHost {
  /** 找同路人：Mock 返回示意剧本，Live 走后端检索真实回答（失败降级要说明）。note 只用于这一次检索，不保存。 */
  stories(mood: MoodId, note: string): Promise<HeartStoriesResult>;
  /** 写给自己：存进「看山记得」。 */
  saveSelf(note: HeartNote): Promise<{ ok: boolean; message?: string }>;
  /** 打开知乎原回答 / 问题页（只允许知乎域名）。 */
  openExternal?(url: string): Promise<boolean>;
  /** 把原话复制到剪贴板。 */
  copy?(text: string): Promise<boolean>;
  /** 「看山记得」页签：挂真实页面；不给就显示本页存下的几句。返回卸载函数。 */
  mountMemory?(el: HTMLElement, back: () => void): () => void;
  /** 数据模式：mock 时卡片上标「示意剧本 · 演示数据」 */
  mode?(): 'mock' | 'live';
}

export const host: StageHost = {};

export function setHost(h: StageHost): void {
  Object.assign(host, h);
}

/** 读写某个玩法的最佳成绩：本机 localStorage 一份，宿主（桌面端 prefs）一份，取较大值 */
export function bestStore(game: BestGame) {
  const key = `xieyao.${game}Best`;
  let v = 0;
  try { v = Number(localStorage.getItem(key)) || 0; } catch { /* 隐私模式 */ }
  return {
    get: () => v,
    load: (cb: (best: number) => void) => {
      void host.bests?.load(game).then((h) => { if (Number.isFinite(h) && h > v) { v = h; cb(v); } }).catch(() => undefined);
    },
    save: (best: number) => {
      if (best <= v) return false;
      v = best;
      try { localStorage.setItem(key, String(v)); } catch { /* 隐私模式 */ }
      host.bests?.save(game, v);
      return true;
    },
  };
}
