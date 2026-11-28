/**
 * 运动小游戏共用的极简水彩 HUD（DOM，不进 3D 世界：3D 里不写字）。
 *
 * - 顶部：本局连击 / 历史最高（一张小纸条）
 * - 判定字：完美 / 刚好 / 擦边救球，在看山头顶附近浮起再淡掉
 * - 结算卡：本局连击、历史最高、再来一局、退出球局
 * - 角落："退出球局"（回到副岛漫游；左上角另有"回到主岛"直接飞回）
 * - M6：计分条可换标签（连击 / 进球 / 得分），附带一排小格子（点球 5 球的进 / 失）或小爱心（篮球 3 颗心）；
 *   足球场上方一组手绘模式标签（颠球 / 点球大战）；结算卡按玩法给出几行成绩和若干按钮。
 */
export type Pip = 'pending' | 'hit' | 'miss' | 'now';
export interface CardOpts { title: string; lines: [string, string | number][]; record?: string | null; actions: { act: string; label: string }[] }
export class Hud {
  readonly root: HTMLElement;
  private score: HTMLElement;
  private best: HTMLElement;
  private prompt: HTMLElement;
  private card: HTMLElement;
  private pops: HTMLElement;
  private label: HTMLElement;
  private pipsEl: HTMLElement;
  private modesEl: HTMLElement;
  onExit: () => void = () => {};
  onAgain: () => void = () => {};
  /** 结算卡上除"再来一局 / 退出"以外的按钮（如"切去颠球"） */
  onAction: (act: string) => void = () => {};
  onMode: (id: string) => void = () => {};

  constructor() {
    const root = document.createElement('section');
    root.className = 'hud';
    root.hidden = true;
    root.innerHTML = `
      <div class="hud__bar"><span class="hud__label">连击</span><b class="hud__score">0</b><span class="hud__pips" aria-hidden="true"></span><span class="hud__best">最高 0</span></div>
      <div class="hud__modes" role="tablist" aria-label="玩法" hidden></div>
      <p class="hud__prompt"></p>
      <div class="hud__pops" aria-live="polite"></div>
      <div class="hud__card" hidden>
        <h3>这一局</h3>
        <p class="hud__line"><span>本局连击</span><b data-k="score">0</b></p>
        <p class="hud__line"><span>历史最高</span><b data-k="best">0</b></p>
        <p class="hud__record" hidden>新纪录！看山记住了</p>
        <div class="hud__lines"></div>
        <div class="hud__actions"><button data-act="again">再来一局</button><button data-act="exit">退出球局</button></div>
      </div>
      <button class="hud__back" data-act="exit">退出球局</button>
    `;
    document.body.appendChild(root);
    this.root = root;
    this.score = root.querySelector('.hud__score')!;
    this.best = root.querySelector('.hud__best')!;
    this.prompt = root.querySelector('.hud__prompt')!;
    this.card = root.querySelector('.hud__card')!;
    this.pops = root.querySelector('.hud__pops')!;
    this.label = root.querySelector('.hud__label')!;
    this.pipsEl = root.querySelector('.hud__pips')!;
    this.modesEl = root.querySelector('.hud__modes')!;
    root.addEventListener('pointerdown', (e) => {
      const t = e.target as HTMLElement;
      const mode = t.closest('[data-mode]')?.getAttribute('data-mode');
      if (mode) { e.stopPropagation(); e.preventDefault(); this.onMode(mode); return; }
      const act = t.closest('[data-act]')?.getAttribute('data-act');
      if (!act) return;
      e.stopPropagation();
      e.preventDefault();
      if (act === 'exit') this.onExit();
      else if (act === 'again') this.onAgain();
      else this.onAction(act);
    });
  }

  show(on: boolean) { this.root.hidden = !on; if (!on) { this.card.hidden = true; this.pops.textContent = ''; this.modes(null); } }

  set(score: number, best: number) {
    if (this.score.textContent !== String(score)) {
      this.score.textContent = String(score);
      this.score.classList.remove('bump');
      void this.score.offsetWidth;
      this.score.classList.add('bump');
    }
    this.best.textContent = `最高 ${best}`;
  }

  hint(text: string) { this.prompt.textContent = text; this.prompt.hidden = !text; }

  /** 计分条标签：连击 / 进球 / 得分 */
  setLabel(text: string) { this.label.textContent = text; }

  /** 一排小格子：点球 5 球（进 ● / 失 ✕ / 待踢 ○ / 正在踢）；null = 不显示 */
  pips(list: Pip[] | null) {
    this.pipsEl.hidden = !list;
    if (!list) { this.pipsEl.textContent = ''; return; }
    this.pipsEl.innerHTML = list.map((p) => `<i class="pip pip--${p}"></i>`).join('');
  }

  /** 小爱心：剩几颗 / 一共几颗 */
  hearts(left: number, max: number) {
    this.pipsEl.hidden = false;
    this.pipsEl.innerHTML = Array.from({ length: max }, (_, i) => `<i class="heart${i < left ? '' : ' heart--gone'}">♥</i>`).join('');
  }

  /** 足球场的模式标签；null = 不显示 */
  modes(list: { id: string; label: string }[] | null, current?: string) {
    this.modesEl.hidden = !list;
    if (!list) return;
    this.modesEl.innerHTML = list.map((m) => `<button type="button" role="tab" data-mode="${m.id}" aria-selected="${m.id === current}">${m.label}</button>`).join('');
  }

  /** 判定字：x、y 为屏幕像素 */
  pop(text: string, tier: string, x: number, y: number) {
    const el = document.createElement('span');
    el.className = `hud__pop hud__pop--${tier}`;
    el.textContent = text;
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
    this.pops.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  result(score: number, best: number, isRecord: boolean) {
    this.card.querySelector('h3')!.textContent = '这一局';
    this.card.querySelector<HTMLElement>('.hud__lines')!.innerHTML = '';
    this.card.querySelectorAll<HTMLElement>('.hud__line').forEach((l) => (l.hidden = false));
    this.card.querySelector('[data-k="score"]')!.textContent = String(score);
    this.card.querySelector('[data-k="best"]')!.textContent = String(best);
    const rec = this.card.querySelector('.hud__record') as HTMLElement;
    rec.textContent = '新纪录！看山记住了';
    rec.hidden = !isRecord;
    this.card.querySelector<HTMLElement>('.hud__actions')!.innerHTML = '<button data-act="again">再来一局</button><button data-act="exit">退出球局</button>';
    this.card.hidden = false;
  }

  /** 通用结算卡：几行成绩 + 一句纪录 + 若干按钮 */
  showCard(o: CardOpts) {
    this.card.querySelector('h3')!.textContent = o.title;
    this.card.querySelectorAll<HTMLElement>(':scope > .hud__line').forEach((l) => (l.hidden = true));
    const esc = (v: string | number) => String(v).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
    this.card.querySelector<HTMLElement>('.hud__lines')!.innerHTML = o.lines.map(([k, v]) => `<p class="hud__line"><span>${esc(k)}</span><b>${esc(v)}</b></p>`).join('');
    const rec = this.card.querySelector('.hud__record') as HTMLElement;
    rec.textContent = o.record ?? '';
    rec.hidden = !o.record;
    this.card.querySelector<HTMLElement>('.hud__actions')!.innerHTML = o.actions.map((a) => `<button data-act="${a.act}">${esc(a.label)}</button>`).join('');
    this.card.hidden = false;
  }

  hideResult() { this.card.hidden = true; }
  get resultOpen() { return !this.card.hidden; }
}
