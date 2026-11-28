/**
 * 无边框小岛窗口的"窗框"：顶部整条可拖动窗口；右上角「展开大窗 / 缩回小窗」、最小化、关闭。
 * 窗口拖窄 / 拖矮时给 body 加紧凑标记（CSS 里精简天气条、藏底部提示），不遮挡小岛主体。
 */
import { bridge } from '../lib/bridge';

export function setupWindowChrome(): void {
  const bar = document.querySelector<HTMLElement>('.win-bar');
  const sizeBtn = bar?.querySelector<HTMLButtonElement>('[data-act="size"]');
  const paint = (expanded: boolean) => {
    if (!sizeBtn) return;
    sizeBtn.textContent = expanded ? '缩回小窗' : '展开大窗';
    sizeBtn.setAttribute('aria-label', sizeBtn.textContent);
    document.body.classList.toggle('expanded', expanded);
  };
  bar?.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (act === 'size') void bridge.stage.toggleSize().then((s) => paint(s.expanded));
    if (act === 'min') bridge.stage.minimize();
    if (act === 'close') bridge.stage.close();
  });
  bridge.stage.onState((s) => paint(s.expanded));
  void bridge.stage.state().then((s) => paint(s.expanded));

  const compact = () => {
    document.body.classList.toggle('compact', innerWidth < 720 || innerHeight < 480);
    document.body.classList.toggle('tiny', innerWidth < 560 || innerHeight < 400);
  };
  addEventListener('resize', compact);
  compact();
}
