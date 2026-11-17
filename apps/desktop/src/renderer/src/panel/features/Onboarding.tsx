/**
 * 首次使用向导（P0 闭环）：自动检测网络 / 服务可达 / 体验码，只给两个选择——
 * 「开始体验」（连真实服务）或「使用演示数据」。做出选择后写 onboardedAt，
 * 下次启动不再自动弹出；可从设置随时重新进入。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ServiceProbe, SessionProbe } from '../../../../shared/ipc';
import { bridge } from '../../lib/bridge';
import { Button, PanelPage, Tag } from '../../design-system';
import { usePanel } from '../store';
import type { PageProps } from '../types';

const CODE_LABEL: Record<'env' | 'saved' | 'session' | 'none', string> = {
  env: '已由环境变量提供',
  saved: '已填写（本机加密保存）',
  session: '已填写（只在本次运行有效）',
  none: '未填写',
};

const PROBE_FAIL_TEXT: Record<NonNullable<ServiceProbe['reason']>, string> = {
  network: '连不上服务，请检查网络后重试',
  timeout: '服务响应超时，请重试',
  server: '服务暂时不可用（非 2xx），请稍后重试',
};

const SESSION_FAIL_TEXT: Record<NonNullable<SessionProbe['reason']>, string> = {
  network: '连不上服务，请检查网络后重试',
  timeout: '会话领取超时，请重试',
  server: '服务暂时不可用，请稍后重试',
  'access-code': '体验码未通过服务校验',
  quota: '服务额度或频率暂时不可用',
};
export { SESSION_FAIL_TEXT };

function StatusRow({ label, state, detail, action }: { label: string; state: 'ok' | 'bad' | 'busy' | 'unknown'; detail?: string; action?: React.ReactNode }) {
  return (
    <div className="set-row" data-testid={`onboard-${label}`}>
      <div className="set-row__text">
        <p className="set-row__title">{label}</p>
        {detail && <p className="set-row__hint">{detail}</p>}
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        {action}
        {state === 'busy' && <Tag>检测中…</Tag>}
        {state === 'ok' && <Tag tone="live">就绪</Tag>}
        {state === 'bad' && <Tag tone="err">未就绪</Tag>}
      </div>
    </div>
  );
}

export function Onboarding({ close, navigate, toast }: PageProps) {
  const info = usePanel((s) => s.info);
  const setPrefs = usePanel((s) => s.setPrefs);
  const refreshInfo = usePanel((s) => s.refreshInfo);
  const [probe, setProbe] = useState<ServiceProbe | null>(null);
  const [session, setSession] = useState<SessionProbe | null>(null);
  const [probing, setProbing] = useState(false);
  const [code, setCode] = useState('');
  const [codeMsg, setCodeMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const probeSeq = useRef(0);

  const runProbe = useCallback(async () => {
    const seq = ++probeSeq.current;
    setProbing(true);
    setSession(null);
    try {
      const [health, sess] = await Promise.all([bridge.app.probeService(), bridge.app.probeSession()]);
      if (!alive.current || probeSeq.current !== seq) return;
      setProbe(health);
      setSession(sess);
    } catch {
      if (!alive.current || probeSeq.current !== seq) return;
      setProbe({ reachable: false, latencyMs: null, reason: 'network' });
      setSession({ ok: false, latencyMs: null, reason: 'network' });
    } finally {
      if (alive.current && probeSeq.current === seq) setProbing(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void runProbe();
    return () => {
      alive.current = false;
    };
  }, [runProbe]);

  const forced = info?.serviceForced === true;
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const serviceOk = probe?.reachable === true;
  const sessionOk = session?.ok === true;
  const codeReady = info ? info.accessCode !== 'none' : false;
  const serviceState = probing ? 'busy' : probe === null ? 'unknown' : serviceOk ? 'ok' : 'bad';
  const serviceDetail = probing ? undefined : probe === null ? undefined : serviceOk ? `可达 · ${probe.latencyMs}ms` : PROBE_FAIL_TEXT[probe.reason ?? 'network'];
  const sessionState = probing ? 'busy' : session === null ? 'unknown' : sessionOk ? 'ok' : 'bad';
  const sessionDetail = probing
    ? undefined
    : session === null
      ? undefined
      : sessionOk
        ? `已领取会话 · ${session.latencyMs ?? '—'}ms`
        : session.reason === 'access-code' && !codeReady
          ? '填写体验码后自动校验'
          : SESSION_FAIL_TEXT[session.reason ?? 'network'];
  const retryable = !probing && ((probe !== null && !serviceOk) || (session !== null && !sessionOk));

  const saveCode = async () => {
    const v = code.trim();
    if (!v) return;
    setBusy(true);
    const r = await bridge.app.setAccessCode(v);
    setBusy(false);
    if (!r.ok) {
      setCodeMsg(r.message ?? '没有保存');
      return;
    }
    setCodeMsg(null);
    setCode('');
    await refreshInfo();
    await runProbe();
    toast('体验码已保存');
  };

  /** 选择真实服务：点击时再领一次会话，确认此刻真的可用，然后显式关闭演示模式。 */
  const start = async () => {
    if (!serviceOk || !sessionOk || !codeReady) {
      toast('还差一步：先通过服务和体验码校验');
      return;
    }
    setBusy(true);
    let checked: SessionProbe;
    try {
      checked = await bridge.app.probeSession();
    } catch {
      checked = { ok: false, latencyMs: null, reason: 'network' };
    }
    if (!checked.ok) {
      setBusy(false);
      setSession(checked);
      toast('会话领取失败，请重试');
      return;
    }
    setSession(checked);
    const msg = await setPrefs({ useRealService: true, demoMode: false, onboardedAt: new Date().toISOString() });
    setBusy(false);
    if (msg) {
      toast(msg);
      return;
    }
    toast('已连接真实服务');
    navigate('quick-ask', { qaIntent: 'new-topic' });
  };

  /** 选择演示数据：显式关闭真实服务意图，并压回演示模式。 */
  const useDemo = async () => {
    setBusy(true);
    const msg = await setPrefs({ useRealService: false, demoMode: true, onboardedAt: new Date().toISOString() });
    setBusy(false);
    if (msg) {
      toast(msg);
      return;
    }
    close();
  };

  /** 启动器强制真实模式：也显式压掉可能残留的演示开关，只标记完成。 */
  const finishForced = async () => {
    setBusy(true);
    const msg = await setPrefs({ useRealService: true, demoMode: false, onboardedAt: new Date().toISOString() });
    setBusy(false);
    if (msg) {
      toast(msg);
      return;
    }
    close();
  };

  const body = forced ? (
    <>
      <p className="t-heading" style={{ margin: '8px 0' }}>启动器已指定真实服务</p>
      <p className="t-meta" style={{ lineHeight: '20px' }}>
        这个版本由启动器指定连接真实服务（{info?.apiBase ?? ''}）。
        {sessionOk ? '会话已通过校验。' : '当前还没通过会话校验，进入后部分功能可能不可用。'}
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <StatusRow label="看山服务" state={serviceState} detail={serviceDetail} />
        <StatusRow label="会话校验" state={sessionState} detail={sessionDetail} />
        {retryable && (
          <div>
            <Button size="sm" onClick={() => void runProbe()}>重试</Button>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button variant="primary" disabled={busy} onClick={() => void finishForced()}>{sessionOk ? '继续' : '仍要继续'}</Button>
      </div>
    </>
  ) : (
    <>
      <p className="t-heading" style={{ margin: '8px 0' }}>第一次见，我是看山</p>
      <p className="t-meta" style={{ lineHeight: '20px', marginBottom: 10 }}>
        我可以陪你聊、帮你拿主意、整理知乎上大家怎么看。连接真实服务后回答由 AI 实时生成；
        也可以先用演示数据随便看看。
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <StatusRow label="网络" state={online ? 'ok' : 'bad'} detail={online ? undefined : '设备没有联网'} />
        <StatusRow label="看山服务" state={serviceState} detail={serviceDetail} />
        <StatusRow label="会话校验" state={sessionState} detail={sessionDetail} />
        <StatusRow
          label="体验码"
          state={codeReady ? 'ok' : 'bad'}
          detail={codeMsg ?? `评委体验码由主办方发放。${info ? CODE_LABEL[info.accessCode] : ''}`}
          action={
            codeReady ? undefined : (
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  aria-label="体验码"
                  style={{ height: 30, width: 150, padding: '0 8px', fontSize: 12 }}
                  value={code}
                  maxLength={128}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && code.trim()) void saveCode();
                  }}
                />
                <Button size="sm" variant="primary" disabled={busy || !code.trim()} onClick={() => void saveCode()}>保存</Button>
              </div>
            )
          }
        />
      </div>
      {retryable && (
        <div>
          <Button size="sm" onClick={() => void runProbe()}>重试</Button>
        </div>
      )}
      {info && info.accessCode === 'none' && codeMsg === null && (
        <p className="t-meta" style={{ lineHeight: '18px' }}>没有体验码也可以先选「使用演示数据」，之后在设置里再连接。</p>
      )}
      <div style={{ display: 'flex', gap: 8, margin: '14px 0 4px' }}>
        <Button variant="primary" disabled={busy || probing || !serviceOk || !sessionOk || !codeReady} onClick={() => void start()}>开始体验</Button>
        <Button disabled={busy} onClick={() => void useDemo()}>使用演示数据</Button>
      </div>
    </>
  );

  return (
    <PanelPage title="欢迎使用看山" onBack={close} onClose={close}>
      {body}
      <p className="t-meta" style={{ marginTop: 'auto', lineHeight: '18px' }}>服务地址：{info?.apiBase ?? '…'}（可在启动环境变量 KANSHAN_API_BASE 覆盖）</p>
    </PanelPage>
  );
}
