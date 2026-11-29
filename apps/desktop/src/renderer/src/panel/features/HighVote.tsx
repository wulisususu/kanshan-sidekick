/**
 * 高赞猜猜猜（画板 12；接口规范 API-05）。
 * 作答前只渲染 QuestionPrompt（不含赞同数与答案），赞同数不进入 DOM、aria-label 或可访问性树。
 * 离线时使用本机已保存的题包；成绩只存本机。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { GamePack, OptionId } from '../../../../shared/api/types';
import { answer, currentQuestion, isFinished, isResumable, keyAction, next, recordLean, revealedAuthor, roundProgress, shouldSummarize, startGame, toPrompt, type GameState } from '../../../../shared/game/highVote';
import { bridge } from '../../lib/bridge';
import { clearHighVoteProgress, readHighVoteProgress, saveHighVoteProgress, type HighVoteProgress } from '../../lib/highvote-progress';
import { decorativeMotion } from '../../lib/appearance';
import { author, count, dateLabel, errorText, hhmm } from '../../lib/format';
import { Banner, Button, DataTag, PanelPage, StateView, Tag } from '../../design-system';
import { openUrl, usePanel } from '../store';
import type { PageProps } from '../types';

const PACK_KEY = 'kanshan.highvote.pack';

export function readCachedPack(): GamePack | null {
  try {
    return JSON.parse(localStorage.getItem(PACK_KEY) ?? 'null') as GamePack | null;
  } catch {
    return null;
  }
}

function useCountUp(target: number, run: boolean): number {
  const [v, setV] = useState(run ? 0 : target);
  useEffect(() => {
    if (!run) {
      setV(target);
      return;
    }
    const startAt = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - startAt) / COUNT_MS);
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, run]);
  return v;
}

/** DESIGN_SPEC 2.4 count：赞同数与条形对比从 0 滚到终值。 */
const COUNT_MS = 600;

/** 结果区里的一行赞同对比：数字和细条一起从 0 滚到终值。 */
function VoteRow({ id, n, max, right, animate }: { id: OptionId; n: number; max: number; right: boolean; animate: boolean }) {
  const v = useCountUp(n, animate);
  const [grown, setGrown] = useState(!animate);
  useEffect(() => {
    if (!animate) return;
    const raf = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(raf);
  }, [animate]);
  const width = max > 0 ? Math.max(3, Math.round((n / max) * 100)) : 3;
  return (
    <>
      <span className={right ? 'hv-cmp__id' : 'hv-cmp__id hv-cmp__id--muted'}>{id}</span>
      <span className={right ? 'hv-cmp__n num' : 'hv-cmp__n hv-cmp__n--muted num'}>{count(v)}</span>
      <span className="hv-cmp__bar" aria-hidden="true">
        <span className={right ? 'hv-cmp__fill hv-cmp__fill--right' : 'hv-cmp__fill'} style={{ width: grown ? `${width}%` : 0 }} />
      </span>
    </>
  );
}

function SnowflakeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none">
        <path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7" />
        <path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5" />
      </g>
    </svg>
  );
}

const ICE = ['#6f9ccc', '#8fb4da', '#5b88bd'];
const GLINTS: [number, number][] = [[-30, -54], [44, -30], [30, 44], [-52, 22]];

/**
 * 雪花绽放（设计稿 v0.3「雪花绽放」）：从点下的“选”按钮处向外弹出再飘落，总长约 900ms。
 * 猜对：12 片冰蓝雪花 + 橙色光环 + 光点；猜错：6 片淡蓝雪花、距离减半、无光环。
 * 冰蓝而不是纯白：纯白雪花落在白卡片上看不见。只放在按钮附近，不铺满面板；减少动态时不渲染。
 */
function SnowBurst({ x, y, right }: { x: number; y: number; right: boolean }) {
  const n = right ? 12 : 6;
  const flakes = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2 + (i % 2 ? 0.18 : -0.12);
    const d = right ? 62 + (i % 3) * 14 : 38 + (i % 2) * 10;
    return { dx: Math.round(Math.cos(a) * d), dy: Math.round(Math.sin(a) * d * 0.82), s: right ? 11 + (i % 4) * 2 : 9 + (i % 3) * 2, r: 60 + i * 23, delay: (i % 3) * 25, c: right ? ICE[i % 3] : '#a9b8cb' };
  });
  return (
    <div className="hv-burst" aria-hidden="true" style={{ left: x, top: y }}>
      {right && <span className="hv-burst__ring" />}
      {flakes.map((f, i) => (
        <svg key={i} className="hv-burst__flake" viewBox="0 0 24 24" style={{ width: f.s, height: f.s, animationDelay: `${f.delay}ms`, '--dx': `${f.dx}px`, '--dy': `${f.dy}px`, '--rot': `${f.r}deg` } as CSSProperties}>
          <g stroke={f.c} strokeWidth="2" strokeLinecap="round" fill="none">
            <path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7" />
            <path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5" />
          </g>
        </svg>
      ))}
      {right && GLINTS.map(([dx, dy], i) => <span key={i} className="hv-burst__glint" style={{ '--dx': `${dx}px`, '--dy': `${dy}px` } as CSSProperties} />)}
    </div>
  );
}

function Flame() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 2c1 3.5 5 5.5 5 10.5A5 5 0 0 1 7 12.5c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5.5 1-9z" />
    </svg>
  );
}

export function HighVote({ navigate, close, toast }: PageProps) {
  const prefs = usePanel((s) => s.prefs);
  const setPrefs = usePanel((s) => s.setPrefs);
  const motionOff = prefs.animation === 'off' || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  /** 装饰性反馈（雪花绽放、卡片轻晃、结果区升起）：设置“动画：正常”且系统没有要求减少动态时才有。 */
  const decor = decorativeMotion(prefs);
  /** 每次作答的对错，按 answered 序号记录（进度点着色用）。 */
  const results = useRef<boolean[]>([]);
  const [state, setState] = useState<GameState | null>(null);
  const [pack, setPack] = useState<GamePack | null>(null);
  const [pendingResume, setPendingResume] = useState<HighVoteProgress | null>(null);
  const [resumed, setResumed] = useState(false);
  const [mode, setMode] = useState<{ dataMode: 'live' | 'cache' | 'mock'; offline: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [empty, setEmpty] = useState(false);
  const [loadError, setLoadError] = useState<{ title: string; text: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [summary, setSummary] = useState(false);
  /** 作答前 / 后都可以展开阅读，展开不算作答（设计稿 v0.3）。 */
  const [expanded, setExpanded] = useState<Partial<Record<OptionId, boolean>>>({});
  /** 当前这一下的雪花绽放（key 用来让同一位置的下一次点击重新播放）。 */
  const [burst, setBurst] = useState<{ id: OptionId; key: number; x: number; y: number; right: boolean } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);

  const begin = useCallback(
    (nextPack: GamePack) => {
      clearHighVoteProgress();
      results.current = [];
      const s = startGame(nextPack, new Set(prefs.playedQuestionIds));
      if (s.skipped > 0) toast(`跳过了 ${s.skipped} 道数据不完整的题`);
      setEmpty(s.queue.length === 0);
      setPendingResume(null);
      setResumed(false);
      setSummary(false);
      setState(s);
    },
    [prefs.playedQuestionIds, toast],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setEmpty(false);
    setLoadError(null);
    void (async () => {
      const saved = readHighVoteProgress();
      const r = await bridge.api.highVotePack(20).catch(() => null);
      if (!alive) return;
      setLoading(false);
      const failed = r && !r.ok ? r : null;
      let current: GamePack | null = null;
      if (r?.ok) {
        current = r.data;
        setPack(current);
        if (current.questions.length > 0) {
          try {
            localStorage.setItem(PACK_KEY, JSON.stringify(current));
          } catch {
            /* 本机题包缓存失败不影响本局 */
          }
        }
        setMode({ dataMode: r.meta.dataMode, offline: false });
      } else {
        const cached = readCachedPack();
        if (cached && cached.questions.length > 0) {
          current = cached;
          setPack(cached);
          setMode({ dataMode: 'cache', offline: true });
        }
      }
      if (saved && isResumable(saved.state)) {
        setPendingResume(saved);
        if (!current) setMode({ dataMode: 'cache', offline: true });
        return;
      }
      if (!current) {
        const network = !failed || failed.error.code === 'NETWORK_ERROR';
        setLoadError({
          title: network ? '网络断开了' : '题包没取到',
          text: `${failed ? errorText(failed.error.code, failed.error.message) : '请求没有完成，请检查网络后重试。'} 本机也没有缓存题包。`,
        });
        return;
      }
      clearHighVoteProgress();
      begin(current);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey]);

  // 本轮进度 + 每题对错随状态落盘；结束或新开局时清除，历史最佳仍由 prefs 保存。
  useEffect(() => {
    if (!state) return;
    if (isResumable(state)) saveHighVoteProgress(state, results.current);
    else clearHighVoteProgress();
  }, [state]);

  const resumeGame = () => {
    if (!pendingResume) return;
    results.current = pendingResume.results.slice();
    setState(pendingResume.state);
    setSummary(shouldSummarize(pendingResume.state));
    setEmpty(false);
    setPendingResume(null);
    setResumed(true);
  };

  const restartGame = () => {
    const saved = pendingResume;
    clearHighVoteProgress();
    results.current = [];
    setPendingResume(null);
    setResumed(false);
    if (pack && pack.questions.length > 0) {
      begin(pack);
      return;
    }
    if (saved) {
      setState({ ...saved.state, index: 0, answered: 0, correct: 0, streak: 0, bestStreak: 0, reveal: null, preferences: {} });
      setSummary(false);
      setEmpty(false);
    } else setEmpty(true);
  };

  const q = state ? currentQuestion(state) : null;
  const prompt = useMemo(() => (q ? toPrompt(q) : null), [q]);

  const choose = useCallback(
    (opt: OptionId) => {
      if (!state || state.reveal || !q) return;
      const s = answer(state, opt);
      results.current[s.answered - 1] = s.reveal?.isCorrect ?? false;
      setState(s);
      const played = Array.from(new Set([...prefs.playedQuestionIds, q.id])).slice(-2000);
      const best = prefs.highVoteBest;
      void setPrefs({
        playedQuestionIds: played,
        highVoteBest: { bestStreak: Math.max(best.bestStreak, s.bestStreak), answered: best.answered + 1, correct: best.correct + (s.reveal?.isCorrect ? 1 : 0) },
      });
    },
    [state, q, prefs.playedQuestionIds, prefs.highVoteBest, setPrefs],
  );

  /** 点“选 A / 选 B”（或按键）：先记下雪花从哪里绽放，再作答。 */
  const pick = (opt: OptionId, button: HTMLElement | null) => {
    if (!state || state.reveal || !q) return;
    const wrap = button?.closest<HTMLElement>('[data-card]');
    if (button && wrap) {
      const b = button.getBoundingClientRect();
      const w = wrap.getBoundingClientRect();
      setBurst({ id: opt, key: Date.now(), x: Math.round(b.left + b.width / 2 - w.left), y: Math.round(b.top + b.height / 2 - w.top), right: opt === q.correctOptionId });
    }
    choose(opt);
  };

  // 雪花绽放播完就卸掉：飞出卡片的雪花（opacity 停在 0）留在页面里会把内容撑宽，宣纸浮层里会出现横向滚动
  useEffect(() => {
    if (!burst) return;
    const t = window.setTimeout(() => setBurst((b) => (b?.key === burst.key ? null : b)), 1100);
    return () => window.clearTimeout(t);
  }, [burst]);

  // 揭晓后把结果区滚进视野（雪花先在按钮处绽放，约 250ms 后再滚）；卡片仍留在上方可以回看。
  useEffect(() => {
    if (!state?.reveal) return;
    const t = window.setTimeout(() => sheetRef.current?.scrollIntoView({ block: 'nearest', behavior: motionOff ? 'auto' : 'smooth' }), motionOff ? 0 : 250);
    return () => window.clearTimeout(t);
  }, [state?.reveal, motionOff]);

  const goNext = () => {
    if (!state) return;
    const s = next(state);
    setExpanded({});
    setBurst(null);
    bodyRef.current?.scrollTo({ top: 0 });
    setState(s);
    if (shouldSummarize(s) || isFinished(s)) setSummary(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (summary || !state) return;
      const t = e.target as HTMLElement | null;
      const onControl = !!t?.closest?.('button, a, input, textarea, select, [role="radio"], [role="button"]');
      const act = keyAction({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, repeat: e.repeat, onControl }, !!state.reveal);
      if (act === 'A' || act === 'B') pick(act, document.querySelector<HTMLElement>(`[data-card="${act}"] .hv-pick`));
      else if (act === 'next') {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const tag = resumed && state
    ? <Tag tone="cache">继续上次 · 题包 {hhmm(state.capturedAt)}</Tag>
    : mode
      ? mode.offline
        ? <Tag tone="cache">离线 · 题包 {hhmm(state?.capturedAt)}</Tag>
        : <DataTag mode={mode.dataMode} at={state?.capturedAt} />
      : undefined;

  if (loading) {
    return (
      <PanelPage title="高赞猜猜猜" onBack={() => navigate('playground')} onClose={close}>
        <p className="t-meta">正在取题包…</p>
      </PanelPage>
    );
  }

  if (loadError) {
    return (
      <PanelPage title="高赞猜猜猜" onBack={() => navigate('playground')} onClose={close}>
        <StateView
          action="sleepy"
          title={loadError.title}
          text={loadError.text}
          actions={
            <>
              <Button variant="primary" onClick={() => setReloadKey((v) => v + 1)}>重试</Button>
              <Button onClick={() => navigate('playground')}>回游乐场</Button>
            </>
          }
        />
      </PanelPage>
    );
  }

  if (pendingResume) {
    const s = pendingResume.state;
    const best = Math.max(prefs.highVoteBest.bestStreak, s.bestStreak);
    return (
      <PanelPage title="高赞猜猜猜" onBack={() => navigate('playground')} onClose={close}>
        <div className="state">
          <p className="t-meta">上次挑战还没结束</p>
          <p className="t-display num" style={{ color: 'var(--play-text)' }}>{s.correct} / {s.answered}</p>
          <p className="muted" style={{ margin: 0 }}>当前连对 {s.streak} · 最长连对 {s.bestStreak} · 历史最佳 {best}</p>
          <p className="t-meta">{s.capturedAt ? `上次题包 ${dateLabel(s.capturedAt)} ${hhmm(s.capturedAt)}` : '上次题包'}</p>
          <p className="t-meta">继续会回到上次的答题位置；重新开始会使用当前题包从第一题开始。</p>
          <div className="state__actions">
            <Button variant="play" onClick={resumeGame}>继续上次挑战</Button>
            <Button onClick={restartGame}>重新开始</Button>
          </div>
        </div>
      </PanelPage>
    );
  }

  if (empty || !state) {
    return (
      <PanelPage title="高赞猜猜猜" onBack={() => navigate('playground')} onClose={close}>
        <StateView action="wander" title="今天还没有题包" text="题包每天生成一次。可以先去颠颠球。" actions={<Button onClick={() => navigate('playground')}>回游乐场</Button>} />
      </PanelPage>
    );
  }

  if (summary) {
    const finished = isFinished(state);
    return (
      <PanelPage title="高赞猜猜猜" onBack={() => navigate('playground')} onClose={close} tag={tag}>
        <div className="state">
          <p className="t-meta">{finished ? '这一轮结束了' : '本轮小结'}</p>
          <p className="t-display num" style={{ color: 'var(--play-text)' }}>{state.correct} / {state.answered}</p>
          <p className="muted" style={{ margin: 0 }}>最长连对 {state.bestStreak} · 历史最佳 {Math.max(prefs.highVoteBest.bestStreak, state.bestStreak)}</p>
          <p className="t-meta">高赞不等于正确，只是更多人认同。</p>
          <div className="state__actions">
            {!finished && <Button variant="play" onClick={() => setSummary(false)}>继续</Button>}
            <Button onClick={() => navigate('playground')}>回游乐场</Button>
          </div>
        </div>
      </PanelPage>
    );
  }

  if (!prompt || !q) return null;
  const r = state.reveal;
  const progress = roundProgress(state);
  const maxVotes = r ? Math.max(...r.options.map((o) => o.voteUpCount)) : 0;
  const lean = prefs.highVoteLeans[q.id] ?? null;
  const chooseLean = (id: OptionId) => void setPrefs({ highVoteLeans: recordLean(prefs.highVoteLeans, q.id, id) });

  return (
    <PanelPage
      title="高赞猜猜猜"
      onBack={() => navigate('playground')}
      onClose={close}
      tag={tag}
      bodyRef={bodyRef}
      footer={
        r ? (
          <>
            <span className="t-meta grow num">已答 {state.answered} · 对 {state.correct}</span>
            <Button onClick={() => setSummary(true)}>结束</Button>
            <Button variant="play" onClick={goNext}>下一题 →</Button>
          </>
        ) : (
          <span className="t-meta">先“展开完整摘录”读完，再点“选 A / 选 B”，也可以按键盘 A / B</span>
        )
      }
    >
      {mode?.offline && <Banner tone="warn">现在离线，用的是本机保存的题包；“看完整回答”联网后可用。</Banner>}
      <div className="hv-progress">
        <div className="hv-dots" role="img" aria-label={`本轮第 ${progress.position + 1} 题，共 ${progress.total} 题`}>
          {Array.from({ length: progress.total }, (_, i) => {
            const done = i < progress.done;
            const ok = done && results.current[progress.roundStart + i];
            const cls = done ? (ok ? 'hv-dot hv-dot--right' : 'hv-dot hv-dot--wrong') : i === progress.position ? 'hv-dot hv-dot--current' : 'hv-dot';
            return <span key={i} className={cls} />;
          })}
        </div>
        <span className="t-meta num">第 {progress.position + 1} / {progress.total} 题</span>
      </div>
      <div>
        <p className="t-meta">哪条回答的赞同更多？</p>
        <p className="t-heading" style={{ marginTop: 2 }}>{prompt.stem}</p>
      </div>

      {prompt.options.map((o) => {
        const full = r ? r.options.find((x) => x.optionId === o.optionId)! : null;
        const isOpen = !!expanded[o.optionId];
        const right = !!r && o.optionId === r.correct;
        const mine = !!r && o.optionId === r.chosen;
        const cls = ['hv-card', right && 'hv-card--right', mine && !right && 'hv-card--wrong', mine && !right && decor && 'option-card--shake', isOpen && !r && 'hv-card--open'].filter(Boolean).join(' ');
        // 揭晓后才亮出答主身份对照（作答前 prompt 里根本没有这两个字段，DOM 里也就不会有）
        const who = r ? revealedAuthor(r, o.optionId) : null;
        return (
          <div key={o.optionId} className="hv-card-wrap" data-card={o.optionId} style={{ zIndex: mine ? 2 : 1 }}>
            <article className={cls} aria-label={`回答 ${o.optionId}`}>
              <div className="row">
                <span className={`letter ${o.optionId === 'A' ? 'letter--a' : 'letter--b'}`}>{o.optionId}</span>
                <span className="grow" style={{ fontSize: 13, fontWeight: 700, color: o.authorName && !(r && !right) ? 'var(--ink)' : 'var(--ink-2)' }}>{author(o.authorName)}</span>
                {!r && <span className="hv-excerpt-tag">回答摘录</span>}
                {mine && <span className="t-meta">你选的</span>}
                {full && <span className={right ? 'hv-votes hv-votes--right num' : 'hv-votes num'}>{right ? `高赞 · ${count(full.voteUpCount)}` : count(full.voteUpCount)}</span>}
              </div>
              {who && (who.headline || who.createTime) && (
                <p className="hv-card__who">
                  {who.headline && <span className="hv-card__hl">{who.headline}</span>}
                  {who.createTime && <span className="num">回答于 {dateLabel(who.createTime)}</span>}
                </p>
              )}
              <p className={isOpen ? 'hv-card__text' : `hv-card__text ${r ? 'clamp-2' : 'clamp-3'}`} style={r && !right ? { color: 'var(--ink-2)' } : undefined}>{o.excerpt}</p>
              {!r && (
                <p className="hv-card__note">
                  题包摘录（最多 280 字）；作答后再打开知乎原文看完整回答{isOpen ? '' : '，现在打开会直接看到赞同数'}。
                </p>
              )}
              <div className="row">
                <button type="button" className="hv-more" aria-expanded={isOpen} onClick={() => setExpanded((m) => ({ ...m, [o.optionId]: !m[o.optionId] }))}>
                  {isOpen ? '收起摘录' : '展开完整摘录'}
                  <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" style={{ transform: isOpen ? 'rotate(180deg)' : undefined }}>
                    <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <span className="grow" />
                {!r ? (
                  <button type="button" className={`hv-pick hv-pick--${o.optionId.toLowerCase()}`} onClick={(e) => pick(o.optionId, e.currentTarget)}>
                    选 {o.optionId}
                  </button>
                ) : (
                  <>
                    <Button size="sm" variant="link" disabled={mode?.offline} onClick={() => full && openUrl(full.sourceUrl)}>
                      看完整回答 ↗
                    </Button>
                  </>
                )}
              </div>
            </article>
            {burst && burst.id === o.optionId && decor && <SnowBurst key={burst.key} x={burst.x} y={burst.y} right={burst.right} />}
          </div>
        );
      })}

      {r && (
        <section ref={sheetRef} className={decor ? 'hv-sheet hv-sheet--enter' : 'hv-sheet'} aria-label="本题结果">
          <svg className="hv-sheet__drift" viewBox="0 0 420 16" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 16V9C34 2 66 12 104 7S172 1 214 8S292 14 334 6S398 3 420 8V16Z" />
          </svg>
          <div className="hv-sheet__body">
            <div className="hv-verdict">
              <span className={r.isCorrect ? 'hv-verdict__icon hv-verdict__icon--right' : 'hv-verdict__icon'} aria-hidden="true">
                {r.isCorrect ? (
                  <svg width="18" height="18" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
                ) : (
                  <SnowflakeIcon />
                )}
              </span>
              <div className="grow">
                <div className="row">
                  <p className="hv-verdict__title">{r.isCorrect ? '猜对了！' : '差一点！'}</p>
                  <span className={r.isCorrect ? 'hv-verdict__pill hv-verdict__pill--hot num' : 'hv-verdict__pill'}>
                    <Flame />
                    {r.isCorrect ? `连对 ${state.streak}` : '连对中断'}
                  </span>
                </div>
                <p className="hv-verdict__sub">{r.isCorrect ? `高赞那条就是 ${r.correct}，你和多数人想到一块了。` : `这题大家更认同 ${r.correct}。换个角度，再猜一题。`}</p>
              </div>
            </div>

            <div className="hv-sheet__block">
              <p className="hv-sheet__label">赞同对比</p>
              <div className="hv-cmp">
                {r.options.map((o) => (
                  <VoteRow key={o.optionId} id={o.optionId} n={o.voteUpCount} max={maxVotes} right={o.optionId === r.correct} animate={!motionOff} />
                ))}
              </div>
            </div>

            <div className="hv-lean">
              <div className="row">
                <p className="hv-lean__q grow">抛开赞同数，你更认同哪条？</p>
                <div className="hv-lean__opts" role="radiogroup" aria-label="我更认同">
                  {(['A', 'B'] as OptionId[]).map((id) => (
                    <button key={id} type="button" role="radio" aria-checked={lean === id} className="hv-lean__opt" onClick={() => chooseLean(id)}>
                      {id}
                    </button>
                  ))}
                </div>
              </div>
              <p className="hv-lean__note">{lean ? `已记下你更认同 ${lean} · 只保存在这台电脑上，下次打开还在` : '选一下就会记住 · 只保存在这台电脑上，下次打开还在'}</p>
            </div>

            <div className="row">
              <p className="hv-sheet__hint grow">两条回答的完整内容在上面卡片里看（“看完整回答”）；想知道这个问题下大家都怎么说：</p>
              <button
                type="button"
                className="hv-sheet__cta"
                onClick={() => navigate('decision', { handoff: { question: q.stem.replace(/^［示意］/, ''), sourceContext: 'high-vote', questionId: q.questionId, url: `https://www.zhihu.com/question/${q.questionId}` } })}
              >
                看看大家在聊什么 →
              </button>
            </div>

            <p className="hv-sheet__foot">高赞不等于正确，只是更多人认同 · 题包抓取于 {hhmm(r.capturedAt)}</p>
          </div>
        </section>
      )}
    </PanelPage>
  );
}
