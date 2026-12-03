/**
 * 帮我拿主意（画板 09；接口规范 API-07/08/09/10/11/12）。
 * 证据先行；关闭面板、隐藏窗口、断线都不取消任务；只有“取消分析”会。
 */
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { Claim, DecisionDepth, DecisionFollowUp, DecisionPlan, DecisionReport, DecisionSourceContext, SearchAngle, SourceRef, ZhihuEvidence } from '../../../../shared/api/types';
import { isTerminal } from '../../../../shared/api/types';
import { checkQuestion, charLength, TEXT_LIMIT } from '../../../../shared/text/limit';
import { evidenceDataTag, type TaskView } from '../../../../shared/task/model';
import { lateDecisionTask } from '../../../../shared/decision/resume';
import { summaryBadge } from '../../../../shared/decision/summary';
import { followUpCopy, readFollowUp, readFollowUpLink, saveFollowUpLink, searchQuestion } from '../../../../shared/decision/follow-up';
import { COMPACT_EVIDENCE, deltaText, FULL_EVIDENCE, riskTotal } from '../../../../shared/decision/delta';
import { decisionTitle, isBrowseContext, zhihuBackLink } from '../../../../shared/decision/source';
import { evidencePeople, reportMetaLine } from '../../../../shared/people';
import { bridge } from '../../lib/bridge';
import { clearDraft, loadDraft, saveDraft, saveDraftNow } from '../../lib/drafts';
import { author, errorText, hhmm } from '../../lib/format';
import {
  Banner,
  Button,
  DataTag,
  EvidenceCard,
  EvidenceRef,
  PanelPage,
  PersonMark,
  PersonRef,
  ProgressTimeline,
  Segmented,
  StateView,
  type TimelineStep,
} from '../../design-system';
import { IconCheck, IconChevron, IconClose, IconExternal } from '../../design-system/icons';
import { latestTask, openUrl, usePanel } from '../store';
import type { PageProps } from '../types';
import { FavToggle } from './companion/FavToggle';
import type { ZhihuEvidence as EvidenceForFav } from '../../../../shared/api/types';

/** 证据卡收进看山本地收藏：标题用所在问题，摘录当摘要。 */
const evidenceDraft = (e: EvidenceForFav) => ({
  title: e.questionTitle?.trim() || `${e.authorName?.trim() || '知友'}的回答`,
  url: e.url,
  summary: e.excerpt,
  authorName: e.authorName,
  likeCount: e.voteUpCount,
  commentCount: e.commentCount,
  contentType: e.sourceType === 'article' ? ('article' as const) : ('answer' as const),
});
import { TaskBanners } from './TaskBanners';

type View = { kind: 'input' } | { kind: 'plan'; plan: DecisionPlan; angles: SearchAngle[] } | { kind: 'task'; taskId: string };

interface Origin {
  sourceContext: DecisionSourceContext;
  sourceRef: SourceRef | null;
}

const PREF_KEY = (taskId: string) => `kanshan.decision.lean.${taskId}`;
const PENDING_KEY = 'decision-pending';
const SOURCE_CONTEXTS: DecisionSourceContext[] = ['panel', 'pet', 'hot-topic', 'high-vote'];

interface PendingQuestion {
  question: string;
  origin: Origin;
}

function isPending(v: unknown): v is PendingQuestion {
  if (!v || typeof v !== 'object') return false;
  const p = v as { question?: unknown; origin?: unknown };
  if (typeof p.question !== 'string' || !p.question.trim()) return false;
  const o = p.origin as { sourceContext?: unknown; sourceRef?: unknown } | null;
  if (!o || !SOURCE_CONTEXTS.includes(o.sourceContext as DecisionSourceContext)) return false;
  if (o.sourceRef !== null) {
    if (!o.sourceRef || typeof o.sourceRef !== 'object') return false;
    const r = o.sourceRef as { questionId?: unknown; url?: unknown };
    if (r.questionId !== undefined && r.questionId !== null && typeof r.questionId !== 'string') return false;
    if (r.url !== undefined && r.url !== null && typeof r.url !== 'string') return false;
  }
  return true;
}

/** 每个分歧独立保存“我更认同”的选择；旧版单字符串不迁移。 */
function readLeans(taskId: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(PREF_KEY(taskId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  } catch {
    return {};
  }
}

/** 本机存储（读写失败不影响主流程）。 */
const storage = {
  getItem: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* 只保存在本机，失败不影响 */
    }
  },
};

/** 正在从某份报告的跟进动作出发补一轮（补充条件 / 补查子问题）。 */
interface FollowFrom {
  fromTaskId: string;
  fu: DecisionFollowUp;
}

/** 用户已经看过或关掉过提示的决策任务（面板存活期间）：晚到的任务看过一次就不再自动切过去。 */
const seenTasks = new Set<string>();

export function Decision({ intent, navigate, close, toast }: PageProps) {
  const tasks = usePanel((s) => s.tasks);
  const now = usePanel((s) => s.now);
  const [view, setView] = useState<View>({ kind: 'input' });
  const [question, setQuestion] = useState('');
  const [origin, setOrigin] = useState<Origin>({ sourceContext: 'panel', sourceRef: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** 晚到的进行中任务（重启恢复）：用户已经在输入时不打断，只提示。 */
  const [offer, setOffer] = useState<string | null>(null);
  /** 分析进行中时新带入的问题；独立于输入草稿，等当前任务结束后可继续。 */
  const [pending, setPending] = useState<PendingQuestion | null>(null);
  /** 从报告的跟进动作出发：输入 / 计划页显示要补什么，并能回到原报告；新一轮受理后记下它从哪份报告来。 */
  const [follow, setFollow] = useState<FollowFrom | null>(null);
  /** 本次进入页面后用户是否动过（输入、生成计划、从任务页退出）。 */
  const touched = useRef(false);
  /** 本次进入页面后用户关掉过提示 / 刚从里面退出来的任务，不再自动切过去。 */
  const dismissed = useRef(new Set<string>());
  const leaveTask = () => {
    touched.current = true;
    if (view.kind === 'task') dismissed.current.add(view.taskId);
  };
  const rememberPending = (p: PendingQuestion) => {
    setPending(p);
    saveDraftNow(PENDING_KEY, JSON.stringify(p));
  };
  const forgetPending = () => {
    setPending(null);
    clearDraft(PENDING_KEY);
  };
  useEffect(() => {
    if (view.kind === 'task') seenTasks.add(view.taskId);
  }, [view]);

  // 同步互斥锁：连按 Enter / 双击时 React 状态还没提交，只有 ref 能在同一事件循环里挡住重入。
  const busyRef = useRef(false);
  const makePlan = async (q: string, o: Origin): Promise<boolean> => {
    if (busyRef.current) return false;
    touched.current = true;
    const check = checkQuestion(q);
    if (!check.ok) {
      setError(check.reason === 'too-short' ? '先写下你的问题，至少 4 个字' : check.reason === 'too-long' ? `最多 ${TEXT_LIMIT} 字` : '先写下你的问题，至少 4 个字');
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await bridge.api.plan({ question: check.question, sourceContext: o.sourceContext, sourceRef: o.sourceRef });
      if (!r.ok) {
        setError(errorText(r.error.code, r.error.message));
        return false;
      }
      setView({ kind: 'plan', plan: r.data, angles: r.data.angles.slice(0, 3) });
      return true;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // 进入页面：按 task_id 恢复；同一时间只允许一个决策任务
  useEffect(() => {
    touched.current = !!(intent.prefill || intent.handoff);
    dismissed.current = new Set();
    setOffer(null);
    const running = Object.values(tasks).find((t) => t.kind === 'decision' && !isTerminal(t.status));
    if (intent.taskId && tasks[intent.taskId]) {
      setView({ kind: 'task', taskId: intent.taskId });
      return;
    }
    if (running) {
      setView({ kind: 'task', taskId: running.taskId });
      if (intent.handoff) {
        rememberPending({
          question: intent.handoff.question,
          origin: { sourceContext: intent.handoff.sourceContext, sourceRef: { questionId: intent.handoff.questionId, url: intent.handoff.url } },
        });
        setNotice('还有一个分析在进行中，先看完它；新的问题已经帮你记下了。');
      } else if (intent.prefill) {
        rememberPending({ question: intent.prefill.text, origin: { sourceContext: 'pet', sourceRef: null } });
        setNotice('还有一个分析在进行中，先看完它；新的问题已经帮你记下了。');
      }
      return;
    }
    if (intent.handoff) {
      const o: Origin = { sourceContext: intent.handoff.sourceContext, sourceRef: { questionId: intent.handoff.questionId, url: intent.handoff.url } };
      setQuestion(intent.handoff.question);
      setOrigin(o);
      // 看懂大家：复用 /decision/plan → /decision，先生成计划让用户确认，不自动发起分析
      void makePlan(intent.handoff.question, o);
      return;
    }
    if (intent.prefill) {
      setQuestion(intent.prefill.text);
      setOrigin({ sourceContext: 'pet', sourceRef: null });
      if (intent.prefill.exceedsLimit) setNotice(`原文 ${intent.prefill.originalLength} 字，已只保留前 ${TEXT_LIMIT} 字。检查后再继续。`);
      setView({ kind: 'input' });
      return;
    }
    const last = latestTask(tasks, 'decision');
    if (last && Date.now() - Date.parse(last.updatedAt) < 30 * 60_000) setView({ kind: 'task', taskId: last.taskId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent.nonce]);

  // 草稿（P1 连续性）：没有显式带入（taskId/handoff/prefill）时恢复上次未提交的问题；输入防抖保存。
  useEffect(() => {
    if (intent.taskId || intent.handoff || intent.prefill) return;
    void loadDraft<string>('decision', (v) => (typeof v === 'string' ? v : null)).then((s) => {
      if (s) setQuestion((cur) => (cur ? cur : s));
    });
    // 只在挂载时恢复一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    saveDraft('decision', JSON.stringify(question));
  }, [question]);

  // 独立恢复“分析进行中被带入的新问题”，不跟输入草稿互相清除。
  useEffect(() => {
    void loadDraft<PendingQuestion>(PENDING_KEY, (v) => (isPending(v) ? v : null)).then((p) => {
      if (p) setPending((cur) => cur ?? p);
    });
    // 只在挂载时恢复一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 打开页面之后才到的任务（重启恢复要先续期再查快照，常比页面晚到）：每次任务列表变化都再看一次。
  useEffect(() => {
    if (view.kind === 'task') {
      setOffer(null);
      return;
    }
    const pristine = view.kind === 'input' && !busy && !touched.current && question.trim() === '';
    const a = lateDecisionTask(tasks, { intentTaskId: intent.taskId ?? null, pristine, dismissed: dismissed.current, seen: seenTasks });
    if (a?.kind === 'switch') setView({ kind: 'task', taskId: a.taskId });
    setOffer(a?.kind === 'offer' ? a.taskId : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, view.kind, busy, question]);

  const offerBanner =
    offer && tasks[offer] ? (
      <Banner
        actions={
          <>
            <Button size="sm" variant="primary" onClick={() => setView({ kind: 'task', taskId: offer })}>
              去看看
            </Button>
            <Button
              size="sm"
              variant="text"
              onClick={() => {
                dismissed.current.add(offer);
                seenTasks.add(offer);
                setOffer(null);
              }}
            >
              先不看
            </Button>
          </>
        }
      >
        {isTerminal(tasks[offer]!.status) ? '上次的分析在看山关闭期间已经结束：' : '上次没完成的分析已经恢复，还在进行：'}
        {tasks[offer]!.question}
      </Banner>
    ) : null;

  const pendingBlocked = useMemo(() => Object.values(tasks).some((t) => t.kind === 'decision' && !isTerminal(t.status)), [tasks]);

  const analyzePending = async () => {
    if (!pending || busy || pendingBlocked) return;
    const p = pending;
    setQuestion(p.question);
    setOrigin(p.origin);
    setError(null);
    const ok = await makePlan(p.question, p.origin);
    if (ok) forgetPending();
    else setView({ kind: 'input' });
  };

  const dismissPending = () => {
    forgetPending();
    setNotice(null);
  };

  const pendingBanner = pending ? (
    <Banner
      actions={
        <>
          <Button size="sm" variant="primary" disabled={busy || pendingBlocked} onClick={() => void analyzePending()}>
            {pendingBlocked ? '当前分析完成后可继续' : '分析刚才的问题'}
          </Button>
          <Button size="sm" variant="text" onClick={dismissPending}>不用了</Button>
        </>
      }
    >
      刚才的问题已经记下：{pending.question}
    </Banner>
  ) : null;

  const start = async (plan: DecisionPlan, angles: SearchAngle[]) => {
    if (busyRef.current) return;
    const clean = angles.map((a) => ({ ...a, query: a.query.trim() })).filter((a) => a.query);
    // 接口规范 API-08 / OpenAPI DecisionRequest：2–3 个角度（少于 2 个服务端会返回 400）。
    if (clean.length < 2) {
      setError('至少保留两个检索角度');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const r = await bridge.tasks.decide({ question: plan.question, planId: plan.planId, angles: clean, depth: 'compact', sourceContext: origin.sourceContext, sourceRef: origin.sourceRef, parentTaskId: null });
      if (!r.ok) {
        setError(errorText(r.error.code, r.error.message));
        return;
      }
      // 分析已受理：问题“发送”出去了，清掉草稿
      clearDraft('decision');
      if (follow) {
        saveFollowUpLink(storage, r.data.taskId, { fromTaskId: follow.fromTaskId, kind: follow.fu.kind });
        setFollow(null);
      }
      setView({ kind: 'task', taskId: r.data.taskId });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const backToReport = () => {
    if (!follow) return;
    touched.current = true;
    const id = follow.fromTaskId;
    setFollow(null);
    setError(null);
    setView({ kind: 'task', taskId: id });
  };
  const followBanner = follow ? (
    <Banner
      actions={
        <Button size="sm" variant="text" onClick={backToReport}>
          回到原报告
        </Button>
      }
    >
      {follow.fu.kind === 'clarify' ? (
        <>
          在原句里把这些说清楚：{follow.fu.questions.join(' ')}
          <br />
          看山会按修改后的完整问题重新检索和计算，原报告保留着。
        </>
      ) : (
        <>补查「{follow.fu.subQuestion}」：确认检索方向后才会重新搜索，原报告和来源都保留着。</>
      )}
    </Banner>
  ) : null;

  if (view.kind === 'task') {
    return (
      <TaskView
        key={view.taskId}
        taskId={view.taskId}
        now={now}
        close={close}
        notice={notice}
        pendingBanner={pendingBanner}
        onDismissNotice={() => setNotice(null)}
        onNewQuestion={() => {
          leaveTask();
          // 明确要换新问题：旧问题不再是草稿
          clearDraft('decision');
          setQuestion('');
          setFollow(null);
          setView({ kind: 'input' });
          setNotice(null);
        }}
        onFollowUp={(t, fu) => {
          leaveTask();
          setNotice(null);
          setError(null);
          // 补查时不带原来的知乎问题链接：带了的话检索计划会固定第一个角度为原问题，补查就不聚焦了
          const o: Origin = { sourceContext: t.sourceContext ?? 'panel', sourceRef: fu.kind === 'clarify' && t.sourceUrl ? { questionId: null, url: t.sourceUrl } : null };
          setOrigin(o);
          setFollow({ fromTaskId: t.taskId, fu });
          if (fu.kind === 'clarify') {
            // 带原题回到可编辑输入：保留原来的选项和数字，用户在原句里改清楚含糊的值
            setQuestion(t.question);
            setView({ kind: 'input' });
            return;
          }
          const q = searchQuestion(t.question, fu.subQuestion);
          setQuestion(q);
          setView({ kind: 'input' });
          void makePlan(q, o);
        }}
        onOpenTask={(id) => {
          leaveTask();
          setView({ kind: 'task', taskId: id });
        }}
        onRetry={(t) => {
          leaveTask();
          setQuestion(t.question);
          setView({ kind: 'input' });
          void makePlan(t.question, origin);
        }}
        onEditAngles={(t) => {
          leaveTask();
          setQuestion(t.question);
          void makePlan(t.question, origin);
        }}
        navigate={navigate}
        toast={toast}
      />
    );
  }

  if (view.kind === 'plan') {
    const { plan, angles } = view;
    const setAngle = (i: number, q: string) => setView({ ...view, angles: angles.map((a, j) => (j === i ? { ...a, query: q } : a)) });
    return (
      <PanelPage
        title={decisionTitle(origin.sourceContext)}
        onBack={() => setView({ kind: 'input' })}
        onClose={close}
        footer={
          <>
            <span className="t-meta grow">先确认检索方向，再生成报告</span>
            <Button variant="primary" disabled={busy} onClick={() => void start(plan, angles)}>
              开始分析
            </Button>
          </>
        }
      >
        <p className="t-heading">{plan.question}</p>
        <p className="t-meta">看山会从这几个角度在知乎搜索真实回答。可以改关键词，保留 2–3 个。</p>
        {followBanner}
        {offerBanner}
        {pendingBanner}
        {angles.map((a, i) => (
          <div key={a.angleId} className="row">
            <span className="letter letter--a">{i + 1}</span>
            <input className="input grow" value={a.query} maxLength={60} aria-label={`检索角度 ${i + 1}`} onChange={(e) => setAngle(i, e.target.value)} />
            {angles.length > 2 && (
              <button type="button" className="icon-btn" aria-label={`删除角度 ${i + 1}`} onClick={() => setView({ ...view, angles: angles.filter((_, j) => j !== i) })}>
                <IconClose />
              </button>
            )}
          </div>
        ))}
        {error && <Banner tone="err">{error}</Banner>}
      </PanelPage>
    );
  }

  const n = charLength(question);
  return (
    <PanelPage
      title="帮我拿主意"
      onClose={close}
      footer={
        <>
          <span className="t-meta grow num">{n}/{TEXT_LIMIT}</span>
          <Button variant="primary" disabled={busy || n === 0} onClick={() => void makePlan(question, origin)}>
            {busy ? '正在拆解…' : '下一步：看检索计划'}
          </Button>
        </>
      }
    >
      <p className="t-title">你在纠结什么？</p>
      <p className="t-meta">看山会把问题拆成 2–3 个检索角度，先找来知乎上的真实回答，再整理共识、分歧、少数派和风险。</p>
      {notice && <Banner tone="warn">{notice}</Banner>}
      {followBanner}
      {offerBanner}
      {pendingBanner}
      <div className="field">
        <textarea
          className="textarea"
          rows={5}
          value={question}
          autoFocus
          aria-label="你的问题"
          aria-invalid={!!error}
          placeholder="说说你在考虑什么"
          onChange={(e) => {
            touched.current = true;
            setQuestion(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void makePlan(question, origin);
            }
          }}
        />
        {error ? <span className="field__error">{error}</span> : <span className="field__hint">值不值、选哪个、会不会后悔这类问题最适合。</span>}
      </div>
    </PanelPage>
  );
}

// ---------- 任务视图 ----------

type SectionId = 'core' | 'views' | 'risks' | 'quotes';

const KICKER: Record<DecisionSourceContext, string> = { 'hot-topic': '今日看山报', 'high-vote': '高赞猜猜猜', panel: '你的纠结', pet: '你的纠结' };


function steps(t: TaskView, now: number): TimelineStep[] {
  const searching = t.searchProgress;
  const analyzingStarted = t.analyzingSince !== null || !!t.report;
  const verifyStage = !!t.stage && /核对/.test(t.stage);
  const riskStage = !!t.stage && (/风险|适用/.test(t.stage) || verifyStage);
  const done = t.status === 'succeeded';
  const elapsed = t.analyzingSince ? `${Math.max(0, Math.round((now - t.analyzingSince) / 1000))} 秒` : undefined;
  // 深入分析不再搜索，只复用原来的回答：搜索那一步直接算完成，不显示“正在找”。
  const reused = !!t.parentTaskId;
  return [
    { key: 'plan', label: `拆成 ${t.angles.length || 3} 个检索角度`, state: t.angles.length || searching || reused ? 'done' : 'active' },
    reused
      ? { key: 'search', label: `复用已找到的 ${t.evidence.length} 条回答`, state: 'done' }
      : {
          key: 'search',
          label: searching ? `正在知乎找有经验的人（${searching.completed}/${searching.total}）` : '去知乎找有经验的人',
          state: (searching && searching.completed >= searching.total) || analyzingStarted ? 'done' : searching || t.angles.length ? 'active' : 'todo',
        },
    { key: 'compare', label: '正在比较大家的说法', state: done || riskStage ? 'done' : analyzingStarted ? 'active' : 'todo', note: !riskStage && !done ? elapsed : undefined },
    { key: 'risk', label: '正在整理风险与适用条件', state: done || verifyStage ? 'done' : riskStage ? 'active' : 'todo', note: riskStage && !verifyStage && !done ? elapsed : undefined },
    { key: 'verify', label: '逐条核对观点和引用的回答', state: done ? 'done' : verifyStage ? 'active' : 'todo', note: verifyStage && !done ? elapsed : undefined },
  ];
}

/** 深入分析进度卡的三步（服务端 analysis.stage：比较观点 → 风险与适用条件 → 核对）。 */
function deepSteps(d: TaskView): { steps: { key: string; label: string; state: 'done' | 'active' | 'todo' }[]; pct: number } {
  const s = d.stage ?? '';
  const verify = /核对/.test(s);
  const risk = /风险|适用/.test(s) || verify;
  return {
    steps: [
      { key: 'compare', label: '比较观点', state: risk ? 'done' : 'active' },
      { key: 'risk', label: '整理风险', state: verify ? 'done' : risk ? 'active' : 'todo' },
      { key: 'verify', label: '逐条核对', state: verify ? 'active' : 'todo' },
    ],
    pct: verify ? 85 : risk ? 55 : 22,
  };
}

/** 观点下默认露出几位知友，其余点“+N”展开。 */
const PEOPLE_PREVIEW = 3;

/** 观点卡下的「谁这么说」：每条引用显示答主名字，点开看那条回答（A2）。 */
function claimPeopleLabel(list: ZhihuEvidence[], groups?: string[][]): string {
  const c = evidencePeople(list, groups);
  if (c.named > 0) return `${c.named} 位知友这么说`;
  return c.anonymous > 0 ? `${c.anonymous} 条匿名回答这么说` : '';
}

interface ClaimProps {
  c: Claim;
  who: (id: string) => ZhihuEvidence | undefined;
  groups?: string[][];
  onOpen: (id: string) => void;
}

function ClaimRow({ c, who, groups, onOpen }: ClaimProps) {
  const [all, setAll] = useState(false);
  const shown = all ? c.evidenceIds : c.evidenceIds.slice(0, PEOPLE_PREVIEW);
  const hidden = c.evidenceIds.length - shown.length;
  const label = claimPeopleLabel(c.evidenceIds.map(who).filter((e): e is ZhihuEvidence => !!e), groups);
  return (
    <div className="claim-row">
      <p className="claim-row__t">{c.text}</p>
      <div className="row row--wrap">
        {label && <span className="t-meta">{label}</span>}
        {shown.map((id) => {
          const e = who(id);
          return e ? <PersonRef key={id} id={id} name={author(e.authorName)} onOpen={onOpen} /> : <EvidenceRef key={id} id={id} valid={false} />;
        })}
        {hidden > 0 && (
          <button type="button" className="ev-ref ev-ref--more" onClick={() => setAll(true)} aria-label={`再显示 ${hidden} 条来源`}>
            +{hidden}
          </button>
        )}
        {c.confidence && <span className="t-meta">把握：{c.confidence === 'high' ? '较高' : c.confidence === 'medium' ? '中等' : '较低'}</span>}
        {c.verification === 'supported' && <span className="verify verify--ok" title="核对模型确认所引用的回答支持这条观点">已核对</span>}
        {c.verification === 'uncertain' && <span className="verify verify--warn" title="核对时没能确认引用的回答支持这条观点">未能确认</span>}
      </div>
    </div>
  );
}

function ClaimGroup({ title, items, ...rest }: { title: string; items: Claim[] } & Omit<ClaimProps, 'c'>) {
  if (items.length === 0) return null;
  return (
    <>
      <p className="fold__sub">{title}</p>
      {items.map((c, i) => (
        <ClaimRow key={i} c={c} {...rest} />
      ))}
    </>
  );
}

/** 折叠模块：折叠时显示模块名 + 条数 + 一句预览；展开后是完整内容。 */
function Fold({ id, title, count, badge, peek, open, onToggle, children }: { id: SectionId; title: string; count?: string; badge?: string; peek?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className={open ? 'fold fold--open' : 'fold'} data-sec={id} aria-label={title}>
      <button type="button" className="fold__hd" aria-expanded={open} aria-controls={`fold-${id}`} onClick={onToggle}>
        <span className="fold__main">
          <span className="fold__title">
            {title}
            {count && <span className="fold__count">{count}</span>}
            {badge && <span className="newchip">{badge}</span>}
          </span>
          {!open && peek && <span className="fold__peek">{peek}</span>}
        </span>
        <IconChevron className="fold__chev" width={18} height={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="fold__bd" id={`fold-${id}`}>
          {children}
        </div>
      )}
    </section>
  );
}

/** 「3 条共识 · 1 处分歧」：只列不为零的部分。 */
function countText(parts: [number, string][]): string {
  return parts
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}`)
    .join(' · ');
}

/** 报告的唯一跟进动作（契约 V1.3 followUp）：紧跟在总结卡后面，一个问题列表 + 一个按钮。 */
function FollowUpCard({ fu, depth, onAct }: { fu: DecisionFollowUp; depth: DecisionDepth; onAct: () => void }) {
  const c = followUpCopy(fu, depth);
  return (
    <section className="fu-card" aria-label={c.title}>
      <p className="fu-card__title">{c.title}</p>
      <p className="fu-card__lead">{c.lead}</p>
      <ul className="fu-card__list">
        {c.items.map((q) => (
          <li key={q}>{q}</li>
        ))}
      </ul>
      <div className="fu-card__foot">
        <span className="t-meta grow">{fu.kind === 'search' ? '确认检索方向后才会重新搜索，这份报告保留着' : '在原句里改清楚，确认检索计划后重新分析'}</span>
        <Button size="sm" variant="primary" onClick={onAct}>
          {c.action}
        </Button>
      </div>
    </section>
  );
}

/** 看山总结主卡（排版稿 ②）：一句话总结 + 共识 / 分歧 / 要当心各一条要点；核对状态缩成右上角一行小字。 */
function SummaryCard({ report, deep }: { report: DecisionReport; deep: boolean }) {
  const fu = readFollowUp(report);
  // 取舍缺参时摘要是系统列出的待补条件（没有替用户下结论），不套用“总结是否已核对”的标记
  const b =
    fu?.kind === 'clarify' && fu.source === 'tradeoff'
      ? { label: '待补条件', tone: 'warn' as const, title: '条件不全，这里没有替你下结论；下面的观点仍对照来源核对', systemNote: false }
      : summaryBadge(report.verification);
  const v = report.verification;
  const notes: string[] = [b.title];
  if (v?.status === 'checked') {
    notes.push('每条观点都对照它引用的回答核对过');
    if (v.removed > 0) notes.push(`删掉了 ${v.removed} 条没有得到支持的观点`);
    if (v.uncertain > 0) notes.push(`${v.uncertain} 条标为“未能确认”`);
  }
  const risk = report.risks[0] ?? report.applicability[0];
  const pts: { lead: string; text: string }[] = [];
  if (report.consensus[0]) pts.push({ lead: '大家基本同意', text: report.consensus[0].text });
  if (report.disagreements[0]) pts.push({ lead: '主要分歧', text: report.disagreements[0].topic });
  if (risk) pts.push({ lead: report.risks[0] ? '要当心' : '适用条件', text: risk.text });
  return (
    <section className="sum-card" data-sec="core" aria-label="看山总结">
      <div className="sum-card__top">
        <span className="sum-card__seal" aria-hidden="true">结</span>
        <span className="sum-card__label">看山总结</span>
        <span className={`sum-card__badge sum-card__badge--${b.tone}`} title={notes.join('；')}>
          {b.tone === 'ok' && <IconCheck width={13} height={13} aria-hidden="true" />}
          {deep ? '深入版 · ' : ''}AI 归纳 · {b.label}
        </span>
      </div>
      {b.systemNote ? <p className="t-meta">{report.summary}</p> : <p className={Array.from(report.summary).length > 60 ? 'serif-title sum-card__head sum-card__head--long' : 'serif-title sum-card__head'}>{report.summary}</p>}
      {pts.length > 0 && (
        <ol className="sum-pts">
          {pts.map((p, i) => (
            <li key={p.lead} className="sum-pt">
              <span className="sum-pt__n">{i + 1}</span>
              <p className="sum-pt__t">
                <b>{p.lead}：</b>
                {p.text}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

interface TaskViewProps {
  taskId: string;
  now: number;
  close: () => void;
  notice: string | null;
  pendingBanner: ReactNode;
  onDismissNotice: () => void;
  onNewQuestion: () => void;
  onRetry: (t: TaskView) => void;
  onEditAngles: (t: TaskView) => void;
  /** 报告的跟进动作：带用户回到问题 / 检索计划，确认后才发起新一轮。 */
  onFollowUp: (t: TaskView, fu: DecisionFollowUp) => void;
  /** 打开另一份报告（补完的新一轮返回上一轮对照）。 */
  onOpenTask: (taskId: string) => void;
  navigate: PageProps['navigate'];
  toast: PageProps['toast'];
}

function TaskView({ taskId, now, close, notice, pendingBanner, onDismissNotice, onNewQuestion, onRetry, onEditAngles, onFollowUp, onOpenTask, navigate, toast }: TaskViewProps) {
  const tasks = usePanel((s) => s.tasks);
  const motion = usePanel((s) => s.prefs.animation);
  // 深入分析是挂在原报告下面的子任务：从子任务进来（恢复 / 最近一次任务）时改看它的父任务，深入版在里面切换。
  const entry = tasks[taskId] ?? null;
  const rootId = entry?.parentTaskId && tasks[entry.parentTaskId] ? entry.parentTaskId : taskId;
  const t = tasks[rootId] ?? null;
  const deep = useMemo(
    () =>
      Object.values(tasks)
        .filter((x) => x.kind === 'decision' && x.parentTaskId === rootId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null,
    [tasks, rootId],
  );
  const [drawer, setDrawer] = useState<string | null>(null);
  const [leanMap, setLeanMap] = useState<Record<string, Record<string, string>>>({});
  const [deepening, setDeepening] = useState(false);
  const [version, setVersion] = useState<'deep' | 'compact' | null>(null);
  const [open, setOpen] = useState<Record<SectionId, boolean>>({ core: true, views: false, risks: false, quotes: false });
  const [current, setCurrent] = useState<SectionId>('core');
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasTask = !!t;
  const followLink = useMemo(() => readFollowUpLink(storage, rootId), [rootId]);

  const deepRunning = !!deep && !isTerminal(deep.status);
  const deepReady = deep?.status === 'succeeded' && !!deep.report;
  const showDeep = deepReady && (version ?? 'deep') === 'deep';
  const shown = showDeep && deep ? deep : t;

  // 深入分析做完自动换成深入版时，进度卡消失、内容整块替换：平滑回到报告顶部，标题不会被滚到顶栏下面。
  const autoSwitched = useRef<string | null>(null);
  useEffect(() => {
    if (!deepReady || !deep || version !== null || autoSwitched.current === deep.taskId) return;
    autoSwitched.current = deep.taskId;
    const el = scrollRef.current;
    if (el && el.scrollTop > 0) el.scrollTo({ top: 0, behavior: motion === 'off' ? 'auto' : 'smooth' });
  }, [deepReady, deep, version, motion]);

  // 进入页面若断线过，按 task_id 查快照（API-10）
  useEffect(() => {
    if (t && !isTerminal(t.status) && t.stream !== 'connected') void bridge.tasks.resync(t.taskId);
    if (deep && !isTerminal(deep.status) && deep.stream !== 'connected') void bridge.tasks.resync(deep.taskId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootId]);

  const evidenceIds = useMemo(() => new Set(shown?.evidence.map((e) => e.evidenceId) ?? []), [shown?.evidence]);
  const evidenceById = useMemo(() => new Map(shown?.evidence.map((e) => [e.evidenceId, e]) ?? []), [shown?.evidence]);
  const invalidCount = useMemo(() => {
    if (!shown?.report) return 0;
    const r = shown.report;
    const all = [...r.consensus, ...r.minorityViews, ...r.risks, ...r.applicability, ...r.disagreements.flatMap((d) => d.sides.map((s) => s.claim))].flatMap((c) => c.evidenceIds);
    return all.filter((id) => !evidenceIds.has(id)).length;
  }, [shown?.report, evidenceIds]);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDrawer(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drawer]);

  // 宽窗目录：滚动时高亮当前所在的模块。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const top = el.getBoundingClientRect().top + 80;
      let cur: SectionId = 'core';
      el.querySelectorAll<HTMLElement>('[data-sec]').forEach((n) => {
        if (n.getBoundingClientRect().top <= top) cur = n.dataset.sec as SectionId;
      });
      setCurrent(cur);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
    // 任务可能比页面晚到（先渲染“找不到”那一版、没有滚动容器），到了再挂监听。
  }, [hasTask]);

  if (!t) {
    return (
      <PanelPage title="帮我拿主意" onClose={close}>
        <StateView action="sleepy" title="找不到这次分析" text="它可能已经过期了。" actions={<Button variant="primary" onClick={onNewQuestion}>换个问题</Button>} />
      </PanelPage>
    );
  }

  const hot = isBrowseContext(t.sourceContext);
  // 读完结论一键回知乎原问题（点赞 / 评论 / 作答）：只在看山报 / 高赞带进来、且确实是知乎链接时出现
  const zhihuUrl = zhihuBackLink(t);
  const running = !isTerminal(t.status);
  const searchEmpty = t.status === 'succeeded' && t.evidence.length === 0 && !t.report;
  // 证据来自搜索缓存或父任务时显示“缓存”，不能因为任务是 live 就标成实时。
  const dataTag = evidenceDataTag(shown ?? t);
  const view = shown ?? t;
  const report = view.report;
  // 内容几乎相同的证据组（报告给出）：每张卡注明与哪几张相同，只算一条来源。
  const similarOf = (id: string) => report?.evidenceGroups?.find((g) => g.includes(id))?.filter((x) => x !== id);
  const cancel = (id: string) => void bridge.tasks.cancel(id).then((r) => !r.ok && toast(errorText(r.error.code, '取消请求没发出去，任务还在进行。')));
  const who = (id: string) => evidenceById.get(id);
  const groups = report?.evidenceGroups;
  const metaLine = reportMetaLine(view.evidence, groups);
  const leans = leanMap[view.taskId] ?? readLeans(view.taskId);
  const chooseLean = (key: string, label: string) => {
    const next = { ...leans, [key]: label };
    setLeanMap((m) => ({ ...m, [view.taskId]: next }));
    try {
      localStorage.setItem(PREF_KEY(view.taskId), JSON.stringify(next));
    } catch {
      /* 只保存在本机，失败不影响 */
    }
  };
  const toggle = (id: SectionId) => setOpen((o) => ({ ...o, [id]: !o[id] }));
  const jumpTo = (id: SectionId) => {
    if (id !== 'core') setOpen((o) => ({ ...o, [id]: true }));
    window.requestAnimationFrame(() => {
      const target = scrollRef.current?.querySelector<HTMLElement>(id === 'core' ? '.rep__head' : `[data-sec="${id}"]`);
      target?.scrollIntoView({ behavior: motion === 'off' ? 'auto' : 'smooth', block: 'start' });
      setCurrent(id);
    });
  };

  const deepen = async () => {
    setDeepening(true);
    const r = await bridge.tasks.deepen(t.taskId);
    setDeepening(false);
    if (r.ok) setVersion(null);
    // 409 的原因不止“过期”（还有检索没有全部成功、原任务未结束等），服务端消息说明了具体原因。
    else if (r.error.code === 'EVIDENCE_UNAVAILABLE') toast(r.error.message || '原来的证据不能复用，需要重新搜索。', { label: '重新搜索', run: () => onRetry(t) });
    else toast(errorText(r.error.code, r.error.message));
  };
  // 零证据的报告（只有计算结论或待补条件）没有可复用的回答，深入分析会被拒绝：不提供
  const canDeepen = t.depth !== 'full' && !deepRunning && !deepReady && t.evidence.length > 0;
  const followUp = !running && t.status === 'succeeded' ? readFollowUp(report) : null;

  let footer: ReactElement;
  if (running) {
    footer = (
      <>
        <span className="t-meta grow">关闭面板也会继续整理</span>
        <Button onClick={() => cancel(t.taskId)}>取消分析</Button>
      </>
    );
  } else if (t.status === 'succeeded' && t.report) {
    footer = (
      <>
        <Button size="sm" variant="text" onClick={() => navigate('quick-ask', { askContext: { title: t.question }, qaIntent: 'new-topic' })}>继续追问</Button>
        {canDeepen && t.evidenceComplete !== false && (
          <Button size="sm" disabled={deepening} title="复用已经找到的回答，读全部回答重新整理一遍" onClick={() => void deepen()}>
            深入分析
          </Button>
        )}
        {canDeepen && t.evidenceComplete === false && (
          <Button size="sm" title="有检索角度没有搜索成功，证据不完整，不能深入分析" onClick={() => onRetry(t)}>
            重新搜索后深入
          </Button>
        )}
        <span className="grow" />
        <Button size="sm" variant="primary" onClick={() => navigate('memory', { draft: { topic: t.question, sourceTaskId: view.taskId } })}>
          让看山记住
        </Button>
      </>
    );
  } else {
    footer = (
      <>
        <span className="grow" />
        <Button size="sm" variant="text" onClick={onNewQuestion}>换个问题</Button>
        <Button size="sm" variant="primary" onClick={() => onRetry(t)}>重新分析</Button>
      </>
    );
  }

  const deepProgress = deep && deepRunning ? deepSteps(deep) : null;
  const deepElapsed = deep ? Math.max(0, Math.round((now - (deep.analyzingSince ?? Date.parse(deep.createdAt))) / 1000)) : 0;
  const deepRead = Math.min(t.evidence.length, FULL_EVIDENCE);
  const delta = showDeep && t.report && deep?.report ? deltaText(t.report, deep.report, t.evidence.length) : null;
  const viewsBadge = showDeep && t.report && deep?.report ? deep.report.consensus.length + deep.report.disagreements.length - (t.report.consensus.length + t.report.disagreements.length) : 0;
  const risksBadge = showDeep && t.report && deep?.report ? riskTotal(deep.report) - riskTotal(t.report) : 0;
  const people = evidencePeople(view.evidence, groups);
  const names = Array.from(new Set(view.evidence.map((e) => e.authorName?.trim()).filter((n): n is string => !!n))).slice(0, 3);
  const viewsCount = report ? report.consensus.length + report.disagreements.length : 0;
  const risksCount = report ? riskTotal(report) + report.limitations.length : 0;
  const tocItems: { id: SectionId; label: string; n?: number }[] = report
    ? [
        { id: 'core', label: '核心结论' },
        ...(viewsCount ? [{ id: 'views' as const, label: '观点与分歧', n: viewsCount }] : []),
        ...(risksCount ? [{ id: 'risks' as const, label: '风险与局限', n: risksCount }] : []),
        ...(view.evidence.length ? [{ id: 'quotes' as const, label: '知友原话', n: view.evidence.length }] : []),
      ]
    : [];

  return (
    <PanelPage
      title={decisionTitle(t.sourceContext)}
      onBack={running ? undefined : onNewQuestion}
      onClose={close}
      tag={dataTag ? <DataTag mode={dataTag.mode} at={dataTag.at} /> : undefined}
      footer={footer}
      bodyRef={scrollRef}
    >
      {notice && <Banner tone="warn" actions={<Button size="sm" variant="text" onClick={onDismissNotice}>知道了</Button>}>{notice}</Banner>}
      {pendingBanner}
      {followLink && (
        <Banner
          actions={
            tasks[followLink.fromTaskId] ? (
              <Button size="sm" variant="text" onClick={() => onOpenTask(followLink.fromTaskId)}>
                看上一轮报告
              </Button>
            ) : undefined
          }
        >
          {followLink.kind === 'clarify' ? '这是补充条件后重新分析的一轮' : '这是补查后的一轮'}，上一轮的报告和来源都保留着。
        </Banner>
      )}
      <div className="rep">
        {tocItems.length > 0 && (
          <nav className="rep__toc" aria-label="报告目录">
            <p className="rep__toc-label">目录</p>
            {tocItems.map((it) => (
              <button key={it.id} type="button" className="rep__toc-item" aria-current={current === it.id ? 'true' : undefined} onClick={() => jumpTo(it.id)}>
                <span className="rep__toc-dot" aria-hidden="true" />
                {it.label}
                {it.n !== undefined && <span className="rep__toc-n num">{it.n}</span>}
              </button>
            ))}
          </nav>
        )}
        <div className="rep__main">
          <div className="rep__head">
            <p className="kicker">{KICKER[t.sourceContext ?? 'panel']}</p>
            <h2 className="serif-title rep__title">{t.question}</h2>
            {(metaLine || zhihuUrl) && (
              <div className="rep__meta">
                {metaLine && (
                  <p className="t-meta">
                    {metaLine}
                    {dataTag?.at ? ` · ${hhmm(dataTag.at)}` : ''}
                  </p>
                )}
                {zhihuUrl && (
                  <button type="button" className="rep__zhihu" onClick={() => openUrl(zhihuUrl)}>
                    去知乎看原问题
                    <IconExternal width={12} height={12} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </div>

          <TaskBanners task={t} now={now} onCancel={() => cancel(t.taskId)} noun="整理结果" />

          {running && (
            <div className="card" style={{ background: 'var(--paper-sub)', borderColor: 'transparent' }}>
              <ProgressTimeline steps={steps(t, now)} />
            </div>
          )}

          {t.status === 'failed' && (
            <Banner tone="err">
              {errorText(t.error?.code, t.error?.message)}
              {t.evidence.length > 0 ? ' 找到的回答保留着。' : ''}
            </Banner>
          )}
          {t.status === 'cancelled' && <Banner tone="neutral">已取消整理。{t.evidence.length > 0 ? '找到的回答保留着。' : ''}</Banner>}

          {searchEmpty && (
            <StateView
              action="wander"
              title="知乎上没找到相关回答"
              text={`${t.angles.length || 3} 个角度都没有结果。试试换成更具体的说法。`}
              actions={
                <>
                  <Button variant="primary" onClick={() => onEditAngles(t)}>修改角度</Button>
                  <Button onClick={onNewQuestion}>修改问题</Button>
                </>
              }
            />
          )}

          {/* 排版稿 ④：深入分析在原地进行，精简版留着继续读；做完后原地换成深入版，可以切回对照。 */}
          {deep && deepRunning && <TaskBanners task={deep} now={now} onCancel={() => cancel(deep.taskId)} noun="整理结果" />}
          {deepProgress && (
            <section className="deep-prog" aria-label="深入分析进度">
              <div className="deep-prog__top">
                <p className="deep-prog__title">{deepRead > COMPACT_EVIDENCE ? `正在读全部 ${deepRead} 条回答，深入整理` : '正在把每条回答读得更完整，深入整理'}</p>
                <Button size="sm" variant="text" onClick={() => cancel(deep!.taskId)}>取消</Button>
              </div>
              <div className="deep-prog__bar" aria-hidden="true">
                <span style={{ width: `${deepProgress.pct}%` }} />
              </div>
              <ol className="deep-prog__steps">
                {deepProgress.steps.map((s) => (
                  <li key={s.key} data-state={s.state} aria-current={s.state === 'active' ? 'step' : undefined}>
                    {s.state === 'done' ? <IconCheck width={13} height={13} aria-hidden="true" /> : <span className="deep-prog__dot" aria-hidden="true" />}
                    {s.label}
                  </li>
                ))}
                <li className="deep-prog__time num">已用 {deepElapsed} 秒</li>
              </ol>
              <p className="t-meta">复用已经找到的回答，不重新搜索；关掉面板也会继续。先看下面的精简版。</p>
            </section>
          )}
          {deep?.status === 'failed' && (
            <Banner tone="err" actions={canDeepen && t.evidenceComplete !== false ? <Button size="sm" disabled={deepening} onClick={() => void deepen()}>再试一次</Button> : undefined}>
              深入分析没完成：{errorText(deep.error?.code, deep.error?.message)} 下面还是精简版。
            </Banner>
          )}
          {deep?.status === 'cancelled' && <Banner tone="neutral">已取消深入分析，下面是精简版。</Banner>}
          {deepReady && t.report && (
            <Segmented
              label="报告版本"
              value={showDeep ? 'deep' : 'compact'}
              onChange={(v) => setVersion(v)}
              options={[
                { value: 'compact', label: `精简版 · ${Math.min(t.evidence.length, COMPACT_EVIDENCE)} 条` },
                { value: 'deep', label: `深入版 · ${deepRead} 条` },
              ]}
            />
          )}

          {report && (
            <>
              <SummaryCard report={report} deep={showDeep} />
              {followUp && <FollowUpCard fu={followUp} depth={report.depth} onAct={() => onFollowUp(t, followUp)} />}
              {delta && (
                <p className="delta-line">
                  <span className="newchip">深入</span>
                  <span>{delta}</span>
                </p>
              )}
              {report.verification?.status === 'unavailable' && (
                <Banner tone="warn">这次没能完成逐条核对，下面的观点只检查了引用格式，请点知友名字对照原文判断。</Banner>
              )}
              {viewsCount > 0 && (
                <Fold
                  id="views"
                  title="观点与分歧"
                  count={countText([[report.consensus.length, '条共识'], [report.disagreements.length, '处分歧']])}
                  badge={viewsBadge > 0 ? `+${viewsBadge}` : undefined}
                  peek={report.disagreements[0] ? `分歧：${report.disagreements[0].topic}` : report.consensus[0]?.text}
                  open={open.views}
                  onToggle={() => toggle('views')}
                >
                  <ClaimGroup title="大家基本同意" items={report.consensus} who={who} groups={groups} onOpen={setDrawer} />
                  {report.disagreements.map((d, i) => {
                    const key = `${i}:${d.topic}`;
                    return (
                      <div key={key} className="dis-group" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <p className="fold__sub">分歧：{d.topic}</p>
                        <div className="dis-sides">
                          {d.sides.map((s, j) => (
                            <div key={j} className="dis-side">
                              <span className={`letter ${j === 0 ? 'letter--a' : 'letter--b'}`}>{s.label}</span>
                              <div className="grow">
                                <ClaimRow c={s.claim} who={who} groups={groups} onOpen={setDrawer} />
                              </div>
                            </div>
                          ))}
                        </div>
                        {/* 从看山报进来只是想了解讨论全貌，不让人做选择题；帮我拿主意里也只是一行可选的记录。 */}
                        {!hot && (
                          <div className="lean-row">
                            <span>记下我的倾向（可选，仅本机）</span>
                            {d.sides.map((s) => (
                              <button key={s.label} type="button" className="lean-chip" aria-pressed={leans[key] === s.label} onClick={() => chooseLean(key, s.label)}>
                                更像 {s.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </Fold>
              )}
              {risksCount > 0 && (
                <Fold
                  id="risks"
                  title="风险与局限"
                  count={countText([[report.risks.length, '条风险'], [report.minorityViews.length, '条少数派'], [report.applicability.length, '条适用条件']])}
                  badge={risksBadge > 0 ? `+${risksBadge}` : undefined}
                  peek={report.risks[0]?.text ?? report.minorityViews[0]?.text ?? report.applicability[0]?.text ?? report.limitations[0]}
                  open={open.risks}
                  onToggle={() => toggle('risks')}
                >
                  <ClaimGroup title="要当心" items={report.risks} who={who} groups={groups} onOpen={setDrawer} />
                  <ClaimGroup title="少数派意见" items={report.minorityViews} who={who} groups={groups} onOpen={setDrawer} />
                  <ClaimGroup title="适用条件" items={report.applicability} who={who} groups={groups} onOpen={setDrawer} />
                  {report.limitations.length > 0 && (
                    <>
                      <p className="fold__sub">局限</p>
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: '22px', color: 'var(--ink-2)' }}>
                        {report.limitations.map((l, i) => (
                          <li key={i}>{l}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {invalidCount > 0 && <p className="t-meta">{invalidCount} 条引用无效，已隐藏。</p>}
                </Fold>
              )}
            </>
          )}

          {view.evidence.length > 0 && (
            <Fold
              id="quotes"
              title="知友原话"
              count={`${view.evidence.length} 条回答`}
              peek={
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="src-faces">
                    {names.map((n) => (
                      <PersonMark key={n} name={n} size={20} />
                    ))}
                  </span>
                  {names.length > 0 ? `${names.join('、')}${people.named > names.length ? ` 等 ${people.named} 位知友` : ''}` : `${people.anonymous} 条匿名回答`}
                </span>
              }
              open={open.quotes}
              onToggle={() => toggle('quotes')}
            >
              <p className="t-meta">摘录不是全文；点「看原回答」去知乎看完整内容。</p>
              {view.evidence.map((e) => (
                <EvidenceCard key={e.evidenceId} e={e} onOpenUrl={openUrl} similarTo={similarOf(e.evidenceId)} extra={<FavToggle draft={evidenceDraft(e)} />} />
              ))}
            </Fold>
          )}

          {report && <p className="t-meta" style={{ textAlign: 'center' }}>高赞不等于正确；以上是知友观点的归纳，不是事实结论。</p>}
        </div>
      </div>

      {drawer && (
        <>
          <div className="dialog-scrim" style={{ background: 'rgba(22,24,29,.16)' }} onClick={() => setDrawer(null)} />
          <div className="drawer" role="dialog" aria-label={`来源 ${drawer}`}>
            <div className="row" style={{ padding: '12px 12px 0 16px' }}>
              <p className="t-heading grow">来源 {drawer}</p>
              <button type="button" className="icon-btn" aria-label="关闭来源" onClick={() => setDrawer(null)}>
                <IconClose />
              </button>
            </div>
            <div className="drawer__body">
              {view.evidence.filter((e) => e.evidenceId === drawer).map((e) => (
                <EvidenceCard key={e.evidenceId} e={e} onOpenUrl={openUrl} similarTo={similarOf(e.evidenceId)} comments={2} extra={<FavToggle draft={evidenceDraft(e)} />} />
              ))}
            </div>
          </div>
        </>
      )}
    </PanelPage>
  );
}
