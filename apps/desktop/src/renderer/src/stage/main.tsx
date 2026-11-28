/**
 * 「谢邀·入戏」水彩小岛窗口入口（V3.0 Milestone 5）。
 *
 * 小岛本体直接复用 apps/xieyao-stage 的源码（同一份三维场景、天气、地标、运动副岛与颠球）。
 * 加载小岛之前先 setHost()：
 *   - 第一档宣纸浮层 → 挂真实页面：随手问 QuickAsk / 今日看山报 DailyBrief / 高赞猜猜猜 HighVote；
 *   - 第二档推门剧场 → 分岔剧场挂 Decision，同路人小屋挂「说说心事（QuickAsk）/ 看山记得（Memory）」；
 *   - 颠球最高分 → prefs.juggleBest（和桌宠老颠球共用一份，取较大值）；点球大战 / 红土篮球 → prefs.penaltyBest / hoopBest；
 *   - 看山序列帧 → kanshan://stage/（主进程从本机素材目录提供，素材不进仓库）。
 * 所有数据都走 preload 暴露的 DesktopBridge，Mock 与 Live 后端一样跑。
 */
import '../design-system/tokens.css';
import '../design-system/components.css';
import '../design-system/theme.css';
import '../panel/panel.css';
import '@xieyao/style.css';
import './stage.css';
import { createRoot } from 'react-dom/client';
import type { PanelRoute } from '../../../shared/pet/animation';
import { setHost, type PaperKind } from '@xieyao/host';
import { bridge } from '../lib/bridge';
import { usePanel } from '../panel/store';
import { LiveHost, type LiveTab } from './LiveHost';
import { setupWindowChrome } from './chrome';

const PAPER_ROUTE: Record<PaperKind, PanelRoute> = { ask: 'quick-ask', brief: 'daily-brief', vote: 'high-vote' };
const TONGLU_TABS: LiveTab[] = [
  { route: 'quick-ask', label: '说说心事' },
  { route: 'memory', label: '看山记得' },
];

/** 把一个真实页面挂进小岛给的容器；返回卸载函数。 */
function mount(el: HTMLElement, route: PanelRoute, close: () => void, tabs?: LiveTab[]): () => void {
  const box = document.createElement('div');
  box.className = 'xy-live';
  el.appendChild(box);
  const root = createRoot(box);
  root.render(<LiveHost route={route} tabs={tabs} onClose={close} />);
  return () => {
    root.unmount();
    box.remove();
  };
}

// 面板页面共用的状态（偏好、服务状态、任务快照）：整个窗口订阅一次
usePanel.getState().init();
setupWindowChrome();

setHost({
  assetBase: 'kanshan://stage/',
  mountPaper: (kind, el, close) => mount(el, PAPER_ROUTE[kind], close),
  mountRoom: (id, el, back) => (id === 'fencha' ? mount(el, 'decision', back) : mount(el, 'quick-ask', back, TONGLU_TABS)),
  bests: {
    load: async (g) => { const p = await bridge.prefs.get(); return g === 'penalty' ? p.penaltyBest : p.hoopBest; },
    save: (g, best) => {
      void bridge.prefs.get().then((p) => {
        const cur = g === 'penalty' ? p.penaltyBest : p.hoopBest;
        if (best > cur) void bridge.prefs.set(g === 'penalty' ? { penaltyBest: best } : { hoopBest: best });
      });
    },
  },
  juggleBest: {
    load: async () => (await bridge.prefs.get()).juggleBest,
    save: (best) => {
      void bridge.prefs.get().then((p) => {
        if (best > p.juggleBest) void bridge.prefs.set({ juggleBest: best });
      });
    },
  },
});

// 宿主就绪后再加载小岛（main.ts 在模块顶层就开始搭场景）
void import('@xieyao/main');
