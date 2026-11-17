/**
 * 桌宠穿透状态（任务 1：关闭页面后桌宠可能无法点击）。
 * 复现路径：光标停在角色身上不动超过 2 秒 → 原兜底计时器只看“多久没收到移动”，把窗口改回穿透；
 * 主进程和系统转发都只在光标移动时才上报，于是光标没动、窗口却已穿透，点击落到下层，直到用户挪一下鼠标。
 * 典型场景：单击桌宠收起面板后原地再点一次。
 */
import { describe, expect, it } from 'vitest';
import { FALLBACK_MS, LEAVE_DELAY_MS, PetPointerController } from '../pet/pointer-state';

function harness(overBody = (x: number, y: number) => x >= 60 && x < 220 && y >= 128 && y < 288) {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let seq = 0;
  const ipc: boolean[] = [];
  const c = new PetPointerController({
    setIgnore: (v) => ipc.push(v),
    over: overBody,
    now: () => now,
    setTimer: (fn, ms) => {
      timers.set(++seq, { at: now + ms, fn });
      return seq;
    },
    clearTimer: (id) => void timers.delete(id),
  });
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      now = due[1].at;
      timers.delete(due[0]);
      due[1].fn();
    }
    now = end;
  };
  return { c, ipc, advance };
}

const BODY = { x: 140, y: 208 };
const EMPTY = { x: 10, y: 10 };

describe('PetPointerController', () => {
  it('光标停在角色上超过 2 秒：只要主进程还在上报（心跳），窗口保持可点击', () => {
    const { c, ipc, advance } = harness();
    c.move(BODY.x, BODY.y);
    expect(c.isIgnoring).toBe(false);
    for (let t = 0; t < 6; t++) {
      advance(500);
      c.move(BODY.x, BODY.y); // 主进程心跳：坐标没变也会重发
      c.tick();
    }
    expect(c.isIgnoring).toBe(false);
    expect(ipc).toEqual([false]);
  });

  it('兜底把窗口改回穿透后，坐标没变的下一次上报会立刻恢复可点击（不必挪鼠标）', () => {
    const { c, advance } = harness();
    c.move(BODY.x, BODY.y);
    advance(FALLBACK_MS + 100);
    c.tick(); // 2 秒没有任何上报：兜底穿透（主进程失联时的安全默认）
    expect(c.isIgnoring).toBe(true);
    c.move(BODY.x, BODY.y); // 同一坐标的心跳到达
    expect(c.isIgnoring).toBe(false);
  });

  it('透明区域仍穿透：光标移到透明处短暂延迟后穿透；离开窗口立即穿透', () => {
    const { c, advance } = harness();
    c.move(BODY.x, BODY.y);
    c.move(EMPTY.x, EMPTY.y);
    expect(c.isIgnoring).toBe(false); // 跨过身体边缘的小间隙不闪烁
    advance(LEAVE_DELAY_MS + 1);
    expect(c.isIgnoring).toBe(true);
    c.move(BODY.x, BODY.y);
    c.leave();
    expect(c.isIgnoring).toBe(true);
  });

  it('主进程 reset：本地状态同步为穿透，被打断的拖动不会残留', () => {
    const { c, ipc } = harness();
    c.move(BODY.x, BODY.y);
    c.setDragging(true);
    c.reset();
    expect(c.isIgnoring).toBe(true);
    expect(ipc).toEqual([false]); // reset 由主进程完成，渲染进程不再重复发 IPC
    c.move(BODY.x, BODY.y); // 拖动已清除：新的上报照常生效
    expect(c.isIgnoring).toBe(false);
  });

  it('拖动、菜单 / 预览卡打开期间兜底不会把窗口改成穿透', () => {
    const { c, advance } = harness();
    c.move(BODY.x, BODY.y);
    c.setHolding(true);
    advance(FALLBACK_MS * 3);
    c.tick();
    expect(c.isIgnoring).toBe(false);
    c.setHolding(false);
    c.setDragging(true);
    advance(FALLBACK_MS * 3);
    c.tick();
    expect(c.isIgnoring).toBe(false);
  });
});
