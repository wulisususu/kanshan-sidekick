/**
 * 桌宠热区的指针来源（修复：颠球结束后桌宠点击无反应）。
 *
 * 桌宠窗口平时是鼠标穿透（setIgnoreMouseEvents(true, { forward: true })），渲染进程靠“转发的鼠标移动”判断光标是否在角色身上，
 * 在身上时才关闭穿透。问题是这条路完全依赖系统转发：
 * - Windows：转发靠 Electron 的低级鼠标钩子，全屏透明的颠球覆盖窗口出现、销毁之后，桌宠可能收不到转发的移动，
 *   窗口就一直停在穿透状态，点击直接落到下层；
 * - Linux / X11：根本不支持 forward，桌宠从启动起就点不到。
 * 这里由主进程定时读取光标位置（screen.getCursorScreenPoint，开销很小），光标在桌宠窗口范围内时把窗口坐标推给渲染进程，
 * 与系统转发的 mousemove 走同一套热区判断；离开时推一次 inside=false。系统转发正常时两条路结果一致，互不冲突。
 * 颠球进行中暂停推送（覆盖窗口负责输入）；结束时 sync() 强制推送一次当前状态。
 * 光标停在窗口内不动时每 HEARTBEAT_MS 重发一次（心跳）：渲染进程的兜底只在“完全收不到上报”时才改回穿透，
 * 静止的光标也能让窗口保持 / 恢复可点击。
 */
import type { PetPointer } from '../shared/ipc';

/** 光标静止在桌宠窗口内时的重发间隔。 */
export const HEARTBEAT_MS = 500;

export interface Point { x: number; y: number }
export interface Bounds { x: number; y: number; width: number; height: number }

export interface PetPointerDeps {
  cursor(): Point;
  /** 桌宠窗口当前范围；窗口不存在或隐藏时返回 null。 */
  bounds(): Bounds | null;
  /** 是否需要推送（颠球进行中为 false）。 */
  active(): boolean;
  send(p: PetPointer): void;
  now?(): number;
}

export class PetPointerWatch {
  private inside = false;
  private last: string | null = null;
  private lastSent = 0;

  constructor(private readonly deps: PetPointerDeps) {}

  /** 每个定时周期调用一次：只在光标位于窗口内且移动了、或刚离开窗口时推送。 */
  tick(): void {
    this.update(false);
  }

  /** 强制推送一次当前状态（带 reset 标记），用于颠球结束等需要重新同步的时刻。 */
  sync(): void {
    this.update(true);
  }

  private update(reset: boolean): void {
    const b = this.deps.bounds();
    if (!b || !this.deps.active()) {
      if (this.inside || reset) this.deps.send(reset ? { inside: false, reset: true } : { inside: false });
      this.inside = false;
      this.last = null;
      return;
    }
    const c = this.deps.cursor();
    const x = Math.round(c.x - b.x);
    const y = Math.round(c.y - b.y);
    const within = x >= 0 && y >= 0 && x < b.width && y < b.height;
    if (within) {
      const key = `${x},${y}`;
      const now = this.deps.now ? this.deps.now() : Date.now();
      if (reset || key !== this.last || now - this.lastSent >= HEARTBEAT_MS) {
        this.deps.send(reset ? { inside: true, x, y, reset: true } : { inside: true, x, y });
        this.lastSent = now;
      }
      this.inside = true;
      this.last = key;
    } else {
      if (this.inside || reset) this.deps.send(reset ? { inside: false, reset: true } : { inside: false });
      this.inside = false;
      this.last = null;
    }
  }
}
