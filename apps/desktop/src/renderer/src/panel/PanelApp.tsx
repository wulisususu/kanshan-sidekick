import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { PanelRoute } from '../../../shared/pet/animation';
import { bridge } from '../lib/bridge';
import { Toast, useToast } from '../design-system';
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
  const [route, setRoute] = useState<PanelRoute | null>(null);
  const [intent, setIntent] = useState<PageIntent>({ nonce: 0 });
  const [toastMsg, toast] = useToast();

  useEffect(() => init(), [init]);
  useEffect(() => {
    document.documentElement.dataset.motion = motion === 'off' ? 'off' : 'on';
  }, [motion]);

  useEffect(() => {
    const off = bridge.panel.onOpen((req) => {
      const { route: r, ...rest } = req;
      setRoute(r);
      setIntent({ ...rest, nonce: Date.now() });
    });
    bridge.panel.ready();
    return off;
  }, []);

  const close = useCallback(() => bridge.panel.close(), []);
  const navigate = useCallback<PageProps['navigate']>((r, i) => {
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
      <Page key={route} intent={intent} navigate={navigate} close={close} toast={toast} />
      <Toast msg={toastMsg} />
    </>
  );
}
