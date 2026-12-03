/**
 * 设置 › 知乎账号 › 「个人 Access Secret 直连（进阶 / 选填）」，默认折叠。
 * 密钥只经过一次 IPC 进主进程：主进程先做一次最小只读验证，通过才用系统安全存储加密保存；
 * 保存成功后立即清空这里的输入框状态，之后界面只能看到「已连接 · 末 4 位」，拿不回原文。
 */
import { useEffect, useState } from 'react';
import type { PersonalKeyStatus } from '../../../../shared/companion/types';
import { bridge } from '../../lib/bridge';
import { hhmm } from '../../lib/format';
import { Banner, Button, ConfirmDialog, Tag } from '../../design-system';
import { IconChevron } from '../../design-system/icons';
import { openUrl } from '../store';
import type { PageProps } from '../types';

const PROFILE_URL = 'https://developer.zhihu.com/profile';

export function PersonalKeySection({ toast, onChanged }: { toast: PageProps['toast']; onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<PersonalKeyStatus | null>(null);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'warn' | 'err'; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [synced, setSynced] = useState<number | null>(null);

  useEffect(() => {
    void bridge.favorites.personalKeyStatus().then((s) => {
      setStatus(s);
      if (s.configured) setOpen(true);
    });
  }, []);

  const save = async () => {
    const v = secret.trim();
    if (!v) return;
    setBusy(true);
    setMessage(null);
    const r = await bridge.favorites.savePersonalKey(v).catch(() => ({ ok: false, status: status!, message: '保存失败，请稍后再试' }));
    // 不论成败都立刻清空输入框里的密钥
    setSecret('');
    setBusy(false);
    setStatus(r.status);
    if (!r.ok) {
      setMessage({ tone: 'err', text: r.message ?? '验证失败' });
      return;
    }
    if (r.message) setMessage({ tone: 'warn', text: r.message });
    toast('已连接：只在这台电脑上读取你自己的知乎收藏');
    onChanged?.();
    const recent = await bridge.favorites.recent().catch(() => null);
    if (recent && recent.remote === 'personal_key' && !recent.remoteError) setSynced(recent.items.filter((i) => i.source === 'personal_key').length);
  };

  const clear = async () => {
    setConfirmClear(false);
    setStatus(await bridge.favorites.clearPersonalKey());
    setSynced(null);
    setMessage(null);
    toast('已清除个人 Access Secret 和它同步来的本地快照');
    onChanged?.();
  };

  const tag = !status ? null : status.configured ? (
    <Tag tone="live">已连接 · {status.storage === 'encrypted' ? '本地加密保存' : '只在本次运行'}{synced !== null ? ` · 已同步 ${synced} 条` : ''}</Tag>
  ) : (
    <Tag>未填写</Tag>
  );

  return (
    <section className="pk-section" aria-label="个人 Access Secret 直连">
      <button type="button" className="nav-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="grow">个人 Access Secret 直连（进阶 / 选填）</span>
        {tag}
        <IconChevron width={14} height={14} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
      </button>
      {open && (
        <div className="pk-body">
          <p className="t-meta" style={{ lineHeight: '20px' }}>
            仅用于在你本机读取你自己的知乎公开收藏（与官方 Zhihu CLI 同源），使用系统安全存储加密仅保存在本机，不会上传到看山服务器。已绑定知乎账号时优先用绑定账号。
          </p>
          <p className="t-meta">
            在{' '}
            <button type="button" className="link-btn" onClick={() => openUrl(PROFILE_URL)}>
              知乎开放平台个人页
            </button>{' '}
            复制你的 Access Secret。
          </p>
          {status?.configured ? (
            <>
              <p className="t-meta">
                当前密钥 {status.maskedHint}
                {status.verifiedAt ? ` · ${hhmm(status.verifiedAt)} 验证通过` : ''}
              </p>
              {status.lastError && <Banner tone="warn">最近一次读取失败：{status.lastError}</Banner>}
              {status.storage === 'session' && <Banner tone="warn">系统安全存储不可用：密钥只在本次运行有效，关闭看山后需要重新填写（不会明文保存）。</Banner>}
              <div className="row" style={{ gap: 8 }}>
                <Button size="sm" variant="danger" onClick={() => setConfirmClear(true)}>
                  清除密钥
                </Button>
              </div>
            </>
          ) : (
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <input
                className="input grow"
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label="个人 Access Secret"
                placeholder="粘贴你的 Access Secret"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void save()}
              />
              <Button size="sm" variant="primary" disabled={busy || !secret.trim()} onClick={() => void save()}>
                {busy ? '正在验证…' : '验证并保存'}
              </Button>
            </div>
          )}
          {message && <Banner tone={message.tone}>{message.text}</Banner>}
        </div>
      )}
      {confirmClear && (
        <ConfirmDialog
          title="清除个人 Access Secret？"
          body="会立即删除本机加密保存的密钥和内存副本，并清空用它同步来的收藏快照。看山本地收藏不受影响。"
          confirmLabel="清除"
          danger
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => void clear()}
        />
      )}
    </section>
  );
}
