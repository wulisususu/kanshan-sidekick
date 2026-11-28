/**
 * 运动小游戏共用的极简水彩 HUD（DOM，不进 3D 世界：3D 里不写字）。
 *
 * - 顶部：本局连击 / 历史最高（一张小纸条）
 * - 判定字：完美 / 刚好 / 擦边救球，在看山头顶附近浮起再淡掉
 * - 结算卡：本局连击、历史最高、再来一局、退出球局
 * - 角落："退出球局"（回到副岛漫游；左上角另有"回到主岛"直接飞回）
 */
export class Hud {
  readonly root: HTMLElement;
  private score: HTMLElement;
  private best: HTMLElement;
  private prompt: HTMLElement;
  private card: HTMLElement;
  private pops: HTMLElement;
  onExit: () => void = () => {};
  onAgain: () => void = () => {};

  constructor() {
    const root = document.createElement('section');
    root.className = 'hud';
    root.hidden = true;
    root.innerHTML = `
      <div class="hud__bar"><span class="hud__label">连击</span><b class="hud__score">0</b><span class="hud__best">最高 0</span></div>
      <p class="hud__prompt"></p>
      <div class="hud__pops" aria-live="polite"></div>
      <div class="hud__card" hidden>
        <h3>这一局</h3>
        <p class="hud__line"><span>本局连击</span><b data-k="score">0</b></p>
        <p class="hud__line"><span>历史最高</span><b data-k="best">0</b></p>
        <p class="hud__record" hidden>新纪录！看山记住了</p>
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
    root.addEventListener('pointerdown', (e) => {
      const act = (e.target as HTMLElement).closest('[data-act]')?.getAttribute('data-act');
      if (!act) return;
      e.stopPropagation();
      e.preventDefault();
      if (act === 'exit') this.onExit();
      if (act === 'again') this.onAgain();
    });
  }

  show(on: boolean) { this.root.hidden = !on; if (!on) { this.card.hidden = true; this.pops.textContent = ''; } }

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
    this.card.querySelector('[data-k="score"]')!.textContent = String(score);
    this.card.querySelector('[data-k="best"]')!.textContent = String(best);
    (this.card.querySelector('.hud__record') as HTMLElement).hidden = !isRecord;
    this.card.hidden = false;
  }

  hideResult() { this.card.hidden = true; }
  get resultOpen() { return !this.card.hidden; }
}
