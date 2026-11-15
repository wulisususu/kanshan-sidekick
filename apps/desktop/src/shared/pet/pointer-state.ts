/**
 * 桌宠窗口“穿透 / 可点击”状态（渲染进程使用，纯逻辑，便于测试）。
 *
 * 输入有两路：系统转发的 mousemove，以及主进程按光标位置推送的指针（main/pet-pointer.ts，光标停在窗口内时每 500ms 心跳一次）。
 * - 光标在角色或气泡 / 菜单上 → 可点击；离开到透明区 LEAVE_DELAY_MS 后穿透；离开窗口立即穿透。
 * - 兜底：FALLBACK_MS 内两路都没有任何上报，才按“光标已离开”处理改回穿透（主进程失联时的安全默认）。
 *   以前兜底只看“多久没移动”，光标静止停在角色上 2 秒就被改成穿透，而静止时又没有新的移动事件，点击就落到下层。
 * - 拖动中、菜单 / 预览卡打开时不触发兜底；主进程 reset 后本地状态同步为穿透，并丢掉被打断的拖动。
 */
export const LEAVE_DELAY_MS = 80;
export const FALLBACK_MS = 2000;

export interface PointerDeps {
  /** 通知主进程改变窗口的穿透状态。 */
  setIgnore(ignore: boolean): void;
  /** 窗口坐标是否落在可交互区域（角色命中图、气泡、菜单、预览卡）。 */
  over(x: number, y: number): boolean;
  now(): number;
  setTimer(fn: () => void, ms: number): number;
  clearTimer(id: number): void;
}

export class PetPointerController {
  private ignoring = true;
  private dragging = false;
  private holding = false;
  private leaveTimer: number | null = null;
  private lastSignal: number;

  constructor(private readonly d: PointerDeps) {
    this.lastSignal = d.now();
  }

  get isIgnoring(): boolean {
    return this.ignoring;
  }

  private apply(ignore: boolean): void {
    if (this.ignoring === ignore) return;
    this.ignoring = ignore;
    this.d.setIgnore(ignore);
  }

  private clearLeave(): void {
    if (this.leaveTimer !== null) this.d.clearTimer(this.leaveTimer);
    this.leaveTimer = null;
  }

  /** 一次光标位置上报（转发的 mousemove 或主进程推送 / 心跳）。返回是否落在可交互区域。 */
  move(x: number, y: number): boolean {
    this.lastSignal = this.d.now();
    if (this.dragging) return false;
    const over = this.d.over(x, y);
    if (over) {
      this.clearLeave();
      this.apply(false);
    } else if (this.leaveTimer === null && !this.ignoring) {
      this.leaveTimer = this.d.setTimer(() => {
        this.leaveTimer = null;
        this.apply(true);
      }, LEAVE_DELAY_MS);
    }
    return over;
  }

  /** 光标离开窗口（mouseleave 或主进程 inside=false）。 */
  leave(): void {
    this.lastSignal = this.d.now();
    if (this.dragging) return;
    this.clearLeave();
    this.apply(true);
  }

  /** 主进程已把窗口重置为穿透（颠球结束、面板关闭等）：同步本地状态，不再重复发 IPC。 */
  reset(): void {
    this.clearLeave();
    this.dragging = false;
    this.ignoring = true;
    this.lastSignal = this.d.now();
  }

  setDragging(dragging: boolean): void {
    this.dragging = dragging;
    this.lastSignal = this.d.now();
  }

  /** 菜单或预览卡打开期间窗口保持可交互（由它们自己的失焦关闭逻辑负责收尾）。 */
  setHolding(holding: boolean): void {
    this.holding = holding;
    this.lastSignal = this.d.now();
  }

  /** 定期调用（约 500ms）：长时间没有任何上报才改回穿透。 */
  tick(): void {
    if (!this.ignoring && !this.dragging && !this.holding && this.d.now() - this.lastSignal > FALLBACK_MS) this.apply(true);
  }
}
