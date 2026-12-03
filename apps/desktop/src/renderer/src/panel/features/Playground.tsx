/** 游乐场（画板 11 J1）：只列已实现的游戏。 */
import { useEffect, useState, type CSSProperties } from 'react';
import type { GamePack } from '../../../../shared/api/types';
import { bridge } from '../../lib/bridge';
import { hhmm } from '../../lib/format';
import { Button, PanelPage, Tag } from '../../design-system';
import { PetStill } from '../../design-system/PetStill';
import { openUrl, usePanel } from '../store';
import type { PageProps } from '../types';
import { readCachedPack } from '../../lib/highvote-progress';

export function Playground({ navigate, close, toast }: PageProps) {
  const prefs = usePanel((s) => s.prefs);
  const [pack, setPack] = useState<GamePack | null>(null);
  useEffect(() => setPack(readCachedPack()), []);
  const remaining = pack ? pack.questions.filter((q) => !prefs.playedQuestionIds.includes(q.id)).length : null;

  return (
    <PanelPage title="游乐场" onClose={close}>
      <div className="game-card stagger-in" style={{ borderColor: 'var(--play)', background: '#fff9f4', '--i': 0 } as CSSProperties}>
        <PetStill action="celebrate" size={80} />
        <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <p className="t-heading">看山颠球</p>
          <p className="t-meta">点球把它踢回给看山。断网也能玩。</p>
          {prefs.juggleBest > 0 && <p className="t-meta num" style={{ color: 'var(--play-text)', fontWeight: 500 }}>最佳 {prefs.juggleBest} 连击</p>}
        </div>
        <Button variant="play" onClick={() => void bridge.panel.startJuggle().catch(() => toast('没能开始游戏'))}>开始</Button>
      </div>
      <div className="game-card stagger-in" style={{ '--i': 1 } as CSSProperties}>
        <div style={{ width: 80, height: 80, borderRadius: 14, background: 'var(--accent-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26, fontWeight: 700, color: 'var(--accent)' }} aria-hidden="true">A/B</div>
        <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <p className="t-heading">高赞猜猜猜</p>
          <p className="t-meta">同一个问题的两条回答，哪条赞同更多？</p>
          {pack?.packId && <span><Tag tone="cache">题包 · {hhmm(pack.capturedAt)}{remaining !== null ? ` · 剩 ${remaining} 题` : ''}</Tag></span>}
        </div>
        <Button onClick={() => navigate('high-vote')}>开始</Button>
      </div>
      <p className="t-meta">游戏记录只保存在这台电脑上，没有全站排行榜。</p>
      {prefs.laterCards.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <p className="section-title">稍后看 · {prefs.laterCards.length}</p>
          {prefs.laterCards.slice(0, 10).map((c) => (
            <button key={c.url + c.savedAt} type="button" className="list-item" onClick={() => openUrl(c.url)}>
              <span className="grow clamp-2" style={{ fontSize: 13 }}>{c.title}</span>
            </button>
          ))}
        </div>
      )}
    </PanelPage>
  );
}
