/**
 * 小岛里的真实业务页面宿主（V3.0 2.2「业务复用原则」）。
 *
 * 直接复用面板窗口的页面组件（QuickAsk / DailyBrief / HighVote / Decision / Memory …），
 * 数据全部走 preload 暴露的同一个 DesktopBridge（主进程 TaskRuntime、缓存、加密存储、Mock / Live 后端），
 * 这里只负责：页面内跳转的小历史栈、返回键、关闭 → 交还给小岛（收起宣纸 / 退出剧场），以及一层水彩宣纸皮肤。
 */
import { useCallback, useState, type ReactElement } from 'react';
import type { PanelRoute } from '../../../shared/pet/animation';
import { PageDirection, PanelMenuBack, Toast, useToast, type PageEnter } from '../design-system';
import { usePanel } from '../panel/store';
import type { PageIntent, PageProps } from '../panel/types';
import { QuickAsk } from '../panel/features/QuickAsk';
import { Decision } from '../panel/features/Decision';
import { DailyBrief } from '../panel/features/DailyBrief';
import { Playground } from '../panel/features/Playground';
import { HighVote } from '../panel/features/HighVote';
import { Memory } from '../panel/features/Memory';
import { Settings } from '../panel/features/Settings';
import { Favorites } from '../panel/features/Favorites';
import { Onboarding } from '../panel/features/Onboarding';

export const PAGES: Record<PanelRoute, (p: PageProps) => ReactElement | null> = {
  'quick-ask': QuickAsk,
  decision: Decision,
  'daily-brief': DailyBrief,
  playground: Playground,
  'high-vote': HighVote,
  memory: Memory,
  settings: Settings,
  favorites: Favorites,
  onboarding: Onboarding,
};

export interface LiveTab {
  route: PanelRoute;
  label: string;
}

interface Layer {
  id: number;
  route: PanelRoute;
  intent: PageIntent;
  enter: PageEnter;
}

let seq = 0;
const layer = (route: PanelRoute, enter: PageEnter, intent: Omit<PageIntent, 'nonce'> = {}): Layer => ({ id: ++seq, route, intent: { ...intent, nonce: Date.now() }, enter });

/**
 * route：打开时的页面；tabs：剧场里并排的几个入口（同路人小屋：说说心事 / 看山记得）；
 * onClose：页面点了关闭、或在第一页按返回 → 交给小岛收起。
 */
export function LiveHost({ route, tabs, onClose }: { route: PanelRoute; tabs?: LiveTab[]; onClose: () => void }) {
  const [stack, setStack] = useState<Layer[]>(() => [layer(route, 'forward')]);
  const [toastMsg, toast] = useToast();
  const apiMode = usePanel((s) => s.info?.apiMode);
  const current = stack[stack.length - 1];

  const navigate = useCallback<PageProps['navigate']>((r, i) => {
    setStack((s) => {
      const top = s[s.length - 1];
      if (top.route === r) return [...s.slice(0, -1), { ...top, intent: { ...(i ?? {}), nonce: Date.now() } }];
      // 回到上一页算返回
      if (s.length >= 2 && s[s.length - 2].route === r) return [...s.slice(0, -2), { ...s[s.length - 2], intent: { ...(i ?? {}), nonce: Date.now() }, enter: 'back' }];
      return [...s, layer(r, 'forward', i)].slice(-12);
    });
  }, []);
  const back = useCallback(() => setStack((s) => (s.length > 1 ? [...s.slice(0, -2), { ...s[s.length - 2], enter: 'back' }] : s)), []);
  const switchTab = (r: PanelRoute) => setStack((s) => (s[s.length - 1].route === r && s.length === 1 ? s : [layer(r, 'forward')]));

  const Page = PAGES[current.route];
  const rootRoutes = new Set([route, ...(tabs ?? []).map((t) => t.route)]);
  return (
    <div className="xy-live__inner">
      {tabs && (
        <div className="xy-tabs" role="tablist" aria-label="剧场入口">
          {tabs.map((t) => (
            <button key={t.route} type="button" role="tab" className="xy-tab" aria-selected={current.route === t.route || (stack.length > 1 && stack[0].route === t.route)} onClick={() => switchTab(t.route)}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      {apiMode === 'mock' && current.route !== 'onboarding' && (
        <button type="button" className="xy-demo" onClick={() => navigate('onboarding')}>
          演示数据 · 未连接真实服务<span>去连接</span>
        </button>
      )}
      {/* 第一页没有"返回"（关闭在标题栏右侧）；页面内跳转后返回上一页 */}
      <PanelMenuBack.Provider value={stack.length > 1 ? back : rootRoutes.has(current.route) ? undefined : onClose}>
        <PageDirection.Provider value={current.enter}>
          <div className="xy-live__page" key={current.id}>
            <Page intent={current.intent} navigate={navigate} close={onClose} toast={toast} />
          </div>
        </PageDirection.Provider>
      </PanelMenuBack.Provider>
      <Toast msg={toastMsg} />
    </div>
  );
}
