/**
 * 随手问（画板 08；接口规范 API-06/10/11/12）。
 * 关闭面板不停止生成；“停止生成”是唯一的取消入口；再次打开按 task_id 回到这次会话。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { checkQuestion, charLength, TEXT_LIMIT } from '../../../../shared/text/limit';
import { clipContextTitle, withAskContext } from '../../../../shared/text/ask-context';
import type { TaskView } from '../../../../shared/task/model';
import { isTerminal } from '../../../../shared/api/types';
import { bridge } from '../../lib/bridge';
import { loadDraft, saveDraft } from '../../lib/drafts';
import { dateLabel, errorText, hhmm } from '../../lib/format';
import { readQaMarker, writeQaMarker, type QaConvMarker } from '../../lib/qa-marker';
import { distinctAuthorCount } from '../../lib/sources';
import { MarkdownView } from '../../lib/MarkdownView';
import { sourcePeopleLine } from '../../../../shared/people';
import { Banner, Button, ConfirmDialog, IconButton, PanelPage, PersonMark, SourceCardView, StateView, Tag } from '../../design-system';
import { IconChevron, IconClose } from '../../design-system/icons';
import { openUrl, usePanel } from '../store';
import type { PageProps } from '../types';
import { TaskBanners } from './TaskBanners';
import type { CompanionNudge } from '../../../../shared/companion/types';
import { FavToggle } from './companion/FavToggle';
import { NudgeBar } from './companion/NudgeBar';
import { RecallCard } from './companion/RecallCard';

const MAX_HISTORY_CONVERSATIONS = 20;
const HISTORY_TITLE_CHARS = 40;

function clipTitle(question: string): string {
  const text = question.trim().replace(/\s+/g, ' ');
  const chars = Array.from(text);
  if (!chars.length) return '未命名问题';
  return chars.length > HISTORY_TITLE_CHARS ? `${chars.slice(0, HISTORY_TITLE_CHARS).join('')}…` : text;
}

/** 直答按大块推送，前端以打字机方式显现（每 40ms 2–4 字），可跳过。 */
function useTypewriter(full: string, instant: boolean): [string, () => void] {
  const [shown, setShown] = useState(instant ? full.length : 0);
  useEffect(() => {
    if (instant) {
      setShown(full.length);
      return;
    }
    if (shown >= full.length) return;
    const t = window.setTimeout(() => setShown((n) => Math.min(full.length, n + 3)), 40);
    return () => window.clearTimeout(t);
  }, [full, shown, instant]);
  return [full.slice(0, Math.min(shown, full.length)), () => setShown(full.length)];
}

function Turn({ task, now, instantText, onHandoff, onRetry, retryDisabled }: { task: TaskView; now: number; instantText: boolean; onHandoff: (q: string) => void; onRetry: () => Promise<void>; retryDisabled: boolean }) {
  const [text, skip] = useTypewriter(task.answer, instantText || isTerminal(task.status));
  const [openSources, setOpenSources] = useState<boolean | null>(null);
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);
  const answerFailed = task.answerStatus === 'failed';
  const sourcesFailed = task.sourceStatus === 'failed';
  const bothFailed = task.status === 'failed' && !task.answer && task.sources.length === 0;
  const typing = text.length < task.answer.length;
  // 回答没生成出来时来源就是主要内容，默认展开；用户手动点过以用户为准。
  const sourcesOpen = openSources ?? answerFailed;
  const cancel = () => void bridge.tasks.cancel(task.taskId);
  const retry = async () => {
    if (retryingRef.current || retryDisabled) return;
    retryingRef.current = true;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  };
  const authors = distinctAuthorCount(task.sources);
  const peopleLine = sourcePeopleLine(task.sources);
  // 来源卡上的头像：最多三位不同的知友（匿名的不重复计）。
  const faces = Array.from(new Set(task.sources.map((s) => s.authorName?.trim() || ''))).slice(0, 3);

  return (
    <div className="qa-turn" data-turn={task.taskId} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="q-bubble">{task.question}</div>
      <TaskBanners task={task} now={now} onCancel={cancel} noun="回答" />
      {bothFailed ? (
        <StateView action="sleepy" title={task.error?.code === 'NETWORK_ERROR' ? '网络断开了' : '这次没答上来'} text={`${errorText(task.error?.code, task.error?.message)} 问题还在，可以再试一次。`} />
      ) : (
        <>
          {task.answerProvider === 'general-model' && <Banner tone="warn">当前由通用模型基于知乎来源回答（直答额度不足或暂不可用）。</Banner>}
          {!answerFailed && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="ans-head">
                <p className="ans-head__title">看山的回答</p>
                <span className="ans-head__meta">{task.answerProvider === 'general-model' ? '通用模型 · AI 生成' : '知乎直答 · AI 生成'}</span>
                {task.status === 'cancelled' && <Tag>未完成</Tag>}
                {typing && (
                  <Button size="sm" variant="text" style={{ marginLeft: 'auto' }} onClick={skip}>
                    跳过动画
                  </Button>
                )}
              </div>
              {text ? <MarkdownView className="answer" text={text} /> : !isTerminal(task.status) ? <p className="t-meta">正在回答…</p> : null}
              {task.status === 'cancelled' && <p className="t-meta">已停止生成</p>}
            </div>
          )}
          {answerFailed && <Banner tone="err">回答没生成出来。下面是找到的知乎来源，可以直接看。</Banner>}
          {sourcesFailed && <Banner tone="warn">未获取可核验的知乎来源。上面的回答没有知乎原文支持，请谨慎参考。</Banner>}
          {task.sources.length > 0 && (
            // 排版稿 ③：知乎来源默认收成一行，不抢回答的视线；说明文字收进展开区。回答没生成出来时直接展开。
            <div className="src-panel">
              <button type="button" className="src-bar" aria-expanded={sourcesOpen} onClick={() => setOpenSources(!sourcesOpen)}>
                <span className="src-faces">
                  {faces.map((name, i) => (
                    <PersonMark key={`${name}-${i}`} name={name} size={22} />
                  ))}
                </span>
                <span className="src-bar__text">{peopleLine || `${task.sources.length} 条知乎来源`}</span>
                <span className="src-bar__act">
                  {sourcesOpen ? '收起' : '展开原文'}
                  <IconChevron width={15} height={15} />
                </span>
              </button>
              {sourcesOpen && (
                <div className="src-panel__body">
                  <p className="t-meta">
                    {task.sources.length} 条知乎来源{authors > 1 ? ' · 观点可能不同' : ''} · 摘录不是全文；回答正文里的链接不算可核验来源。
                  </p>
                  {task.sources.map((s) => (
                    <SourceCardView
                      key={s.url}
                      s={s}
                      onOpenUrl={openUrl}
                      extra={<FavToggle draft={{ title: s.title, url: s.url, summary: s.excerpt, authorName: s.authorName, likeCount: s.voteUpCount }} />}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
          {task.sourceStatus === 'pending' && !isTerminal(task.status) && task.sources.length === 0 && (
            <div className="src-bar src-bar--wait">
              <span className="spin-dot" aria-hidden="true" />
              <span className="src-bar__text">正在找知乎来源…</span>
            </div>
          )}
          {task.status === 'succeeded' && (
            <button type="button" className="handoff-link" onClick={() => onHandoff(task.question)}>
              还在纠结？让看山帮你拿主意
              <IconChevron width={14} height={14} />
            </button>
          )}
        </>
      )}
      {task.status === 'failed' && (
        <div className="row">
          <Button size="sm" variant="primary" disabled={retryDisabled || retrying} onClick={() => void retry()}>
            {retrying ? '正在重新回答…' : '重新回答'}
          </Button>
          <span className="t-meta">沿用这个问题和当前会话</span>
        </div>
      )}
    </div>
  );
}

export function QuickAsk({ intent, navigate, close }: PageProps) {
  const tasks = usePanel((s) => s.tasks);
  const now = usePanel((s) => s.now);
  const motion = usePanel((s) => s.prefs.animation);
  const companionOn = usePanel((s) => s.prefs.companion.enabled);
  const refreshTasks = usePanel((s) => s.refreshTasks);
  const entryMode = intent.qaIntent ?? (intent.taskId ? 'resume-conversation' : intent.prefill || intent.followUp ? 'new-topic' : 'follow-up-current');
  const [marker, setMarker] = useState<QaConvMarker>(() => {
    if (entryMode === 'new-topic') return { conversationId: null, startedAt: new Date().toISOString() };
    const stored = readQaMarker();
    if (entryMode === 'resume-conversation' && intent.conversationId) return { conversationId: intent.conversationId, startedAt: stored.startedAt };
    return stored;
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<{ code: string; message: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  /**
   * 排版稿 ③ 视口锚定：发出新问题（或打开一段对话）后，把那一轮的提问滚到顶部，之后流式输出不再把视口拽到底部。
   * anchor：等待锚定的那一轮（taskId，或 'last' 表示最后一轮）；内容还不够高时先滚到底，等长高了继续，直到提问到顶。
   * follow：只有用户自己滚到底部时才恢复“跟着最新内容走”。programmatic：区分自己触发的滚动和用户的滚动。
   */
  const anchor = useRef<string | null>('last');
  const follow = useRef(false);
  const programmatic = useRef(false);
  const [moreBelow, setMoreBelow] = useState(false);
  /** 从报告页「继续追问」带进来的话题：显示成输入区上方的「接续自」小条，发送时才接到问题前面。 */
  const [askCtx, setAskCtx] = useState<string | null>(intent.askContext?.title ?? null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** 从桌宠主动气泡进来：这次推荐的上下文（种子收藏 + 延伸回答），显示成输入区上方的参考条。 */
  const [nudge, setNudge] = useState<CompanionNudge | null>(null);

  // 主动气泡「聊聊这个」：取回推荐上下文，预填开场句（A3：只预填，用户点发送或改两字再发）
  useEffect(() => {
    if (!intent.nudgeId) {
      setNudge(null);
      return;
    }
    let alive = true;
    void bridge.companion.nudge(intent.nudgeId).then((n) => {
      if (!alive) return;
      setNudge(n);
      if (n) {
        setInput(n.suggestedPrompt);
        inputRef.current?.focus();
      }
    });
    return () => {
      alive = false;
    };
  }, [intent.nonce, intent.nudgeId]);

  // 拖放 / 划词预填：不自动发送（A3）
  useEffect(() => {
    setAskCtx(intent.askContext?.title ?? null);
    if (intent.prefill) {
      setInput(intent.prefill.text);
      setNotice(intent.prefill.exceedsLimit ? `原文 ${intent.prefill.originalLength} 字，已只保留前 ${TEXT_LIMIT} 字。检查后再发送。` : null);
    } else if (intent.followUp) setInput(intent.followUp);
    inputRef.current?.focus();
  }, [intent.nonce, intent.prefill, intent.followUp, intent.askContext]);

  // 跨功能带入的问题默认新话题，不继承随手问当前会话；显式恢复/继续时才沿用。
  useEffect(() => {
    if (entryMode === 'new-topic') {
      const m = { conversationId: null, startedAt: new Date().toISOString() };
      setMarker(m);
      writeQaMarker(m);
      setSubmitError(null);
    } else if (entryMode === 'resume-conversation' && intent.conversationId) {
      const m = { conversationId: intent.conversationId, startedAt: readQaMarker().startedAt };
      setMarker(m);
      writeQaMarker(m);
      setSubmitError(null);
    }
    // 只在进入意图变化时处理，不跟随后续发送变化的 marker
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent.nonce]);

  // task_id 恢复：任务属于哪个会话就恢复哪个会话（tasks 可能晚到）。
  useEffect(() => {
    if (entryMode !== 'resume-conversation' || intent.conversationId || !intent.taskId) return;
    const task = tasks[intent.taskId];
    if (!task?.conversationId || task.conversationId === marker.conversationId) return;
    const m = { conversationId: task.conversationId, startedAt: marker.startedAt };
    setMarker(m);
    writeQaMarker(m);
  }, [entryMode, intent.taskId, intent.conversationId, tasks, marker.conversationId, marker.startedAt]);

  // 草稿（P1 连续性）：没有显式带入时恢复上次未发送的问题；输入防抖保存，发送成功清空输入即自动清除。
  useEffect(() => {
    if (intent.prefill || intent.followUp || intent.nudgeId) return;
    void loadDraft<string>('quick-ask', (v) => (typeof v === 'string' ? v : null)).then((s) => {
      if (s) setInput((cur) => (cur ? cur : s));
    });
    // 只在挂载时恢复一次；显式带入（prefill/followUp）优先于旧草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    saveDraft('quick-ask', JSON.stringify(input));
  }, [input]);

  // 按 task_id 恢复：当前会话的所有任务
  const turns = useMemo(() => {
    const list = Object.values(tasks).filter((t) => t.kind === 'ask');
    const ofConv = marker.conversationId ? list.filter((t) => t.conversationId === marker.conversationId) : list.filter((t) => t.createdAt > marker.startedAt && intent.taskId === t.taskId);
    return ofConv.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [tasks, marker, intent.taskId]);
  const active = turns.find((t) => !isTerminal(t.status)) ?? null;

  const conversations = useMemo(() => {
    const groups = new Map<string, TaskView[]>();
    for (const task of Object.values(tasks)) {
      if (task.kind !== 'ask' || !task.conversationId || task.status === 'cancelled') continue;
      const list = groups.get(task.conversationId) ?? [];
      list.push(task);
      groups.set(task.conversationId, list);
    }
    return [...groups.entries()]
      .map(([id, list]) => {
        const sorted = list.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const last = sorted[sorted.length - 1];
        return {
          id,
          question: sorted[0]?.question ?? '',
          at: last?.createdAt ?? '',
          count: sorted.length,
          active: sorted.some((t) => !isTerminal(t.status)),
        };
      })
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, MAX_HISTORY_CONVERSATIONS);
  }, [tasks]);

  const scrollBodyTo = (top: number, smooth = false) => {
    const el = bodyRef.current;
    if (!el) return;
    const target = Math.max(0, Math.min(top, el.scrollHeight - el.clientHeight));
    if (Math.abs(el.scrollTop - target) < 1) return;
    programmatic.current = true;
    el.scrollTo({ top: target, behavior: smooth && motion !== 'off' ? 'smooth' : 'auto' });
  };

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    if (anchor.current) {
      const nodes = el.querySelectorAll<HTMLElement>('[data-turn]');
      const target = anchor.current === 'last' ? nodes[nodes.length - 1] : Array.from(nodes).find((n) => n.dataset.turn === anchor.current);
      if (target) {
        const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 8;
        scrollBodyTo(top);
        follow.current = false;
        // 提问已经能滚到顶部：锚定完成；否则内容还不够高，下次渲染接着滚。
        if (top <= el.scrollHeight - el.clientHeight + 1) anchor.current = null;
      }
    } else if (follow.current) {
      scrollBodyTo(el.scrollHeight);
    }
    setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 40);
  });

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onScroll = () => {
      if (programmatic.current) programmatic.current = false;
      else {
        anchor.current = null;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }
      setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 40);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  const jumpToLatest = () => {
    const el = bodyRef.current;
    if (!el) return;
    anchor.current = null;
    follow.current = true;
    scrollBodyTo(el.scrollHeight, true);
  };

  useEffect(() => {
    if (!historyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setHistoryOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [historyOpen]);

  // 同步互斥锁：连按 Enter / 双击发送时 React 状态还没提交，只有 ref 能在同一事件循环里挡住重入。
  const sendingRef = useRef(false);
  const send = async () => {
    if (sendingRef.current) return;
    const check = checkQuestion(input);
    if (!check.ok) {
      setInputError(check.reason === 'too-short' ? '问题至少 4 个字' : check.reason === 'too-long' ? `最多 ${TEXT_LIMIT} 字` : '先写下你的问题');
      return;
    }
    sendingRef.current = true;
    setInputError(null);
    setSubmitError(null);
    setSending(true);
    try {
      const r = await bridge.tasks.ask({ question: withAskContext(check.question, askCtx), conversationId: marker.conversationId, sourceContext: intent.prefill ? 'pet' : 'panel' });
      if (!r.ok) {
        setSubmitError({ code: r.error.code, message: errorText(r.error.code, r.error.message) });
        return;
      }
      const m = { conversationId: r.data.conversationId, startedAt: marker.startedAt };
      setMarker(m);
      writeQaMarker(m);
      setInput('');
      setNotice(null);
      // 话题已经接进这段对话了，之后的追问不用再带
      setAskCtx(null);
      setNudge(null);
      anchor.current = r.data.taskId;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const retryingRef = useRef(false);
  const retryQuestion = async (question: string, conversationId: string | null) => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setSubmitError(null);
    try {
      const r = await bridge.tasks.ask({ question, conversationId: conversationId ?? marker.conversationId, sourceContext: 'panel' });
      if (!r.ok) {
        setSubmitError({ code: r.error.code, message: errorText(r.error.code, r.error.message) });
        return;
      }
      const m = { conversationId: r.data.conversationId, startedAt: marker.startedAt };
      setMarker(m);
      writeQaMarker(m);
      anchor.current = r.data.taskId;
    } finally {
      retryingRef.current = false;
    }
  };

  const newConversation = () => {
    const m = { conversationId: null, startedAt: new Date().toISOString() };
    setMarker(m);
    writeQaMarker(m);
    setSubmitError(null);
    inputRef.current?.focus();
  };

  const openConversation = (conversationId: string) => {
    const m = { conversationId, startedAt: marker.startedAt };
    setMarker(m);
    writeQaMarker(m);
    setSubmitError(null);
    setHistoryOpen(false);
    anchor.current = 'last';
    inputRef.current?.focus();
  };

  const removeConversation = async (conversationId: string) => {
    await bridge.qaHistory.remove(conversationId);
    await refreshTasks();
    if (marker.conversationId === conversationId) newConversation();
  };

  const n = charLength(input);
  const footer = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
      {active ? (
        <div className="row">
          <span className="t-meta grow">关闭面板也会继续回答</span>
          <Button onClick={() => void bridge.tasks.cancel(active.taskId)}>停止生成</Button>
        </div>
      ) : (
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {nudge && (
              <NudgeBar
                nudge={nudge}
                onClose={() => setNudge(null)}
                onDecide={() => navigate('decision', { prefill: { text: nudge.seed.title, originalLength: charLength(nudge.seed.title), exceedsLimit: false } })}
              />
            )}
            {askCtx && (
              <div className="ask-ctx">
                <span className="ask-ctx__text" title={askCtx}>接续自 ·《{clipContextTitle(askCtx)}》</span>
                <button type="button" className="ask-ctx__x" aria-label="不接续这个话题" onClick={() => setAskCtx(null)}>
                  <IconClose width={12} height={12} />
                </button>
              </div>
            )}
            <textarea
              ref={inputRef}
              className="textarea"
              rows={2}
              value={input}
              placeholder={askCtx ? '接着这个话题，想问什么？' : turns.length ? '继续追问' : '想问点什么？也可以把文字拖到看山身上'}
              aria-label={turns.length ? '继续追问' : '输入问题'}
              aria-invalid={!!inputError}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div className="row">
              {inputError ? <span className="field__error grow">{inputError}</span> : <span className="t-meta grow">Enter 发送 · Shift+Enter 换行</span>}
              <span className="t-meta num" style={{ color: n > TEXT_LIMIT ? 'var(--err)' : undefined }}>{n}/{TEXT_LIMIT}</span>
            </div>
          </div>
          <Button variant="primary" disabled={sending || n === 0} onClick={() => void send()}>
            发送
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <PanelPage
      title="随手问"
      onClose={close}
      tag={
        <div className="row" style={{ gap: 2 }}>
          <Button size="sm" variant="text" onClick={() => navigate('favorites')}>收藏</Button>
          <Button size="sm" variant="text" onClick={() => setHistoryOpen(true)}>最近</Button>
          {turns.length > 0 && !active && (
            <Button size="sm" variant="text" onClick={newConversation}>新问题</Button>
          )}
        </div>
      }
      footer={footer}
      bodyRef={bodyRef}
    >
      <div style={{ display: 'contents' }}>
        {notice && <Banner tone="warn">{notice}</Banner>}
        {turns.length === 0 && !submitError && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8 }}>
            <p className="t-title">想知道点什么？</p>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>看山用知乎直答快速回答，并单独找来知乎上的真实回答作为来源。</p>
          </div>
        )}
        {turns.length === 0 && !submitError && companionOn && !nudge && (
          <RecallCard
            onOpenAll={() => navigate('favorites')}
            onChat={(prompt, title) => {
              setInput(prompt);
              setAskCtx(title);
              inputRef.current?.focus();
            }}
          />
        )}
        {turns.map((t) => (
          <Turn
            key={t.taskId}
            task={t}
            now={now}
            instantText={motion === 'off'}
            onHandoff={(q) => navigate('decision', { prefill: { text: q, originalLength: charLength(q), exceedsLimit: false } })}
            onRetry={() => retryQuestion(t.question, t.conversationId)}
            retryDisabled={!!active || sending}
          />
        ))}
        {submitError &&
          (submitError.code === 'NETWORK_ERROR' ? (
            <StateView
              action="sleepy"
              title="网络断开了"
              text={<>问题还在，联网后点重试就行。<br />等待的时候可以去颠颠球。</>}
              actions={
                <>
                  <Button variant="primary" onClick={() => void send()}>重试</Button>
                  <Button onClick={() => navigate('playground')}>去游乐场</Button>
                </>
              }
            />
          ) : (
            <Banner tone={submitError.code === 'QUOTA_EXHAUSTED' ? 'warn' : 'err'}>{submitError.message}</Banner>
          ))}
      </div>
      {moreBelow && active && (
        <button type="button" className="more-below" onClick={jumpToLatest}>
          回答还在写，在下面
          <IconChevron width={14} height={14} />
        </button>
      )}

      {historyOpen && (
        <>
          <div className="dialog-scrim" style={{ background: 'rgba(22,24,29,.16)' }} onClick={() => setHistoryOpen(false)} />
          <div className="drawer" role="dialog" aria-label="最近记录">
            <div className="drawer__body">
              <div className="row">
                <p className="t-heading grow" style={{ margin: 0 }}>最近记录</p>
                <IconButton label="关闭最近记录" onClick={() => setHistoryOpen(false)}>
                  <IconClose />
                </IconButton>
              </div>
              {conversations.length === 0 ? (
                <p className="t-meta">还没有历史对话</p>
              ) : (
                conversations.map((c) => {
                  const title = clipTitle(c.question);
                  const current = c.id === marker.conversationId;
                  return (
                    <div key={c.id} className={`hist-item${current ? ' hist-item--current' : ''}`}>
                      <button
                        type="button"
                        className="hist-item__main"
                        aria-label={`打开对话：${title}`}
                        aria-current={current ? 'true' : undefined}
                        onClick={() => openConversation(c.id)}
                      >
                        <span className="hist-item__title">{title}</span>
                        <span className="hist-item__meta">{c.count} 轮 · {dateLabel(c.at)} {hhmm(c.at)}</span>
                      </button>
                      <Button
                        size="sm"
                        variant="text"
                        disabled={c.active}
                        title={c.active ? '正在回答，结束后可删除' : undefined}
                        aria-label={`删除对话：${title}`}
                        onClick={() => setConfirmDelete(c.id)}
                      >
                        删除
                      </Button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="删除这段对话？"
          body="删除后无法恢复。"
          confirmLabel="删除"
          danger
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            const id = confirmDelete;
            setConfirmDelete(null);
            void removeConversation(id);
          }}
        />
      )}
    </PanelPage>
  );
}
