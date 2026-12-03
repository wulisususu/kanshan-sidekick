/** 通用组件（F4）。业务请求不进入基础组件。 */
import { createContext, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { DataMode, SourceCard as SourceCardData, ZhihuEvidence } from '../../../shared/api/types';
import { author, count, dataModeLabel, dateLabel, hhmm } from '../lib/format';
import { IconBack, IconCheck, IconClose, IconExternal } from './icons';
import { PetStill } from './PetStill';
import { HeaderSnow } from './winter';
import type { PetAction } from '../../../shared/pet/animation';
import { cleanZhihuEmoji } from '../../../shared/zhihu/emoji';

type Variant = 'primary' | 'secondary' | 'text' | 'link' | 'danger' | 'play';

export function Button({ variant = 'secondary', size, block, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm'; block?: boolean }) {
  const cls = ['btn', variant !== 'secondary' && `btn--${variant}`, size && `btn--${size}`, block && 'btn--block', className].filter(Boolean).join(' ');
  return <button type="button" className={cls} {...rest} />;
}

export function IconButton({ label, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

export function Tag({ tone, children }: { tone?: 'live' | 'cache' | 'play' | 'accent' | 'err'; children: ReactNode }) {
  return <span className={`tag${tone ? ` tag--${tone}` : ''}`}>{children}</span>;
}

/** 实时与缓存的数据来源标签。 */
export function DataTag({ mode, at, stale }: { mode: DataMode; at?: string | null; stale?: boolean }) {
  if (mode === 'mock') return null;
  const tone = mode === 'cache' || stale ? 'cache' : 'live';
  return <Tag tone={tone}>{stale && mode === 'live' ? `缓存 · ${hhmm(at)}` : dataModeLabel(mode, at)}</Tag>;
}

export function Banner({ tone = 'neutral', children, actions }: { tone?: 'neutral' | 'warn' | 'err'; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`banner banner--${tone}`} role={tone === 'err' ? 'alert' : 'status'}>
      <div>{children}</div>
      {actions && <div className="banner__actions">{actions}</div>}
    </div>
  );
}

export function StateView({ action = 'wander', title, text, actions }: { action?: PetAction; title: string; text?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="state">
      <PetStill action={action} size={100} />
      <p className="state__title">{title}</p>
      {text && <p className="state__text">{text}</p>}
      {actions && <div className="state__actions">{actions}</div>}
    </div>
  );
}

export function Skeleton({ width = '100%', height = 10 }: { width?: number | string; height?: number }) {
  return <div className="skeleton" style={{ width, height }} />;
}

/** 等待超过 300ms 才出现的骨架屏（DESIGN_SPEC 2.4）。 */
export function useDelayedFlag(on: boolean, delay = 300): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!on) {
      setShown(false);
      return;
    }
    const t = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(t);
  }, [on, delay]);
  return shown;
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="switch__knob" />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 确认框：默认焦点在“取消”；Esc = 取消；Enter 不触发危险操作。 */
export function ConfirmDialog({ title, body, confirmLabel, danger, onConfirm, onCancel }: { title: string; body: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    // 模态语义（P2）：记住打开前的焦点，关闭（卸载）时还回去
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
        return;
      }
      // Tab 焦点循环：焦点不允许离开模态框（在最后一个上按 Tab 回到第一个，Shift+Tab 反向）
      if (e.key === 'Tab') {
        const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button') ?? []);
        if (buttons.length === 0) return;
        const first = buttons[0]!;
        const last = buttons[buttons.length - 1]!;
        const active = document.activeElement;
        if (!dialogRef.current?.contains(active)) {
          e.preventDefault();
          first.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      opener?.focus();
    };
  }, [onCancel]);
  return (
    <div className="dialog-scrim" role="presentation">
      <div ref={dialogRef} className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title">
        <p id="dlg-title" className="t-heading">{title}</p>
        <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: '20px' }}>{body}</div>
        <div className="dialog__actions">
          <button ref={cancelRef} type="button" className="btn btn--text" onClick={onCancel}>取消</button>
          <button type="button" className={`btn ${danger ? 'btn--danger' : 'btn--primary'}`} onClick={onConfirm} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export interface ToastMsg {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

export function useToast(): [ToastMsg | null, (text: string, action?: ToastMsg['action']) => void] {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(t);
  }, [msg]);
  return [msg, (text, action) => setMsg({ id: Date.now(), text, action })];
}

export function Toast({ msg }: { msg: ToastMsg | null }) {
  if (!msg) return null;
  return (
    <div className="toast" role="status" key={msg.id}>
      <span>{msg.text}</span>
      {msg.action && <button type="button" onClick={msg.action.run}>{msg.action.label}</button>}
    </div>
  );
}

/** 证据编号：有效可点开来源；无效删除线不可点。 */
export function EvidenceRef({ id, valid, onOpen }: { id: string; valid: boolean; onOpen?: (id: string) => void }) {
  if (!valid) return <span className="ev-ref ev-ref--invalid" aria-label={`${id}（无效引用）`}>{id}</span>;
  return (
    <button type="button" className="ev-ref" onClick={() => onOpen?.(id)} aria-label={`查看来源 ${id}`}>
      {id}
    </button>
  );
}

/** 「谁说的」：观点下的答主名字 + 证据编号，点开看那条回答（A2）。 */
export function PersonRef({ id, name, onOpen }: { id: string; name: string; onOpen?: (id: string) => void }) {
  return (
    <button type="button" className="ev-ref ev-ref--person" onClick={() => onOpen?.(id)} aria-label={`查看来源 ${id}（${name}）`} title={`${name} 的回答（${id}）`}>
      <span className="ev-ref__name">{name}</span>
      <span className="ev-ref__id">{id}</span>
    </button>
  );
}

/** 知友标记：接口没有头像地址，用名字首字代替；匿名显示「匿」。 */
export function PersonMark({ name, size = 28 }: { name: string | null | undefined; size?: number }) {
  const n = name?.trim();
  return (
    <span className={`person-mark${n ? '' : ' person-mark--anon'}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.46) }} aria-hidden="true">
      {n ? Array.from(n)[0] : '匿'}
    </span>
  );
}

export function ExternalLink({ url, children, onOpen }: { url: string; children: ReactNode; onOpen: (url: string) => void }) {
  return (
    <button type="button" className="btn btn--link btn--sm" onClick={() => onOpen(url)}>
      {children}
      <IconExternal width={12} height={12} />
    </button>
  );
}

/**
 * 人物卡（A3）：先是谁、什么身份，再是 TA 的原话；数字放最后。
 * comments：露出几条评论区回应。列表里 1 条保持克制，来源抽屉里精读时 2 条（知乎「答主 + 评论区」的真实互动）。
 * 摘录和评论里的知乎方括号表情码统一换成 Unicode 表情。
 */
export function EvidenceCard({ e, onOpenUrl, compact, highlighted, similarTo, comments = 1, extra }: { e: ZhihuEvidence; onOpenUrl: (url: string) => void; compact?: boolean; highlighted?: boolean; similarTo?: string[]; comments?: number; extra?: ReactNode }) {
  const role = e.authorBadgeText ?? e.authorHeadline;
  const shownComments = compact ? [] : e.featuredComments.filter((c) => c.content?.trim()).slice(0, comments);
  return (
    <article className="card person-card" id={`ev-${e.evidenceId}`} style={highlighted ? { borderColor: 'var(--accent)' } : undefined}>
      <div className="person-card__head">
        <PersonMark name={e.authorName} />
        <div className="person-card__who">
          <span className="person-card__name" style={e.authorName?.trim() ? undefined : { color: 'var(--ink-2)' }}>{author(e.authorName)}</span>
          {role && <span className="t-meta clamp-1">{role}</span>}
        </div>
        <span className="ev-ref" style={{ cursor: 'default' }}>{e.evidenceId}</span>
      </div>
      {!compact && e.questionTitle && <p className="t-meta clamp-2" style={{ color: 'var(--ink-2)' }}>在「{e.questionTitle}」下回答</p>}
      <blockquote className={`quote ${compact ? 'clamp-2' : 'clamp-3'}`}>{cleanZhihuEmoji(e.excerpt)}</blockquote>
      {similarTo && similarTo.length > 0 && <p className="t-meta">与 {similarTo.join('、')} 内容几乎相同（转载或搬运），只算一条来源</p>}
      {shownComments.map((c, i) => (
        <p key={i} className="t-meta clamp-2 ev-comment" style={{ background: 'var(--paper-sub)', borderRadius: 8, padding: '6px 8px', color: 'var(--ink-2)' }}>
          {i === 0 ? '评论区有人回应' : '也有人说'} · {author(c.authorName)}
          {c.likeCount ? <span className="num">（{count(c.likeCount)} 赞）</span> : null}：{cleanZhihuEmoji(c.content)}
        </p>
      ))}
      <div className="t-meta" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="num">赞同 {count(e.voteUpCount)}</span>
        <span className="num">评论 {count(e.commentCount)}</span>
        {e.createTime && <span className="num">{dateLabel(e.createTime)} 发布</span>}
        <span>抓取 {hhmm(e.capturedAt)}</span>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 10, alignItems: 'center' }}>
          {extra}
          <ExternalLink url={e.url} onOpen={onOpenUrl}>看原回答</ExternalLink>
        </span>
      </div>
    </article>
  );
}

/** extra：卡片右下角原文链接旁的轻按钮（例如「收藏 / 已收藏」）。 */
export function SourceCardView({ s, onOpenUrl, extra }: { s: SourceCardData; onOpenUrl: (url: string) => void; extra?: ReactNode }) {
  return (
    <article className="card" style={{ gap: 4 }}>
      <p className="clamp-2" style={{ margin: 0, fontSize: 13, fontWeight: 700, lineHeight: '20px' }}>{cleanZhihuEmoji(s.title)}</p>
      {s.excerpt && <p className="t-meta clamp-3" style={{ color: 'var(--ink-2)', lineHeight: '19px' }}>{cleanZhihuEmoji(s.excerpt)}</p>}
      <div className="t-meta" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <PersonMark name={s.authorName} size={20} />
        <span style={{ color: s.authorName?.trim() ? 'var(--ink)' : undefined, fontWeight: 700 }}>{author(s.authorName)}</span>
        <span className="num">赞同 {count(s.voteUpCount)}</span>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 10, alignItems: 'center' }}>
          {extra}
          <ExternalLink url={s.url} onOpen={onOpenUrl}>原文</ExternalLink>
        </span>
      </div>
    </article>
  );
}

export interface TimelineStep {
  key: string;
  label: string;
  state: 'done' | 'active' | 'todo';
  note?: string;
}

export function ProgressTimeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol className="timeline" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {steps.map((s) => (
        <li key={s.key} className="timeline__row" aria-current={s.state === 'active' ? 'step' : undefined}>
          <span className={`timeline__dot timeline__dot--${s.state}`}>{s.state === 'done' && <IconCheck width={12} height={12} />}</span>
          <span style={{ fontWeight: s.state === 'active' ? 700 : 400, color: s.state === 'todo' ? 'var(--ink-3)' : 'var(--ink)', flex: 1 }}>{s.label}</span>
          {s.note && <span className="t-meta num">{s.note}</span>}
        </li>
      ))}
    </ol>
  );
}

/**
 * 面板页面骨架：标题栏 56 高（返回 · 标题 · 数据标签 · 关闭）+ 滚动内容 + 可选底栏。
 * enter：页面进入方向（前进从右、返回从左）；切换同一功能内的子视图时，调用方给 PanelPage 换 key 并传方向。
 */
export function PanelPage({ title, onBack, tag, onClose, children, footer, bodyRef, enter }: { title: string; onBack?: () => void; tag?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; bodyRef?: React.Ref<HTMLDivElement>; enter?: PageEnter }) {
  const routeDir = usePageDirection();
  const returnToMenu = useContext(PanelMenuBack);
  const back = onBack ?? returnToMenu;
  const dir = enter ?? routeDir;
  return (
    <section className={`page page--${dir}`} aria-label={title}>
      <header className="page__header">
        <HeaderSnow />
        {back && (
          <IconButton label="返回" onClick={back}>
            <IconBack />
          </IconButton>
        )}
        <h1 className="page__title">{title}</h1>
        {tag}
        <IconButton label="关闭面板" onClick={onClose}>
          <IconClose />
        </IconButton>
      </header>
      <div className="page__body" ref={bodyRef}>{children}</div>
      {footer && <footer className="page__footer">{footer}</footer>}
    </section>
  );
}

/** 面板路由的进入方向：PanelApp 根据导航历史判断是前进还是返回。 */
/** forward / back：面板内前进、返回；from-left / from-right：面板刚出现，从桌宠所在一侧长出来。 */
export type PageEnter = 'forward' | 'back' | 'from-left' | 'from-right';
export const PageDirection = createContext<PageEnter>('forward');
export const PanelMenuBack = createContext<(() => void) | undefined>(undefined);
export const usePageDirection = () => useContext(PageDirection);
