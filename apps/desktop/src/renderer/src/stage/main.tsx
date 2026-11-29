/**
 * 「谢邀·入戏」水彩小岛窗口入口（V3.0 Milestone 5）。
 *
 * 小岛本体直接复用 apps/xieyao-stage 的源码（同一份三维场景、天气、地标、运动副岛与颠球）。
 * 加载小岛之前先 setHost()：
 *   - 第一档宣纸浮层 → 挂真实页面：随手问 QuickAsk / 今日看山报 DailyBrief / 高赞猜猜猜 HighVote；
 *   - 第二档推门剧场 → 分岔剧场挂 Decision；同路人小屋是小岛自己的「心事剧场」（M7），数据走 host.heart：
 *     Mock 示意剧本 / Live 复用后端检索证据（主进程 heart:stories），写给自己存进加密的「看山记得」，「看山记得」页签挂 Memory；
 *   - 岛的记忆灯 → prefs.islandLamps（最多 7 条，只有日期和天气）；
 *   - 颠球最高分 → prefs.juggleBest（和桌宠老颠球共用一份，取较大值）；点球大战 / 红土篮球（轻松换点 / 一命挑战）→ prefs.penaltyBest / hoopBest / hoopOneBest；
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
import { setHost, type BestGame, type PaperKind } from '@xieyao/host';
import { heartMemoryDraft } from '../../../shared/heart';
import { localDay } from '../../../shared/memory';
import { bridge } from '../lib/bridge';
import { usePanel } from '../panel/store';
import { LiveHost, type LiveTab } from './LiveHost';
import { setupWindowChrome } from './chrome';

const PAPER_ROUTE: Record<PaperKind, PanelRoute> = { ask: 'quick-ask', brief: 'daily-brief', vote: 'high-vote' };
const BEST_KEY = { penalty: 'penaltyBest', hoop: 'hoopBest', hoopOne: 'hoopOneBest' } as const satisfies Record<BestGame, string>;

/** 把一个真实页面挂进小岛给的容器；返回卸载函数。 */
function mount(el: HTMLElement, route: PanelRoute, close: () => void, tabs?: LiveTab[]): () => void {
  // tabs 目前没有剧场在用（同路人小屋换成了小岛自己的心事剧场），保留给以后的多入口剧场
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
  mountRoom: (id, el, back) => (id === 'fencha' ? mount(el, 'decision', back) : mount(el, 'memory', back)),
  heart: {
    stories: (mood, note) => bridge.heart.stories(mood, note),
    saveSelf: async (note) => {
      const r = await bridge.memory.create(heartMemoryDraft(note, localDay(new Date())));
      if (r.ok) return { ok: true };
      return { ok: false, message: r.reason === 'storage-unavailable' ? '这台电脑的系统安全存储不可用，看山不能加密保存，所以这次没存（原话还在框里）。' : '这次没存上，原话还在框里，可以再试一次。' };
    },
    openExternal: (url) => bridge.app.openExternal(url),
    copy: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    mountMemory: (el, back) => mount(el, 'memory', back),
    mode: () => (usePanel.getState().info?.apiMode === 'http' ? 'live' : 'mock'),
  },
  lamps: {
    load: async () => (await bridge.prefs.get()).islandLamps,
    save: (list) => void bridge.prefs.set({ islandLamps: list }),
  },
  bests: {
    load: async (g) => (await bridge.prefs.get())[BEST_KEY[g]],
    save: (g, best) => {
      void bridge.prefs.get().then((p) => {
        if (best > p[BEST_KEY[g]]) void bridge.prefs.set({ [BEST_KEY[g]]: best });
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
