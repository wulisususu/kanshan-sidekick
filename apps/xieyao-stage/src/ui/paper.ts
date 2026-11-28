/**
 * 第一档交互：半透明水彩宣纸浮层（不转场）。
 *
 * 镜头只轻轻偏一下，小岛照常下雨、转水车、亮灯；纸从画面一侧滑出来，直接在上面读写。
 * 点空白处或 Esc 立刻收回。
 *
 * 这里是 M4 的"壳子"：内容是标明「示例」的占位（不冒充真实热榜 / 真实回答）。
 * M5 会在同一个挂载点（.paper__body）里换成 apps/desktop 已联调的 React 组件：
 *   ask → QuickAsk，brief → DailyBrief，vote → HighVote（走 DesktopBridge）。
 */
import { host, type PaperKind } from '../host';
export type { PaperKind };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class PaperOverlay {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private title: HTMLElement;
  private sub: HTMLElement;
  kind: PaperKind | null = null;
  onClose: () => void = () => {};
  private unmount: (() => void) | null = null;

  constructor() {
    const el = document.createElement('aside');
    el.className = 'paper';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `
      <header class="paper__head">
        <div><h2 class="paper__title"></h2><p class="paper__sub"></p></div>
        <button class="paper__close" aria-label="收起">收起</button>
      </header>
      <div class="paper__body"></div>
      <p class="paper__foot">点小岛空白处或按 Esc 收起 · 小岛照常在下雨</p>
    `;
    document.body.appendChild(el);
    this.el = el;
    this.body = el.querySelector('.paper__body')!;
    this.title = el.querySelector('.paper__title')!;
    this.sub = el.querySelector('.paper__sub')!;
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
      this.el.classList.add('paper--open');
      this.el.setAttribute('aria-hidden', 'false');
      return;
    }
    if (kind === 'ask') this.renderAsk();
    if (kind === 'brief') this.renderBrief();
    if (kind === 'vote') this.renderVote();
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

  private renderAsk() {
    this.title.textContent = '随手问';
    this.sub.textContent = '刘看山就在广场上，想问就问';
    this.body.innerHTML = `
      <div class="ask__log">
        <p class="bubble bubble--ks">下着雨呢。想问点什么？我去翻翻大家是怎么说的。</p>
      </div>
      <form class="ask__form">
        <textarea rows="2" maxlength="200" placeholder="比如：下雨天适合读什么书？"></textarea>
        <button type="submit">问一问</button>
      </form>
      <p class="paper__note">演示版：正式版接入「随手问」，答案来自知乎上的真实回答。</p>
    `;
    const form = this.body.querySelector('form')!;
    const ta = form.querySelector('textarea')!;
    const log = this.body.querySelector('.ask__log')!;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = ta.value.trim();
      if (!q) { ta.focus(); return; }
      log.insertAdjacentHTML('beforeend', `<p class="bubble bubble--me">${esc(q)}</p><p class="bubble bubble--ks bubble--wait">（演示）这一问已经记下了。接入随手问之后，看山会在这里把高赞回答的要点讲给你听。</p>`);
      ta.value = '';
      log.scrollTop = log.scrollHeight;
    });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    setTimeout(() => ta.focus({ preventScroll: true }), 320);
  }

  private renderBrief() {
    const d = new Date();
    this.title.textContent = '今日看山报';
    this.sub.textContent = `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 热榜码头`;
    const items = [
      ['为什么下雨天的咖啡馆，总让人想多坐一会儿？', 92],
      ['第一次独自旅行，有哪些"早知道就好了"的事？', 78],
      ['有哪些看起来很笨、其实很有效的学习方法？', 64],
      ['你在城市里见过最温柔的一个瞬间是什么？', 51],
    ] as const;
    this.body.innerHTML = `
      <ol class="brief">
        ${items.map(([t, h], i) => `
          <li class="brief__item">
            <span class="brief__rank">${i + 1}</span>
            <div class="brief__main">
              <p class="brief__title">${t}</p>
              <span class="brief__heat"><i style="width:${h}%"></i></span>
            </div>
            <span class="brief__go" title="正式版跳转知乎原文">原文</span>
          </li>`).join('')}
      </ol>
      <p class="paper__note">以上是示例条目。正式版接入「今日看山报」，显示今天的知乎热榜，点「原文」跳到知乎。</p>
    `;
  }

  private renderVote() {
    this.title.textContent = '高赞猜猜猜';
    this.sub.textContent = '旧书店 · 两条回答，哪条收获了高赞？';
    this.body.innerHTML = `
      <p class="vote__q">（示例题）一个人住的第一年，最该学会的一件事是什么？</p>
      <div class="vote__cards">
        <button class="vote__card" data-k="a"><b>A</b><span>好好做一顿饭。不是为了省钱，是为了在最累的那天，也能照顾好自己。</span></button>
        <button class="vote__card" data-k="b"><b>B</b><span>学会修东西。灯泡、水龙头、柜门合页——会修的人，对生活有底气。</span></button>
      </div>
      <p class="vote__result" hidden></p>
      <p class="paper__note">演示题目与票数为示例。正式版接入「高赞猜猜猜」，题目来自知乎真实问答。</p>
    `;
    const res = this.body.querySelector('.vote__result') as HTMLElement;
    this.body.querySelectorAll<HTMLButtonElement>('.vote__card').forEach((b) => b.addEventListener('click', () => {
      this.body.querySelectorAll('.vote__card').forEach((c) => c.classList.toggle('vote__card--win', (c as HTMLElement).dataset.k === 'a'));
      this.body.querySelectorAll('.vote__card').forEach((c) => c.classList.add('vote__card--done'));
      res.hidden = false;
      res.textContent = b.dataset.k === 'a' ? '猜对了！（示例）A 的赞同更多。' : '差一点～（示例）这回是 A 的赞同更多。';
    }));
  }
}
