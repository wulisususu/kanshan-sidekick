/**
 * 听雨亭轻陪伴（V5.0 模块 2.1）：陪坐时不调模型、不计时、不弹窗。
 * 静坐 18–35 秒（或轻点看山）后，看山头顶偶尔浮出一句手绘宣纸小气泡（人工审定的固定文案，缓步轮换），几秒后淡去；
 * 角落一枚很淡的小灯按钮「想听听别人的故事」→ 推门去同路人小屋。不点就永远安静陪坐。
 */
import { SIT_DELAY_MAX, SIT_DELAY_MIN, SIT_LINES } from '../heart/logic';

const SHOW_MS = 6200;
const FADE_MS = 900;
/** 气泡下沿离看山头顶再抬高一点：不贴着亭子正中挂的小方灯笼 */
export const SIT_BUBBLE_LIFT_PX = 18;

export class SitCompanion {
  private bubble: HTMLElement;
  private lamp: HTMLButtonElement;
  private timer = 0;
  private hideTimer = 0;
  /** 这一句浮出的时刻：淡入淡出按帧算（CSS 过渡在主循环很重时可能停住） */
  private shownAt = 0;
  private showMs = SHOW_MS;
  private idx = Math.floor(Math.random() * SIT_LINES.length);
  private on = false;
  /** 最近一次浮出的那句（调试 / E2E） */
  last: string | null = null;

  constructor(onStory: () => void) {
    this.bubble = document.createElement('p');
    this.bubble.className = 'sit-bubble';
    this.bubble.setAttribute('aria-live', 'polite');
    this.bubble.hidden = true;
    document.body.appendChild(this.bubble);
    this.lamp = document.createElement('button');
    this.lamp.type = 'button';
    this.lamp.className = 'sit-story';
    this.lamp.innerHTML = '<i aria-hidden="true"></i>想听听别人的故事';
    this.lamp.hidden = true;
    this.lamp.addEventListener('click', (e) => { e.stopPropagation(); onStory(); });
    document.body.appendChild(this.lamp);
  }

  get active() { return this.on; }

  start() {
    this.on = true;
    this.lamp.hidden = false;
    this.schedule();
  }

  stop() {
    this.on = false;
    clearTimeout(this.timer);
    clearTimeout(this.hideTimer);
    this.bubble.hidden = true;
    this.lamp.hidden = true;
  }

  /** 轻点看山：没有气泡在时，过一两秒浮一句（不连珠炮） */
  poke() {
    if (!this.on || !this.bubble.hidden) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.say(), 900 + Math.random() * 900);
  }

  /** 浮出下一句（E2E 可直接调；hold 让截图机上多停一会儿） */
  say(hold = SHOW_MS) {
    if (!this.on) return;
    clearTimeout(this.timer);
    this.idx = (this.idx + 1 + Math.floor(Math.random() * 2)) % SIT_LINES.length;
    this.last = SIT_LINES[this.idx];
    this.bubble.textContent = this.last;
    this.bubble.style.opacity = '0';
    this.bubble.hidden = false;
    this.shownAt = performance.now();
    this.showMs = hold;
    clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => { this.bubble.hidden = true; this.schedule(); }, hold + FADE_MS);
  }

  /** 每帧跟着看山的屏幕位置（头顶上方，再抬 SIT_BUBBLE_LIFT_PX） */
  place(x: number, y: number) {
    if (this.bubble.hidden) return;
    const age = performance.now() - this.shownAt;
    const a = Math.min(1, age / FADE_MS, Math.max(0, (this.showMs + FADE_MS - age) / FADE_MS));
    this.bubble.style.opacity = a.toFixed(3);
    this.bubble.style.left = `${Math.round(x)}px`;
    this.bubble.style.top = `${Math.round(y - SIT_BUBBLE_LIFT_PX)}px`;
  }

  private schedule() {
    clearTimeout(this.timer);
    if (!this.on) return;
    const s = SIT_DELAY_MIN + Math.random() * (SIT_DELAY_MAX - SIT_DELAY_MIN);
    this.timer = window.setTimeout(() => this.say(), s * 1000);
  }
}
