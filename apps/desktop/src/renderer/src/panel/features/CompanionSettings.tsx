/**
 * 设置 › 主动陪伴与收藏提醒：看山在你空闲时结合收藏主动搭话的节奏，全部可调；改动即时生效。
 * 「现在让看山主动来找我聊一次」跳过时间窗与空闲门控，走一遍真实链路（自测 / 演示用）。
 */
import { useState } from 'react';
import { FOCUS_KEYWORDS_MAX, IDLE_CHOICES, type CompanionPrefs } from '../../../../shared/companion/types';
import { bridge } from '../../lib/bridge';
import { Banner, Button, PanelPage, Segmented, Switch } from '../../design-system';
import { usePanel } from '../store';
import type { PageProps } from '../types';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row__text">
        <p className="set-row__title">{title}</p>
        {hint && <p className="set-row__hint">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

export function CompanionSettings({ onBack, close, toast, navigate }: { onBack: () => void; close: () => void; toast: PageProps['toast']; navigate: PageProps['navigate'] }) {
  const prefs = usePanel((s) => s.prefs);
  const setPrefs = usePanel((s) => s.setPrefs);
  const c = prefs.companion;
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [trying, setTrying] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const apply = async (patch: Partial<CompanionPrefs>) => {
    const msg = await setPrefs({ companion: { ...usePanel.getState().prefs.companion, ...patch } });
    setError(msg);
  };

  const addKeyword = () => {
    const k = keyword.replace(/\s+/g, ' ').trim();
    setKeyword('');
    if (!k) return;
    if (Array.from(k).length > 12) return setError('兴趣词最多 12 个字');
    if (c.focusKeywords.includes(k)) return;
    if (c.focusKeywords.length >= FOCUS_KEYWORDS_MAX) return setError(`最多 ${FOCUS_KEYWORDS_MAX} 个兴趣词`);
    void apply({ focusKeywords: [...c.focusKeywords, k] });
  };

  const tryNow = async () => {
    setTrying(true);
    setResult(null);
    const r = await bridge.companion.triggerNow().catch(() => ({ status: 'busy' as const, message: '这次没发出去，稍后再试' }));
    setTrying(false);
    setResult(r.message);
    if (r.status === 'sent') toast(r.message);
  };

  return (
    <PanelPage title="主动陪伴与收藏提醒" onBack={onBack} onClose={close}>
      {error && <Banner tone="err">{error}</Banner>}
      {!prefs.reminderBubbles && <Banner tone="warn">「看山的提醒气泡」已关闭：看山不会主动搭话。可以在设置首页打开。</Banner>}
      <Row title="闲时主动找我聊" hint="开启后，看山会在你空闲时结合收藏偶尔搭一句话；点气泡接着聊，点「先不用」就安静退下">
        <Switch label="闲时主动找我聊" checked={c.enabled} onChange={(v) => void apply({ enabled: v })} />
      </Row>
      <div style={{ opacity: c.enabled ? 1 : 0.55 }}>
        <Row title="每天最多主动找我几次" hint="连续两次「先不用」当天就不再打扰">
          <Segmented<string>
            label="每天最多主动找我几次"
            value={String(c.dailyLimit)}
            options={['0', '1', '2', '3'].map((v) => ({ value: v, label: `${v} 次` }))}
            onChange={(v) => void apply({ dailyLimit: Number(v) as CompanionPrefs['dailyLimit'] })}
          />
        </Row>
        <Row title="勿扰时段" hint={c.quietStartHour === c.quietEndHour ? '开始和结束相同 = 不设勿扰' : `${hh(c.quietStartHour)} – ${hh(c.quietEndHour)} 之间不主动搭话`}>
          <div className="row" style={{ gap: 6 }}>
            <select className="select" aria-label="勿扰开始" value={c.quietStartHour} onChange={(e) => void apply({ quietStartHour: Number(e.target.value) })}>
              {HOURS.map((h) => (
                <option key={h} value={h}>{hh(h)}</option>
              ))}
            </select>
            <span className="t-meta">到</span>
            <select className="select" aria-label="勿扰结束" value={c.quietEndHour} onChange={(e) => void apply({ quietEndHour: Number(e.target.value) })}>
              {HOURS.map((h) => (
                <option key={h} value={h}>{hh(h)}</option>
              ))}
            </select>
          </div>
        </Row>
        <Row title="空闲多久才轻声搭话" hint="既不在你打字时打断，也不在你离开电脑很久时白推（超过 45 分钟不推）">
          <Segmented<string>
            label="空闲多久才轻声搭话"
            value={String(c.idleMinutes)}
            options={IDLE_CHOICES.map((m) => ({ value: String(m), label: `${m} 分钟` }))}
            onChange={(v) => void apply({ idleMinutes: Number(v) as CompanionPrefs['idleMinutes'] })}
          />
        </Row>
        <Row title="收藏有新动态时提醒" hint="对比看山上次记下的评论 / 赞同数，真实涨了才说（评论 +3 或赞同 +20）；知乎不提供新评论正文，看山不会编">
          <Switch label="收藏有新动态时提醒" checked={c.monitorUpdates} onChange={(v) => void apply({ monitorUpdates: v })} />
        </Row>
        <Row title="基于收藏推荐相似知乎回答" hint="按收藏主题在知乎搜 2–3 篇互补的回答；关闭后只做老收藏回顾">
          <Switch label="基于收藏推荐相似知乎回答" checked={c.recommendSimilar} onChange={(v) => void apply({ recommendSimilar: v })} />
        </Row>
        <div className="set-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 8 }}>
          <div className="set-row__text">
            <p className="set-row__title">特别想跟进的主题</p>
            <p className="set-row__hint">看山挑收藏时会优先这些词（最多 {FOCUS_KEYWORDS_MAX} 个）</p>
          </div>
          <div className="chips" role="list" aria-label="关注的主题词">
            {c.focusKeywords.map((k) => (
              <span key={k} className="chip-pair" role="listitem">
                <span className="chip" aria-pressed="true">{k}</span>
                <button type="button" className="chip-x" aria-label={`删除主题词“${k}”`} onClick={() => void apply({ focusKeywords: c.focusKeywords.filter((x) => x !== k) })}>
                  ✕
                </button>
              </span>
            ))}
            {c.focusKeywords.length < FOCUS_KEYWORDS_MAX && (
              <input
                className="input input--chip"
                aria-label="添加主题词"
                placeholder="如：南京、AI 编程"
                value={keyword}
                maxLength={12}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && addKeyword()}
                onBlur={addKeyword}
              />
            )}
          </div>
        </div>
      </div>
      <div className="set-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 8 }}>
        <div className="set-row__text">
          <p className="set-row__title">现在让看山主动来找我聊一次</p>
          <p className="set-row__hint">跳过时间窗和空闲门槛，立刻走一遍「翻收藏 → 找延伸 / 看新动态 → 桌宠冒泡」。不占每天的次数。</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" variant="primary" disabled={trying} onClick={() => void tryNow()} data-testid="companion-try">
            {trying ? '看山正在翻收藏…' : '现在让看山来找我'}
          </Button>
          <Button size="sm" variant="text" onClick={() => navigate('favorites')}>
            管理我的收藏
          </Button>
        </div>
        {result && <p className="t-meta" data-testid="companion-try-result">{result}</p>}
      </div>
      <p className="t-meta" style={{ lineHeight: '20px', padding: '8px 0' }}>
        轻量运行：本机不跑模型、不开额外进程；后台每分钟只看一眼时间，到点且你空闲时才读一次收藏（最多 3 次请求）。相似回答来自知乎搜索，开场白在服务端生成或用模板。
      </p>
    </PanelPage>
  );
}
