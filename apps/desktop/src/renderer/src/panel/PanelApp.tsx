import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { PanelRoute } from '../../../shared/pet/animation';
import { bridge } from '../lib/bridge';
import { PageDirection, PanelMenuBack, Toast, useToast, type PageEnter } from '../design-system';
import { applyAppearance, decorativeMotion } from '../lib/appearance';
import { usePanel } from './store';
import type { PageIntent, PageProps } from './types';
import { QuickAsk } from './features/QuickAsk';
import { Decision } from './features/Decision';
import { DailyBrief } from './features/DailyBrief';
import { Playground } from './features/Playground';
import { HighVote } from './features/HighVote';
import { Memory } from './features/Memory';
import { Settings } from './features/Settings';
import { Favorites } from './features/Favorites';
import { Onboarding } from './features/Onboarding';

const PAGES: Record<PanelRoute, (p: PageProps) => ReactElement | null> = {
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

/** 一个页面实例。id 只在路由变化（或面板重新出现）时递增，同一路由带新意图时不重建页面。 */
interface Layer {
  id: number;
  route: PanelRoute;
  intent: PageIntent;
  enter: PageEnter;
}

/** 旧页面淡出的时长（与 theme.css 的 page-exit 一致）。新页面立即可操作，不等它结束。 */
const EXIT_MS = 140;

export function PanelApp() {
  const init = usePanel((s) => s.init);
  const motion = usePanel((s) => s.prefs.animation);
  const theme = usePanel((s) => s.prefs.theme);
  const apiMode = usePanel((s) => s.info?.apiMode);
  const [current, setCurrent] = useState<Layer | null>(null);
  const [exiting, setExiting] = useState<{ layer: Layer; dir: 'forward' | 'back' } | null>(null);
  const seq = useRef(0);
  const exitTimer = useRef<number | null>(null);
  const history = useRef<PanelRoute[]>([]);
  const [toastMsg, toast] = useToast();

  useEffect(() => init(), [init]);
  useEffect(() => applyAppearance({ theme, animation: motion }), [theme, motion]);

  /**
   * 切换页面：同一路由只更新意图；不同路由新建页面实例，旧页面放到淡出层（不可交互、对读屏隐藏），
   * EXIT_MS 后移除。动画关闭 / 少一点 / 系统减少动态时不保留淡出层，直接切换。
   */
  const go = useCallback((route: PanelRoute, intent: PageIntent, enter: PageEnter, fresh: boolean) => {
    setCurrent((cur) => {
      if (cur && cur.route === route && !fresh) return { ...cur, intent };
      if (cur && !fresh && decorativeMotion(usePanel.getState().prefs)) {
        if (exitTimer.current) window.clearTimeout(exitTimer.current);
        setExiting({ layer: cur, dir: enter === 'back' ? 'back' : 'forward' });
        exitTimer.current = window.setTimeout(() => {
          exitTimer.current = null;
          setExiting(null);
        }, EXIT_MS);
      } else setExiting(null);
      seq.current += 1;
      return { id: seq.current, route, intent, enter };
    });
  }, []);

  useEffect(() => {
    const off = bridge.panel.onOpen((req) => {
      const { route: r, enterFrom, ...rest } = req;
      history.current = [r];
      // 面板刚出现：从桌宠那一侧长出来；面板已可见时外部打开按前进处理。
      go(r, { ...rest, nonce: Date.now() }, enterFrom ? `from-${enterFrom}` : 'forward', !!enterFrom);
    });
    bridge.panel.ready();
    return () => {
      off();
      if (exitTimer.current) window.clearTimeout(exitTimer.current);
    };
  }, [go]);

  const close = useCallback(() => bridge.panel.close(), []);
  const returnToMenu = useCallback(() => bridge.panel.returnToMenu(), []);
  const navigate = useCallback<PageProps['navigate']>(
    (r, i) => {
      // 回到上一个页面算“返回”（从左滑入），其余算“前进”。
      const h = history.current;
      let enter: PageEnter = 'forward';
      if (h.length >= 2 && h[h.length - 2] === r) {
        h.pop();
        enter = 'back';
      } else {
        h.push(r);
        if (h.length > 20) h.shift();
      }
      go(r, { ...(i ?? {}), nonce: Date.now() }, enter, false);
    },
    [go],
  );

  // Esc：确认框 / 抽屉在捕获阶段自行处理；冒泡到这里时关闭面板（INTERACTION_MAP 7）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  if (!current) return null;
  const layers = exiting && exiting.layer.id !== current.id ? [exiting.layer, current] : [current];
  // 未连接真实服务时所有页面顶部保持一条不刺眼的演示提示（P0）；引导页本身不重复显示。
  const showDemoStrip = apiMode === 'mock' && current.route !== 'onboarding';
  return (
    <>
      <PanelMenuBack.Provider value={returnToMenu}>
        <div className="panel-stack">
          {showDemoStrip && (
            <button type="button" className="demo-strip" data-testid="demo-strip" onClick={() => navigate('onboarding')}>
              <span>演示数据 · 未连接真实服务</span>
              <span className="demo-strip__action">去连接</span>
            </button>
          )}
          <div className="routes">
            {layers.map((l) => {
              const Page = PAGES[l.route];
              const leaving = l !== current;
              return (
                <div key={l.id} className={leaving ? `route route--exit-${exiting!.dir}` : 'route'} inert={leaving} aria-hidden={leaving || undefined}>
                  <PageDirection.Provider value={l.enter}>
                    <Page intent={l.intent} navigate={navigate} close={close} toast={toast} />
                  </PageDirection.Provider>
                </div>
              );
            })}
          </div>
        </div>
      </PanelMenuBack.Provider>
      <Toast msg={toastMsg} />
    </>
  );
}
