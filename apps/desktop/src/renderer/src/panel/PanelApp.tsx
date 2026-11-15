import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { PanelRoute } from '../../../shared/pet/animation';
import { bridge } from '../lib/bridge';
import { PageDirection, Toast, useToast } from '../design-system';
import { applyAppearance } from '../lib/appearance';
import { usePanel } from './store';
import type { PageIntent, PageProps } from './types';
import { QuickAsk } from './features/QuickAsk';
import { Decision } from './features/Decision';
import { DailyBrief } from './features/DailyBrief';
import { Playground } from './features/Playground';
import { HighVote } from './features/HighVote';
import { Memory } from './features/Memory';
import { Settings } from './features/Settings';

const PAGES: Record<PanelRoute, (p: PageProps) => ReactElement | null> = {
  'quick-ask': QuickAsk,
  decision: Decision,
  'daily-brief': DailyBrief,
  playground: Playground,
  'high-vote': HighVote,
  memory: Memory,
  settings: Settings,
};

export function PanelApp() {
  const init = usePanel((s) => s.init);
  const motion = usePanel((s) => s.prefs.animation);
  const theme = usePanel((s) => s.prefs.theme);
  const [route, setRoute] = useState<PanelRoute | null>(null);
  const [dir, setDir] = useState<'forward' | 'back'>('forward');
  const history = useRef<PanelRoute[]>([]);
  const [intent, setIntent] = useState<PageIntent>({ nonce: 0 });
  const [toastMsg, toast] = useToast();

  useEffect(() => init(), [init]);
  useEffect(() => applyAppearance({ theme, animation: motion }), [theme, motion]);

  useEffect(() => {
    const off = bridge.panel.onOpen((req) => {
      const { route: r, ...rest } = req;
      history.current = [r];
      setDir('forward');
      setRoute(r);
      setIntent({ ...rest, nonce: Date.now() });
    });
    bridge.panel.ready();
    return off;
  }, []);

  const close = useCallback(() => bridge.panel.close(), []);
  const navigate = useCallback<PageProps['navigate']>((r, i) => {
    // 回到上一个页面算“返回”（从左滑入），其余算“前进”。
    const h = history.current;
    if (h.length >= 2 && h[h.length - 2] === r) {
      h.pop();
      setDir('back');
    } else {
      h.push(r);
      if (h.length > 20) h.shift();
      setDir('forward');
    }
    setRoute(r);
    setIntent({ ...(i ?? {}), nonce: Date.now() });
  }, []);

  // Esc：确认框 / 抽屉在捕获阶段自行处理；冒泡到这里时关闭面板（INTERACTION_MAP 7）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  if (!route) return null;
  const Page = PAGES[route];
  return (
    <>
      <PageDirection.Provider value={dir}>
        <Page key={route} intent={intent} navigate={navigate} close={close} toast={toast} />
      </PageDirection.Provider>
      <Toast msg={toastMsg} />
    </>
  );
}
