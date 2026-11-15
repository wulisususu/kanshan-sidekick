/**
 * 高赞猜猜猜（画板 12；接口规范 API-05）。
 * 作答前只渲染 QuestionPrompt（不含赞同数与答案），赞同数不进入 DOM、aria-label 或可访问性树。
 * 离线时使用本机已保存的题包；成绩只存本机。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GamePack, OptionId } from '../../../../shared/api/types';
import { answer, currentQuestion, isFinished, next, roundProgress, shouldSummarize, startGame, toPrompt, type GameState } from '../../../../shared/game/highVote';
import { bridge } from '../../lib/bridge';
import { author, count, dateLabel, hhmm } from '../../lib/format';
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

function Votes({ n, max, right, animate }: { n: number; max: number; right: boolean; animate: boolean }) {
  const v = useCountUp(n, animate);
  const [grown, setGrown] = useState(!animate);
  useEffect(() => {
    if (!animate) return;
    const raf = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(raf);
  }, [animate]);
  const width = max > 0 ? Math.max(3, Math.round((n / max) * 100)) : 3;
  return (
    <div className="vote-row">
      <span className={right ? 'votes votes--right num' : 'votes num'}>赞同 {count(v)}</span>
      <span className="vote-bar" aria-hidden="true">
        <span className={right ? 'vote-bar__fill vote-bar__fill--right' : 'vote-bar__fill'} style={{ width: grown ? `${width}%` : 0 }} />
      </span>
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
  /** 每次作答的对错，按 answered 序号记录（进度点着色用）。 */
  const results = useRef<boolean[]>([]);
  const [state, setState] = useState<GameState | null>(null);
  const [mode, setMode] = useState<{ dataMode: 'live' | 'cache' | 'mock'; offline: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [empty, setEmpty] = useState(false);
  const [summary, setSummary] = useState(false);
  const [lean, setLean] = useState<OptionId | null>(null);

  const begin = useCallback(
    (pack: GamePack) => {
      const s = startGame(pack, new Set(prefs.playedQuestionIds));
      if (s.skipped > 0) toast(`跳过了 ${s.skipped} 道数据不完整的题`);
      setEmpty(s.queue.length === 0);
      setState(s);
      setSummary(false);
    },
    [prefs.playedQuestionIds, toast],
  );

  useEffect(() => {
    void (async () => {
      const r = await bridge.api.highVotePack(20);
      setLoading(false);
      if (r.ok) {
        if (r.data.questions.length > 0) {
          try {
            localStorage.setItem(PACK_KEY, JSON.stringify(r.data));
          } catch {
            /* 本机题包缓存失败不影响本局 */
          }
        }
        setMode({ dataMode: r.meta.dataMode, offline: false });
        begin(r.data);
        return;
      }
      const cached = readCachedPack();
      if (cached && cached.questions.length > 0) {
        setMode({ dataMode: 'cache', offline: true });
        begin(cached);
      } else setEmpty(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const q = state ? currentQuestion(state) : null;
  const prompt = useMemo(() => (q ? toPrompt(q) : null), [q]);

  const choose = useCallback(
    (opt: OptionId) => {
      if (!state || state.reveal || !q) return;
      const s = answer(state, opt);
      results.current[s.answered - 1] = s.reveal?.isCorrect ?? false;
      setState(s);
      setLean(null);
      const played = Array.from(new Set([...prefs.playedQuestionIds, q.id])).slice(-2000);
      const best = prefs.highVoteBest;
      void setPrefs({
        playedQuestionIds: played,
        highVoteBest: { bestStreak: Math.max(best.bestStreak, s.bestStreak), answered: best.answered + 1, correct: best.correct + (s.reveal?.isCorrect ? 1 : 0) },
      });
    },
    [state, q, prefs.playedQuestionIds, prefs.highVoteBest, setPrefs],
  );

  const goNext = () => {
    if (!state) return;
    const s = next(state);
    setState(s);
    if (shouldSummarize(s) || isFinished(s)) setSummary(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (summary || !state) return;
      const k = e.key.toUpperCase();
      if (!state.reveal && (k === 'A' || k === 'B')) choose(k);
      else if (state.reveal && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const tag = mode ? (mode.offline ? <Tag tone="cache">离线 · 题包 {hhmm(state?.capturedAt)}</Tag> : <DataTag mode={mode.dataMode} at={state?.capturedAt} />) : undefined;

  if (loading) {
    return (
      <PanelPage title="高赞猜猜猜" onBack={() => navigate('playground')} onClose={close}>
        <p className="t-meta">正在取题包…</p>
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

  return (
    <PanelPage
      title="高赞猜猜猜"
      onBack={() => navigate('playground')}
      onClose={close}
      tag={tag}
      footer={
        r ? (
          <>
            <span className="t-meta grow num">已答 {state.answered} · 连对 {state.streak}</span>
            <Button onClick={() => setSummary(true)}>结束</Button>
            <Button variant="play" onClick={goNext}>下一题</Button>
          </>
        ) : (
          <span className="t-meta">点卡片或按 A / B 作答</span>
        )
      }
    >
      {mode?.offline && <Banner tone="warn">现在离线，用的是本机保存的题包；“原文”联网后可用。</Banner>}
      <div className="hv-progress">
        <div className="hv-dots" role="img" aria-label={`本轮第 ${progress.position + 1} 题，共 ${progress.total} 题`}>
          {Array.from({ length: progress.total }, (_, i) => {
            const done = i < progress.done;
            const ok = done && results.current[progress.roundStart + i];
            const cls = done ? (ok ? 'hv-dot hv-dot--right' : 'hv-dot hv-dot--wrong') : i === progress.position ? 'hv-dot hv-dot--current' : 'hv-dot';
            return <span key={i} className={cls} />;
          })}
        </div>
        {state.streak >= 2 && (
          <span key={state.streak} className="hv-streak num">
            <Flame />
            连对 {state.streak}
          </span>
        )}
      </div>
      <div>
        <p className="t-meta">第 {progress.position + 1} / {progress.total} 题 · 哪条回答的赞同更多？</p>
        <p className="t-heading" style={{ marginTop: 2 }}>{prompt.stem}</p>
      </div>
      {prompt.options.map((o) => {
        const full = r ? r.options.find((x) => x.optionId === o.optionId)! : null;
        const shake = r && o.optionId === r.chosen && !r.isCorrect;
        const cls = r ? (o.optionId === r.correct ? 'option-card option-card--right' : shake ? 'option-card option-card--wrong option-card--shake' : 'option-card option-card--wrong') : 'option-card';
        return (
          <button key={o.optionId} type="button" className={cls} disabled={!!r} onClick={() => choose(o.optionId)} aria-label={`选择 ${o.optionId}`}>
            <div className="row">
              <span className={`letter ${o.optionId === 'A' ? 'letter--a' : 'letter--b'}`}>{o.optionId}</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: o.authorName ? 'var(--ink)' : 'var(--ink-2)' }}>{author(o.authorName)}</span>
              {r && o.optionId === r.chosen && <Tag tone={r.isCorrect ? 'live' : undefined}>{r.isCorrect ? '猜对了' : '你的选择'}</Tag>}
            </div>
            <p className={r ? '' : 'clamp-3'} style={{ margin: 0, fontSize: 13.5, lineHeight: '22px' }}>{o.excerpt}</p>
            {full && (
              <div className="row row--wrap" style={{ alignItems: 'baseline' }}>
                <Votes n={full.voteUpCount} max={maxVotes} right={o.optionId === r!.correct} animate={!motionOff} />
                <span className="t-meta">回答于 {dateLabel(full.createTime)}</span>
              </div>
            )}
          </button>
        );
      })}
      {r && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{r.isCorrect ? '猜对了！' : '差一点！'} 高赞不等于正确，只是更多人认同。题包抓取于 {hhmm(r.capturedAt)}。</p>
          <div className="row row--wrap">
            <span className="t-meta">我更认同：</span>
            {(['A', 'B'] as OptionId[]).map((id) => (
              <button key={id} type="button" className="chip" aria-pressed={lean === id} onClick={() => setLean(id)}>{id}</button>
            ))}
            <span className="t-meta">只存本机</span>
          </div>
          <div className="row row--wrap">
            {r.options.map((o) => (
              <Button key={o.optionId} size="sm" variant="link" disabled={mode?.offline} onClick={() => openUrl(o.sourceUrl)}>
                {o.optionId} 原文
              </Button>
            ))}
            <Button size="sm" variant="text" onClick={() => navigate('decision', { handoff: { question: q.stem.replace(/^［示意］/, ''), sourceContext: 'high-vote', questionId: q.questionId, url: `https://www.zhihu.com/question/${q.questionId}` } })}>
              带入帮我拿主意
            </Button>
          </div>
        </div>
      )}
    </PanelPage>
  );
}
