/**
 * 设置 › 知乎账号（契约 V1.2）。用户主动点“绑定”，系统浏览器里自己在知乎登录授权；
 * 回调成功后在这里确认账号才生效。token 只在服务端，渲染进程只看到状态和昵称。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiResult, ZhihuAccountData, ZhihuBindFailure } from '../../../../shared/api/types';
import { bridge } from '../../lib/bridge';
import { errorText, hhmm } from '../../lib/format';
import { Banner, Button, ConfirmDialog, DataTag, PanelPage, Skeleton, StateView } from '../../design-system';
import type { PageProps } from '../types';

const FAILURE_TEXT: Record<ZhihuBindFailure, string> = {
  denied: '上次在知乎取消了授权，看山没有拿到任何信息。',
  mismatch: '上次的授权回调和看山发起的绑定对不上（链接过期、已经用过，或者不是在同一个浏览器里完成的），已丢弃。',
  expired: '上次的绑定链接超过 10 分钟没有完成，已失效。',
  exchange_failed: '上次知乎没有发放授权，请重新绑定。',
  profile_failed: '上次没读到知乎账号信息，请稍后重新绑定。',
};

const POLL_MS = 2000;

export function ZhihuAccountPage({ onBack, close, navigate, toast }: { onBack: () => void; close: () => void; navigate: PageProps['navigate']; toast: PageProps['toast'] }) {
  const [res, setRes] = useState<ApiResult<ZhihuAccountData> | null>(null);
  const [busy, setBusy] = useState(false);
  const [browserFailed, setBrowserFailed] = useState(false);
  const [confirmUnbind, setConfirmUnbind] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    const r = await bridge.api.zhihuAccount();
    if (alive.current) setRes(r);
    return r;
  }, []);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  // 等待浏览器授权：定时刷新状态，直到离开 pending 或尝试过期
  const status = res?.ok ? res.data.status : null;
  useEffect(() => {
    if (status !== 'pending') return;
    const t = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(t);
  }, [status, load]);

  const bind = async () => {
    setBusy(true);
    setBrowserFailed(false);
    const r = await bridge.api.zhihuBind();
    setBusy(false);
    if (!r.ok) {
      toast(errorText(r.error.code, r.error.message));
      return;
    }
    if (r.data.openUrl !== null && !r.data.opened) setBrowserFailed(true);
    await load();
  };

  const confirm = async (accept: boolean) => {
    if (!res?.ok || !res.data.attempt) return;
    setBusy(true);
    const r = await bridge.api.zhihuConfirm(res.data.attempt.attemptId, accept);
    setBusy(false);
    if (!r.ok) {
      toast(errorText(r.error.code, r.error.message));
      await load();
      return;
    }
    setRes(r);
    toast(accept ? '已绑定知乎账号' : '已丢弃这次授权');
  };

  const unbind = async () => {
    setConfirmUnbind(false);
    setBusy(true);
    const r = await bridge.api.zhihuUnbind();
    setBusy(false);
    if (r.ok) {
      setRes(r);
      toast('已解除绑定，看山保存的授权已删除');
    } else toast(errorText(r.error.code, r.error.message));
  };

  const tag = res?.ok ? <DataTag mode={res.meta.dataMode} /> : undefined;
  const page = (body: React.ReactNode) => (
    <PanelPage title="知乎账号" onBack={onBack} onClose={close} tag={tag}>
      {body}
      {confirmUnbind && (
        <ConfirmDialog
          title="解除绑定？"
          body={<>看山会删除保存的知乎授权，之后不再读取你的收藏。<br />知乎目前没有提供撤销授权的接口，已发放的授权最长 1 小时后自然失效。</>}
          confirmLabel="解除绑定"
          danger
          onConfirm={() => void unbind()}
          onCancel={() => setConfirmUnbind(false)}
        />
      )}
    </PanelPage>
  );

  if (!res) {
    return page(
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '16px 0' }}>
        <Skeleton width="60%" />
        <Skeleton width="90%" />
      </div>,
    );
  }

  if (!res.ok) {
    if (res.error.code === 'FEATURE_DISABLED') {
      return page(
        <StateView
          action="idle"
          title="账号绑定暂未开放"
          text={<>绑定后可以浏览、消化你的知乎收藏。<br />服务端还没有配置知乎授权（需要赛事分配的应用凭证和登记的回调地址）。<br />不绑定也能使用全部其他功能。</>}
        />,
      );
    }
    return page(<StateView action="sleepy" title="暂时查不到绑定状态" text={errorText(res.error.code, res.error.message)} actions={<Button onClick={() => void load()}>重试</Button>} />);
  }

  const d = res.data;
  const demo = res.meta.dataMode === 'mock';
  const accountCard = d.account && (
    <div className="zh-account">
      {d.account.avatarUrl ? <img className="zh-account__avatar" src={d.account.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <span className="zh-account__avatar zh-account__avatar--empty" aria-hidden="true" />}
      <div className="grow">
        <p className="zh-account__name">{d.account.name}</p>
        {d.account.headline && <p className="t-meta">{d.account.headline}</p>}
      </div>
    </div>
  );
  const scopeNote = (
    <p className="t-meta" style={{ lineHeight: '20px' }}>
      看山只读取你公开范围内的收藏夹和近期收藏，不读取私信、动态或其他数据。授权凭证只保存在看山的服务器（加密存放），不保存在这台电脑上，也不会改用其他账号读取。
    </p>
  );

  if (d.status === 'pending') {
    return page(
      <>
        <StateView
          action="working"
          title="等你在浏览器里完成授权"
          text={<>已用系统浏览器打开知乎授权页。请在知乎登录并确认授权，完成后回到这里。<br />链接 {hhmm(d.attempt?.expiresAt)} 前有效，只能用一次。</>}
          actions={
            <>
              <Button disabled={busy} onClick={() => void bind()}>重新打开浏览器</Button>
              <Button variant="text" disabled={busy} onClick={() => void unbind()}>取消</Button>
            </>
          }
        />
        {browserFailed && <Banner tone="warn">没能自动打开系统浏览器。请检查默认浏览器设置后点“重新打开浏览器”。</Banner>}
      </>,
    );
  }

  if (d.status === 'awaiting_confirm') {
    return page(
      <>
        <p className="t-heading" style={{ margin: '8px 0' }}>授权得到的是这个知乎账号，是你本人吗？</p>
        {accountCard}
        {demo && <Banner tone="mock">演示数据：这是示意账号，没有打开浏览器，也没有连接知乎。</Banner>}
        <p className="t-meta" style={{ lineHeight: '20px' }}>确认后才会生效。如果不是你的账号（例如绑定链接被别人打开了），请选“不是我的”，看山会立即丢弃这次授权。</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <Button variant="primary" disabled={busy} onClick={() => void confirm(true)}>是我，确认绑定</Button>
          <Button disabled={busy} onClick={() => void confirm(false)}>不是我的</Button>
        </div>
      </>,
    );
  }

  if (d.status === 'bound') {
    return page(
      <>
        {accountCard}
        {demo && <Banner tone="mock">演示数据：示意账号和示意收藏，不来自任何真实知乎账号。</Banner>}
        <p className="t-meta" style={{ lineHeight: '20px', margin: '8px 0' }}>
          绑定于 {hhmm(d.boundAt)}
          {d.tokenExpiresAt ? `；知乎授权 ${hhmm(d.tokenExpiresAt)} 到期，之后需要重新授权（知乎不提供自动续期）` : ''}
        </p>
        <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
          <Button variant="primary" onClick={() => navigate('favorites')}>打开我的收藏</Button>
          <Button disabled={busy} onClick={() => setConfirmUnbind(true)}>解除绑定</Button>
        </div>
        {scopeNote}
      </>,
    );
  }

  if (d.status === 'expired') {
    return page(
      <>
        {accountCard}
        <Banner tone="warn">知乎授权已过期或被取消，看山已停止读取你的收藏。需要时重新授权即可。</Banner>
        <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
          <Button variant="primary" disabled={busy} onClick={() => void bind()}>重新授权</Button>
          <Button disabled={busy} onClick={() => setConfirmUnbind(true)}>解除绑定</Button>
        </div>
      </>,
    );
  }

  // unbound
  return page(
    <>
      {d.lastFailure && <Banner tone="warn">{FAILURE_TEXT[d.lastFailure.reason]}</Banner>}
      <StateView
        action="idle"
        title="绑定知乎账号"
        text={<>绑定后可以在看山里浏览你的知乎收藏，挑一篇让看山帮你导读。<br />点下面的按钮会用系统浏览器打开知乎授权页，你自己在知乎登录并同意。</>}
        actions={<Button variant="primary" disabled={busy} onClick={() => void bind()}>绑定知乎账号</Button>}
      />
      {browserFailed && <Banner tone="warn">没能自动打开系统浏览器。请检查默认浏览器设置后重试。</Banner>}
      {scopeNote}
      <p className="t-meta" style={{ lineHeight: '20px' }}>知乎目前没有提供撤销授权的接口：解除绑定会删除看山保存的授权，已发放的授权最长 1 小时后自然失效。</p>
    </>,
  );
}
