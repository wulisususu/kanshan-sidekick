/**
 * 设置与隐私（画板 14）。改动即时生效；系统级设置失败时开关回到原位并说明原因。
 * 知乎账号：服务端未配置授权时显示“暂未开放”；配置齐全后可绑定（见 ZhihuAccount.tsx）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Prefs, SessionProbe, ThemeMode } from '../../../../shared/ipc';
import type { AnimationMode } from '../../../../shared/pet/animation';
import type { Outfit } from '../../../../shared/pet/outfit';
import { bridge } from '../../lib/bridge';
import { SESSION_FAIL_TEXT } from './Onboarding';
import { clearHighVoteProgress } from '../../lib/highvote-progress';
import { clearQaMarker } from '../../lib/qa-marker';
import { Banner, Button, ConfirmDialog, PanelPage, Segmented, Switch, Tag } from '../../design-system';
import { IconChevron } from '../../design-system/icons';
import { usePanel } from '../store';
import type { PageProps } from '../types';
import { ZhihuAccountPage } from './ZhihuAccount';
import type { ZhihuAccountStatus } from '../../../../shared/api/types';

type Sub = 'home' | 'shortcuts' | 'privacy' | 'account' | 'about';

const ZHIHU_TAG: Record<ZhihuAccountStatus | 'disabled', string> = {
  disabled: '暂未开放',
  unbound: '未绑定',
  pending: '等待授权',
  awaiting_confirm: '待确认',
  bound: '已绑定',
  expired: '授权已过期',
};

function useSystemReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const on = () => setReduced(mq.matches);
      mq.addEventListener('change', on);
      return () => mq.removeEventListener('change', on);
    } catch {
      return undefined;
    }
  }, []);
  return reduced;
}

const isMac = navigator.userAgent.includes('Mac');
const pretty = (accel: string | null) =>
  (accel ?? '未设置')
    .replace('CommandOrControl', isMac ? '⌘' : 'Ctrl')
    .replace('Shift', isMac ? '⇧' : 'Shift')
    .replace('Alt', isMac ? '⌥' : 'Alt')
    .split('+');

function toAccelerator(e: KeyboardEvent): string | null {
  const mods: string[] = [];
  if (e.metaKey || e.ctrlKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  const k = e.key;
  if (['Control', 'Meta', 'Shift', 'Alt'].includes(k)) return null;
  if (mods.length === 0) return null;
  const key = k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k;
  return [...mods, key].join('+');
}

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

const ACCESS_LABEL: Record<'env' | 'saved' | 'session' | 'none', string> = {
  env: '已由环境变量提供',
  saved: '已填写（本机加密保存）',
  session: '已填写（只在本次运行有效）',
  none: '未填写',
};

/** 体验码：连接公网后端时由维护者发放；只交给主进程保存，渲染进程读不回原文。 */
function AccessCodeRow({ source, toast }: { source: 'env' | 'saved' | 'session' | 'none'; toast: PageProps['toast'] }) {
  const refreshInfo = usePanel((s) => s.refreshInfo);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const save = async (code: string | null) => {
    const r = await bridge.app.setAccessCode(code);
    if (!r.ok) {
      setMsg(r.message ?? '没有保存');
      return;
    }
    setMsg(null);
    setValue('');
    setEditing(false);
    await refreshInfo();
    toast(r.message ?? (code ? '体验码已保存' : '体验码已清除'));
  };
  return (
    <Row title="体验码" hint={msg ?? `连接看山服务需要维护者发放的体验码。${ACCESS_LABEL[source]}`}>
      {source === 'env' ? null : editing ? (
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="input"
            type="password"
            autoComplete="off"
            aria-label="体验码"
            style={{ height: 30, width: 150, padding: '0 8px', fontSize: 12 }}
            value={value}
            maxLength={128}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && value.trim()) void save(value.trim());
              if (e.key === 'Escape') setEditing(false);
            }}
            autoFocus
          />
          <Button size="sm" variant="primary" disabled={!value.trim()} onClick={() => void save(value.trim())}>保存</Button>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6 }}>
          <Button size="sm" onClick={() => setEditing(true)}>{source === 'none' ? '填写' : '更换'}</Button>
          {source !== 'none' && <Button size="sm" variant="text" onClick={() => void save(null)}>清除</Button>}
        </div>
      )}
    </Row>
  );
}

export function Settings({ close, toast, navigate, intent }: PageProps) {
  const prefs = usePanel((s) => s.prefs);
  const info = usePanel((s) => s.info);
  const service = usePanel((s) => s.service);
  const setPrefs = usePanel((s) => s.setPrefs);
  const [sub, setSub] = useState<Sub>(intent.section === 'account' ? 'account' : 'home');
  const [error, setError] = useState<string | null>(null);
  const [zhihu, setZhihu] = useState<ZhihuAccountStatus | 'disabled' | null>(null);
  // 服务连接行（P0）：开关切换必须先真实领取一次会话验证通过，成功才提交真实模式。
  const [session, setSession] = useState<SessionProbe | null>(null);
  const [verifying, setVerifying] = useState(false);
  const verifySeq = useRef(0);

  useEffect(() => {
    if (intent.section === 'account') setSub('account');
  }, [intent.nonce, intent.section]);

  /** 用当前体验码领取会话做真实验证（与首次向导同一条链路，一次性客户端，不影响当前会话）。 */
  const verifyService = useCallback(async (): Promise<SessionProbe> => {
    const seq = ++verifySeq.current;
    setVerifying(true);
    let r: SessionProbe;
    try {
      r = await bridge.app.probeSession();
    } catch {
      r = { ok: false, latencyMs: null, reason: 'network' };
    }
    if (verifySeq.current !== seq) return r;
    setSession(r);
    setVerifying(false);
    return r;
  }, []);

  // 打开设置首页且已处于真实模式时自动验证一次，状态如实显示（不凭 apiMode 宣称“已连接”）。
  useEffect(() => {
    if (sub !== 'home' || info?.apiMode !== 'http' || session !== null) return;
    void verifyService();
  }, [sub, info?.apiMode, session, verifyService]);

  // 首页“知乎账号”一行的状态标签
  useEffect(() => {
    if (sub !== 'home') return;
    let alive = true;
    void bridge.api.zhihuAccount().then((r) => {
      if (alive) setZhihu(r.ok ? r.data.status : r.error.code === 'FEATURE_DISABLED' ? 'disabled' : null);
    });
    return () => {
      alive = false;
    };
  }, [sub]);

  // 只读取系统“减少动态效果”用于提示，不覆盖它（DESIGN_SPEC 2.4 reduced）。
  const systemReduced = useSystemReducedMotion();
  const apply = async (patch: Parameters<typeof setPrefs>[0]) => {
    const msg = await setPrefs(patch);
    setError(msg);
    return msg === null;
  };

  const back = () => {
    setSub('home');
    setError(null);
  };

  if (sub === 'shortcuts') return <Shortcuts prefs={prefs} apply={apply} error={error} onBack={back} close={close} selectionSupported={!!info?.selectionCopySupported} />;
  if (sub === 'privacy') return <Privacy prefs={prefs} apply={apply} onBack={back} close={close} toast={toast} />;
  if (sub === 'account') return <ZhihuAccountPage onBack={back} close={close} navigate={navigate} toast={toast} />;
  if (sub === 'about') {
    const mockOnly = info?.apiMode === 'mock' && !info.serviceForced;
    return (
      <PanelPage title="关于看山" onBack={back} onClose={close}>
        <Row title="版本"><span className="t-meta">{info?.version ?? '—'}（参赛预览）</span></Row>
        <Row title="服务状态">
          <Tag tone={service === 'available' ? 'live' : service === 'degraded' ? 'cache' : 'err'}>
            {service === 'available' ? '已连接' : service === 'degraded' ? '已降级' : service === 'quota_exhausted' ? '额度用完' : service === 'offline' ? '离线' : '暂不可用'}
          </Tag>
        </Row>
        <Row title="演示模式" hint={mockOnly ? '还没有连接后端，所有内容都是演示数据，每个面板都会显示“演示数据”标签。' : '使用预置数据，每个面板会显示“演示数据”标签。网络或额度出问题时用于演示。'}>
          <Switch label="演示模式" checked={mockOnly || prefs.demoMode} disabled={mockOnly} onChange={(v) => void apply({ demoMode: v })} />
        </Row>
        {info && info.mockScenarios.length > 0 && info.apiMode === 'mock' && (
          <Row title="Mock 场景（开发）" hint="切换后对新的请求生效">
            <select className="input" style={{ width: 190, height: 32, padding: '0 8px', fontSize: 12 }} value={info.mockScenario ?? 'default'} onChange={(e) => void bridge.app.setMockScenario(e.target.value).then(() => usePanel.getState().refreshInfo())} aria-label="Mock 场景">
              {info.mockScenarios.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </Row>
        )}
        {info && !info.assetsAvailable && <Banner tone="warn">没有找到刘看山动作素材，桌宠正在使用占位图。开发时把官方素材放在仓库根目录的“刘看山素材/刘看山动态”，或设置 KANSHAN_ASSETS_DIR。</Banner>}
        {info && info.assetsAvailable && !info.outfits.includes('classic') && <Banner tone="warn">没有找到官方刘看山动作素材，桌宠正在使用极光套装。</Banner>}
        <p className="t-meta" style={{ lineHeight: '20px' }}>内容来自知乎开放平台的公开数据，版权归原作者。刘看山形象版权归知乎所有，仅在知乎黑客松参赛期间使用。</p>
      </PanelPage>
    );
  }

  return (
    <PanelPage title="设置" onClose={close}>
      {error && <Banner tone="err">{error}</Banner>}
      <Row title="开机时启动看山">
        <Switch label="开机时启动看山" checked={prefs.launchAtLogin} onChange={(v) => void apply({ launchAtLogin: v })} />
      </Row>
      <Row title="总在最前面" hint="关闭后看山会被其他窗口挡住">
        <Switch label="总在最前面" checked={prefs.alwaysOnTop} onChange={(v) => void apply({ alwaysOnTop: v })} />
      </Row>
      <Row
        title="动画"
        hint={
          systemReduced
            ? '系统关闭了动画效果：雪景、页面切换和游戏特效都不显示。可在 Windows 设置 › 辅助功能 › 视觉效果 › 动画效果 中打开。'
            : '“少一点”= 不闲逛、不放雪景和特效；“关闭”= 只显示静帧'
        }
      >
        <Segmented<AnimationMode>
          label="动画"
          value={prefs.animation}
          options={[
            { value: 'normal', label: '正常' },
            { value: 'reduced', label: '少一点' },
            { value: 'off', label: '关闭' },
          ]}
          onChange={(v) => void apply({ animation: v, wander: v === 'normal' })}
        />
      </Row>
      <Row title="主题" hint="“初雪”是冬季皮肤：深夜蓝顶栏、霜白底色、游戏里飘雪">
        <Segmented<ThemeMode>
          label="主题"
          value={prefs.theme}
          options={[
            { value: 'default', label: '默认' },
            { value: 'winter', label: '初雪' },
          ]}
          onChange={(v) => void apply({ theme: v })}
        />
      </Row>
      <Row
        title="看山的套装"
        hint={
          !info
            ? undefined
            : !info.outfits.includes('aurora')
              ? '没有找到极光套装素材（仓库 assets/aurora，或设置 KANSHAN_AURORA_DIR）'
              : prefs.outfit === 'aurora'
                  ? '极光套装验收中：动作由关键帧补间生成，看到跳动、闪烁或边缘问题请记下动作名'
                  : '“极光”是冬季套装（验收中），切换后立即生效'
        }
      >
        <Segmented<Outfit>
          label="看山的套装"
          value={info && !info.outfits.includes(prefs.outfit) ? 'classic' : prefs.outfit}
          options={[
            { value: 'classic', label: '经典' },
            { value: 'aurora', label: '极光', disabled: !info?.outfits.includes('aurora') },
          ]}
          onChange={(v) => void apply({ outfit: v })}
        />
      </Row>
      <Row title="看山的提醒气泡" hint="看山报、记忆到期、任务完成；晚上 7 点后每天最多一张「谢邀·入戏」请帖">
        <Switch label="看山的提醒气泡" checked={prefs.reminderBubbles} onChange={(v) => void apply({ reminderBubbles: v })} />
      </Row>
      <Row title="今晚的请帖" hint="让看山现在就递一张「谢邀，今晚岛上有戏」（演示用，不占每天一次）">
        <Button size="sm" onClick={() => void bridge.stage.invite().then(() => toast('看山去递请帖了'))}>递一张今晚的请帖</Button>
      </Row>
      {info && (() => {
        // 五态：演示模式 / 正在验证 / 已连接且认证成功 / 连接失败 / 授权失效（体验码被拒）。
        // apiMode 只是“使用模式”，是否真的连上以会话验证结果为准；最近一次验证失败优先于模式文案展示。
        const http = info.apiMode === 'http';
        const failed = session !== null && !session.ok;
        const failText = failed
          ? `${session!.reason === 'access-code' ? '体验码未通过服务校验，更换后重试' : SESSION_FAIL_TEXT[session!.reason ?? 'network']}${session!.message ? `（${session!.message}）` : ''}`
          : null;
        const tag = verifying ? (
          <Tag>正在验证…</Tag>
        ) : failed ? (
          session!.reason === 'access-code' ? <Tag tone="err">授权失效</Tag> : <Tag tone="err">连接失败</Tag>
        ) : !http ? (
          <Tag tone="mock">演示模式</Tag>
        ) : session?.ok ? (
          <Tag tone="live">已连接</Tag>
        ) : (
          <Tag>未验证</Tag>
        );
        const hint = verifying
          ? '正在用当前体验码领取会话验证连接…'
          : failText
            ? `${failText}${http ? '，回答可能失败，重试或更换体验码' : '，仍使用演示数据'}`
            : info.serviceForced
              ? '由启动器指定连接真实服务，不能在这里切换。'
              : !http
                ? session?.ok
                  ? '验证通过，打开「连接真实服务」即可使用真实回答。'
                  : '尚未连接真实服务：当前所有内容都是演示数据。'
                : session?.ok
                  ? '已连接且认证成功：回答与数据都是实时的。'
                  : '真实模式还没做过连接验证。';
        const retryable = failed && !verifying;
        return (
          <Row title="服务连接" hint={hint}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {tag}
              {retryable && <Button size="sm" onClick={() => void verifyService()}>重试</Button>}
              {http && !retryable && !verifying && !session?.ok && (
                <Button size="sm" disabled={info.accessCode === 'none'} onClick={() => void verifyService()}>验证</Button>
              )}
              {!info.serviceForced && (
                <Switch
                  label="连接真实服务"
                  disabled={verifying}
                  checked={prefs.useRealService}
                  onChange={(v) => {
                    if (!v) {
                      void apply({ useRealService: false });
                      return;
                    }
                    if (info.accessCode === 'none') {
                      setError('先填好体验码，再连接真实服务');
                      return;
                    }
                    // 打开开关 ≠ 连接成功：先真实领取会话，通过才提交真实模式；失败保持演示并可重试。
                    void (async () => {
                      const r = await verifyService();
                      if (!r.ok) {
                        toast(r.reason === 'access-code' ? '体验码未通过校验，仍使用演示数据' : '没能连上服务，仍使用演示数据');
                        return;
                      }
                      if (await apply({ useRealService: true, demoMode: false })) toast('已连接真实服务');
                    })();
                  }}
                />
              )}
            </div>
          </Row>
        );
      })()}
      {info && <AccessCodeRow source={info.accessCode} toast={toast} />}
      <Row title="把看山放回右下角">
        <Button size="sm" onClick={() => void bridge.prefs.resetPetPosition()}>复位</Button>
      </Row>
      <button type="button" className="nav-row" onClick={() => navigate('onboarding')}>
        <span className="grow">首次使用向导</span>
        <IconChevron width={14} height={14} />
      </button>
      {(
        [
          ['shortcuts', '快捷键'],
          ['privacy', '隐私与本地数据'],
          ['account', '知乎账号'],
          ['about', '关于看山'],
        ] as [Sub, string][]
      ).map(([key, label]) => (
        <button key={key} type="button" className="nav-row" onClick={() => setSub(key)}>
          <span className="grow">{label}</span>
          {key === 'account' && zhihu ? <Tag tone={zhihu === 'bound' ? 'live' : undefined}>{ZHIHU_TAG[zhihu]}</Tag> : null}
          <IconChevron width={14} height={14} />
        </button>
      ))}
    </PanelPage>
  );
}

function Shortcuts({ prefs, apply, error, onBack, close, selectionSupported }: { prefs: Prefs; apply: (p: Partial<Prefs>) => Promise<boolean>; error: string | null; onBack: () => void; close: () => void; selectionSupported: boolean }) {
  const [recording, setRecording] = useState(false);
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key === 'Escape') {
        e.stopPropagation();
        setRecording(false);
        return;
      }
      const accel = toAccelerator(e);
      if (accel) {
        setRecording(false);
        void apply({ quickAskShortcut: accel });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, apply]);

  return (
    <PanelPage title="快捷键" onBack={onBack} onClose={close}>
      <div className="set-row">
        <div className="set-row__text">
          <p className="set-row__title">打开随手问</p>
          <p className="set-row__hint" style={recording ? { color: 'var(--accent)' } : undefined}>{recording ? '请按下新的组合键…（Esc 取消）' : '任何时候按下都能叫出看山'}</p>
        </div>
        <button type="button" className="btn btn--text" onClick={() => setRecording(true)} aria-label="修改打开随手问的快捷键">
          {pretty(prefs.quickAskShortcut).map((k) => (
            <span key={k} className="key" style={recording ? { borderColor: 'var(--accent)' } : undefined}>{k}</span>
          ))}
        </button>
      </div>
      <div className="set-row">
        <div className="set-row__text">
          <p className="set-row__title">打开看山快捷菜单</p>
          <p className="set-row__hint">桌宠本体不抢焦点，这是键盘等价入口：打开菜单后用方向键选择、Enter 确认、Esc 关闭。快捷键固定；被其他软件占用时不生效。</p>
        </div>
        <span aria-label="打开看山快捷菜单的快捷键">
          {pretty('CommandOrControl+Shift+M').map((k) => (
            <span key={k} className="key">{k}</span>
          ))}
        </span>
      </div>
      {error && <Banner tone="err">{error}</Banner>}
      <div className="set-row" style={{ alignItems: 'flex-start' }}>
        <div className="set-row__text">
          <p className="set-row__title">用快捷键问选中的文字</p>
          <p className="set-row__hint">
            默认关闭。开启后，只有在你按下快捷键时，看山才模拟一次“复制”读取选中的文字，先给你预览，确认后才发送。读完如果剪贴板还是这次复制的内容，就恢复成原来的；已被别的程序改过就不动。看山不会在后台读取或监听剪贴板。
          </p>
          {!selectionSupported && <p className="set-row__hint" style={{ color: 'var(--warn)' }}>这个版本还不支持模拟复制，先用拖放把文字交给看山。</p>}
        </div>
        <Switch label="用快捷键问选中的文字" checked={prefs.selectionShortcutEnabled} disabled={!selectionSupported} onChange={(v) => void apply({ selectionShortcutEnabled: v })} />
      </div>
      <div className="set-row" style={{ opacity: prefs.selectionShortcutEnabled ? 1 : 0.5 }}>
        <div className="set-row__text">
          <p className="set-row__title">问选中文字的快捷键</p>
          <p className="set-row__hint">开启上面的选项后可设置</p>
        </div>
        {pretty(prefs.selectionShortcut).map((k) => (
          <span key={k} className="key">{k}</span>
        ))}
      </div>
    </PanelPage>
  );
}

type ClearKey = 'memory' | 'games' | 'topics' | 'later' | 'resume' | 'drafts' | 'history';

const CLEAR_LABELS: Record<ClearKey, string> = {
  memory: '看山记得',
  games: '游戏记录',
  topics: '关注主题和看山报偏好',
  later: '“稍后看”的问题卡',
  drafts: '未提交的草稿',
  history: '随手问历史',
  resume: '重启后恢复任务用的记录',
};

const EMPTY_CLEAR_SELECTION: Record<ClearKey, boolean> = {
  memory: false,
  games: false,
  topics: false,
  later: false,
  resume: false,
  drafts: false,
  history: false,
};

function Privacy({ prefs, apply, onBack, close, toast }: { prefs: Prefs; apply: (p: Partial<Prefs>) => Promise<boolean>; onBack: () => void; close: () => void; toast: PageProps['toast'] }) {
  const [drawer, setDrawer] = useState(false);
  const [memCount, setMemCount] = useState<number | null>(null);
  const info = usePanel((s) => s.info);
  const [sel, setSel] = useState<Record<ClearKey, boolean>>({ ...EMPTY_CLEAR_SELECTION });
  const [failed, setFailed] = useState<ClearKey[]>([]);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    void bridge.memory.list().then((r) => setMemCount(r.ok ? r.data.length : null));
  }, []);
  const n = Object.values(sel).filter(Boolean).length;

  const run = async () => {
    setConfirm(false);
    setFailed([]);
    let okCount = 0;
    const failedKeys: ClearKey[] = [];
    const finish = (key: ClearKey, ok: boolean) => {
      if (ok) okCount += 1;
      else failedKeys.push(key);
    };
    const tryApply = async (patch: Partial<Prefs>): Promise<boolean> => {
      try {
        return await apply(patch);
      } catch {
        return false;
      }
    };

    if (sel.memory) {
      try {
        const r = await bridge.memory.clearAll();
        finish('memory', r.ok);
        if (r.ok) setMemCount(0);
      } catch {
        finish('memory', false);
      }
    }
    if (sel.games) {
      let ok = await tryApply({ playedQuestionIds: [], highVoteBest: { bestStreak: 0, answered: 0, correct: 0 }, highVoteLeans: {}, juggleBest: 0 });
      if (ok) {
        const progressOk = clearHighVoteProgress();
        let packOk = true;
        try {
          localStorage.removeItem('kanshan.highvote.pack');
        } catch {
          packOk = false;
        }
        ok = progressOk && packOk;
      }
      finish('games', ok);
    }
    if (sel.topics) finish('topics', await tryApply({ topics: { followed: [], customKeywords: [] } }));
    if (sel.later) finish('later', await tryApply({ laterCards: [] }));
    if (sel.resume) {
      try {
        await bridge.tasks.forgetLocal();
        finish('resume', true);
      } catch {
        finish('resume', false);
      }
    }
    if (sel.drafts) {
      try {
        await bridge.drafts.clearAll();
        finish('drafts', true);
      } catch {
        finish('drafts', false);
      }
    }
    if (sel.history) {
      let ok = false;
      try {
        await bridge.qaHistory.clearAll();
        ok = clearQaMarker();
        if (ok) await usePanel.getState().refreshTasks();
      } catch {
        ok = false;
      }
      finish('history', ok);
    }

    if (failedKeys.length === 0) {
      setDrawer(false);
      setSel({ ...EMPTY_CLEAR_SELECTION });
      toast(`已清除 ${okCount} 项`);
      return;
    }
    const nextSel = { ...EMPTY_CLEAR_SELECTION };
    for (const key of failedKeys) nextSel[key] = true;
    setSel(nextSel);
    setFailed(failedKeys);
    toast(okCount > 0 ? `已清除 ${okCount} 项，${failedKeys.length} 项失败` : `清除失败，${failedKeys.length} 项未清除`);
  };

  return (
    <PanelPage title="隐私与本地数据" onBack={onBack} onClose={close}>
      <p className="set-row__title" style={{ fontWeight: 700 }}>看山不会</p>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>读你的屏幕、窗口标题或键盘输入；在后台读取或监听剪贴板；没有你的确认就发送任何文字。</p>
      <p className="set-row__title" style={{ fontWeight: 700 }}>只在你允许时</p>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>“用快捷键问选中的文字”默认关闭。开启后，只在你按下快捷键时读取一次选中的文字，先预览，确认后才发送；剪贴板只在仍是这次复制的内容时才恢复。</p>
      <p className="set-row__title" style={{ fontWeight: 700 }}>会发送到看山服务器的</p>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>你确认提交的问题和追问，用来在知乎搜索并生成回答。</p>
      <p className="set-row__title" style={{ fontWeight: 700 }}>只留在这台电脑上的</p>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>看山记得（加密）、未提交的草稿（加密，30 天自动过期）、随手问历史（加密，最近 20 段）、游戏记录、关注主题、窗口位置和设置；连接真实服务时，还有重启后恢复任务用的会话凭证和进行中任务（加密）。</p>
      {info?.safeStorageAvailable === false && (
        <Banner tone="warn">系统安全存储不可用：看山记得不能使用，关闭应用后进行中的任务也无法在下次启动时恢复。看山不会改用明文保存这些内容。</Banner>
      )}
      <div>
        <Button onClick={() => setDrawer(true)}>清除本地记录…</Button>
      </div>
      {drawer && (
        <>
          <div className="dialog-scrim" style={{ background: 'rgba(22,24,29,.16)' }} onClick={() => setDrawer(false)} />
          <div className="drawer" role="dialog" aria-label="清除本地记录">
            <div className="drawer__body">
              <p className="t-heading">清除本地记录</p>
              {failed.length > 0 && (
                <Banner tone="err">
                  没能清除：{failed.map((key) => CLEAR_LABELS[key]).join('、')}。这些项目仍然保留，已保持勾选，可以重试。
                </Banner>
              )}
              {(
                [
                  ['memory', memCount === null ? '系统安全存储不可用' : `${memCount} 条记忆`],
                  ['games', '颠球最佳、答题记录、已玩题目、高赞“我更认同”和本轮进度'],
                  ['topics', ''],
                  ['later', `${prefs.laterCards.length} 张`],
                  ['drafts', '随手问 / 帮我拿主意 / 记忆表单没有发出去的文字（加密保存，30 天自动过期）'],
                  ['history', info?.safeStorageAvailable === false ? '系统安全存储不可用：只在本次运行保留' : '最近 20 段问答（加密保存）'],
                  ['resume', info?.safeStorageAvailable === false ? '系统安全存储不可用，本来就不会保存' : '加密保存的会话凭证和进行中任务。正在进行的任务会继续，但重启后不再恢复'],
                ] as [ClearKey, string][]
              ).map(([k, hint]) => (
                <label key={k} className="ck">
                  <input
                    type="checkbox"
                    checked={sel[k]}
                    disabled={k === 'memory' && memCount === null}
                    onChange={(e) => {
                      setSel({ ...sel, [k]: e.target.checked });
                      setFailed((list) => list.filter((key) => key !== k));
                    }}
                  />
                  <span>
                    <b>{CLEAR_LABELS[k]}</b>
                    {hint && <span className="t-meta" style={{ display: 'block' }}>{hint}</span>}
                  </span>
                </label>
              ))}
              <p className="t-meta">设置和窗口位置不会被清除。</p>
              <div className="row">
                <span className="t-meta grow">清除后无法恢复</span>
                <Button variant="text" onClick={() => setDrawer(false)}>取消</Button>
                <Button variant="danger" disabled={n === 0} onClick={() => setConfirm(true)}>清除 {n} 项</Button>
              </div>
            </div>
          </div>
        </>
      )}
      {confirm && <ConfirmDialog title={`清除 ${n} 项本地记录？`} body="清除后无法恢复。" confirmLabel="清除" danger onCancel={() => setConfirm(false)} onConfirm={() => void run()} />}
    </PanelPage>
  );
}
