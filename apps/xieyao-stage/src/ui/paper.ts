/**
 * 第一档交互：半透明水彩宣纸浮层（不转场）。
 *
 * 镜头只轻轻偏一下，小岛照常下雨、转水车、亮灯；纸从画面一侧滑出来，直接在上面读写。
 * 点空白处或 Esc 立刻收回。
 *
 * 桌面宿主在宣纸层挂载现有业务页面。
 */
import { host, type PaperKind } from '../host';
export type { PaperKind };

const TITLES: Record<PaperKind, string> = { ask: '随手问', brief: '今日看山报', vote: '高赞猜猜猜' };

export class PaperOverlay {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private title: HTMLElement;
  kind: PaperKind | null = null;
  onClose: () => void = () => {};
  private unmount: (() => void) | null = null;

  constructor() {
    const el = document.createElement('aside');
    el.className = 'paper';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `
      <header class="paper__head">
        <h2 class="paper__title"></h2>
        <button class="paper__close" aria-label="收起">收起</button>
      </header>
      <div class="paper__body"></div>
      <p class="paper__foot">点小岛空白处或按 Esc 收起 · 小岛照常在下雨</p>
    `;
    document.body.appendChild(el);
    this.el = el;
    this.body = el.querySelector('.paper__body')!;
    this.title = el.querySelector('.paper__title')!;
    el.querySelector('.paper__close')!.addEventListener('click', () => this.onClose());
    // 纸上的操作不穿透到画布
    for (const ev of ['pointerdown', 'wheel', 'click']) el.addEventListener(ev, (e) => e.stopPropagation());
    el.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key !== 'Escape') e.stopPropagation(); });
  }

  get open() { return this.kind !== null; }

  show(kind: PaperKind) {
    this.kind = kind;
    this.el.dataset.kind = kind;
    this.unmount?.();
    this.unmount = null;
    if (host.mountPaper) {
      // 桌面端：真实页面自带标题栏（返回 · 标题 · 数据标签 · 关闭），宣纸只当底子
      this.el.classList.add('paper--live');
      this.body.textContent = '';
      this.unmount = host.mountPaper(kind, this.body, () => this.onClose());
    } else {
      this.el.classList.remove('paper--live');
      this.title.textContent = TITLES[kind];
      this.body.textContent = '请在桌面应用打开小岛，使用这项服务。';
    }
    this.el.classList.add('paper--open');
    this.el.setAttribute('aria-hidden', 'false');
  }

  hide() {
    this.kind = null;
    // 等纸滑出去再卸载，收起动画里内容不闪没
    const un = this.unmount;
    this.unmount = null;
    if (un) setTimeout(un, 420);
    this.el.classList.remove('paper--open');
    this.el.setAttribute('aria-hidden', 'true');
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

}
