/**
 * 帮我拿主意（画板 09；接口规范 API-07/08/09/10/11/12）。
 * 证据先行；关闭面板、隐藏窗口、断线都不取消任务；只有“取消分析”会。
 */
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { Claim, DecisionPlan, DecisionReport, DecisionSourceContext, SearchAngle, SourceRef, ZhihuEvidence } from '../../../../shared/api/types';
import { isTerminal } from '../../../../shared/api/types';
import { checkQuestion, charLength, TEXT_LIMIT } from '../../../../shared/text/limit';
import { evidenceDataTag, type TaskView } from '../../../../shared/task/model';
import { lateDecisionTask } from '../../../../shared/decision/resume';
import { summaryBadge } from '../../../../shared/decision/summary';
import { decisionPeopleLine, evidencePeople } from '../../../../shared/people';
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
  PersonRef,
  ProgressTimeline,
  StateView,
  Tag,
  type TimelineStep,
} from '../../design-system';
import { IconClose } from '../../design-system/icons';
import { latestTask, openUrl, usePanel } from '../store';
import type { PageProps } from '../types';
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
      setView({ kind: 'task', taskId: r.data.taskId });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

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
          setView({ kind: 'input' });
          setNotice(null);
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
        onDeepened={(id) => setView({ kind: 'task', taskId: id })}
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
        title="帮我拿主意"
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
          placeholder="例如：毕业后第一份工作，去大厂还是去创业公司？"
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

function steps(t: TaskView, now: number): TimelineStep[] {
  const searching = t.searchProgress;
  const analyzingStarted = t.analyzingSince !== null || !!t.report;
  const verifyStage = !!t.stage && /核对/.test(t.stage);
  const riskStage = !!t.stage && (/风险|适用/.test(t.stage) || verifyStage);
  const done = t.status === 'succeeded';
  const elapsed = t.analyzingSince ? `${Math.max(0, Math.round((now - t.analyzingSince) / 1000))} 秒` : undefined;
  return [
    { key: 'plan', label: `拆成 ${t.angles.length || 3} 个检索角度`, state: t.angles.length || searching ? 'done' : 'active' },
    {
      key: 'search',
      label: searching ? `正在知乎找有经验的人（${searching.completed}/${searching.total}）` : '去知乎找有经验的人',
      state: searching && searching.completed >= searching.total ? 'done' : searching || t.angles.length ? 'active' : 'todo',
    },
    { key: 'compare', label: '正在比较大家的说法', state: done || riskStage ? 'done' : analyzingStarted ? 'active' : 'todo', note: !riskStage && !done ? elapsed : undefined },
    { key: 'risk', label: '正在整理风险与适用条件', state: done || verifyStage ? 'done' : riskStage ? 'active' : 'todo', note: riskStage && !verifyStage && !done ? elapsed : undefined },
    { key: 'verify', label: '逐条核对观点和引用的回答', state: done ? 'done' : verifyStage ? 'active' : 'todo', note: verifyStage && !done ? elapsed : undefined },
  ];
}

/** 顶部总结：标出它是否和核对后的观点一致；原总结不展示时，文字是系统说明。 */
function SummaryCard({ report }: { report: DecisionReport }) {
  const b = summaryBadge(report.verification);
  return (
    <div className="card" style={b.systemNote ? { gap: 6 } : { gap: 6, background: 'var(--accent-soft)', borderColor: 'transparent' }}>
      <p className={b.systemNote ? 't-meta' : undefined} style={b.systemNote ? { margin: 0 } : { margin: 0, fontSize: 14, lineHeight: '23px' }}>
        {report.summary}
      </p>
      <div className="row">
        <span className={`verify verify--${b.tone}`} title={b.title}>
          {b.label}
        </span>
      </div>
    </div>
  );
}

/** 报告级核对状态。缺失（旧报告）时不显示任何“已核对”字样。 */
function VerificationNote({ v }: { v: DecisionReport['verification'] }) {
  if (!v) return null;
  if (v.status === 'unavailable') {
    return <Banner tone="warn">这次没能完成逐条核对，下面的观点只检查了引用格式，请点证据编号对照原文判断。</Banner>;
  }
  const parts = ['每条观点都对照它引用的回答核对过'];
  if (v.removed > 0) parts.push(`删掉了 ${v.removed} 条没有得到支持的观点`);
  if (v.uncertain > 0) parts.push(`${v.uncertain} 条标为“未能确认”`);
  return <p className="t-meta">{parts.join('；')}。</p>;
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
    <div className="card" style={{ gap: 6 }}>
      <p style={{ margin: 0, fontSize: 13.5, lineHeight: '22px' }}>{c.text}</p>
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

function Section({ title, items, ...rest }: { title: string; items: Claim[] } & Omit<ClaimProps, 'c'>) {
  if (items.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p className="section-title">{title}</p>
      {items.map((c, i) => (
        <ClaimRow key={i} c={c} {...rest} />
      ))}
    </div>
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
  onDeepened: (taskId: string) => void;
  navigate: PageProps['navigate'];
  toast: PageProps['toast'];
}

function TaskView({ taskId, now, close, notice, pendingBanner, onDismissNotice, onNewQuestion, onRetry, onEditAngles, onDeepened, navigate, toast }: TaskViewProps) {
  const t = usePanel((s) => s.tasks[taskId] ?? null);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [leans, setLeans] = useState<Record<string, string>>(() => readLeans(taskId));
  const [deepening, setDeepening] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // 进入页面若断线过，按 task_id 查快照（API-10）
  useEffect(() => {
    if (t && !isTerminal(t.status) && t.stream !== 'connected') void bridge.tasks.resync(taskId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  const evidenceIds = useMemo(() => new Set(t?.evidence.map((e) => e.evidenceId) ?? []), [t?.evidence]);
  const evidenceById = useMemo(() => new Map(t?.evidence.map((e) => [e.evidenceId, e]) ?? []), [t?.evidence]);
  const invalidCount = useMemo(() => {
    if (!t?.report) return 0;
    const r = t.report;
    const all = [...r.consensus, ...r.minorityViews, ...r.risks, ...r.applicability, ...r.disagreements.flatMap((d) => d.sides.map((s) => s.claim))].flatMap((c) => c.evidenceIds);
    return all.filter((id) => !evidenceIds.has(id)).length;
  }, [t?.report, evidenceIds]);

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

  if (!t) {
    return (
      <PanelPage title="帮我拿主意" onClose={close}>
        <StateView action="sleepy" title="找不到这次分析" text="它可能已经过期了。" actions={<Button variant="primary" onClick={onNewQuestion}>换个问题</Button>} />
      </PanelPage>
    );
  }

  const running = !isTerminal(t.status);
  const searchEmpty = t.status === 'succeeded' && t.evidence.length === 0 && !t.report;
  // 证据来自搜索缓存或父任务时显示“缓存”，不能因为任务是 live 就标成实时。
  const dataTag = evidenceDataTag(t);
  // 内容几乎相同的证据组（报告给出）：每张卡注明与哪几张相同，只算一条来源。
  const similarOf = (id: string) => t.report?.evidenceGroups?.find((g) => g.includes(id))?.filter((x) => x !== id);
  const cancel = () => void bridge.tasks.cancel(t.taskId).then((r) => !r.ok && toast(errorText(r.error.code, '取消请求没发出去，任务还在进行。')));
  const who = (id: string) => evidenceById.get(id);
  const groups = t.report?.evidenceGroups;
  const peopleLine = decisionPeopleLine(t.evidence, groups);
  const chooseLean = (key: string, label: string) => {
    const next = { ...leans, [key]: label };
    setLeans(next);
    try {
      localStorage.setItem(PREF_KEY(taskId), JSON.stringify(next));
    } catch {
      /* 只保存在本机，失败不影响 */
    }
  };

  const deepen = async () => {
    setDeepening(true);
    const r = await bridge.tasks.deepen(t.taskId);
    setDeepening(false);
    if (r.ok) onDeepened(r.data.taskId);
    // 409 的原因不止“过期”（还有检索没有全部成功、原任务未结束等），服务端消息说明了具体原因。
    else if (r.error.code === 'EVIDENCE_UNAVAILABLE') toast(r.error.message || '原来的证据不能复用，需要重新搜索。', { label: '重新搜索', run: () => onRetry(t) });
    else toast(errorText(r.error.code, r.error.message));
  };

  let footer: ReactElement;
  if (running) {
    footer = (
      <>
        <span className="t-meta grow">关闭面板也会继续整理</span>
        <Button onClick={cancel}>取消分析</Button>
      </>
    );
  } else if (t.status === 'succeeded' && t.report) {
    footer = (
      <>
        <Button size="sm" variant="text" onClick={() => navigate('quick-ask', { followUp: `关于“${t.question}”，`, qaIntent: 'new-topic' })}>继续追问</Button>
        {t.depth !== 'full' && t.evidenceComplete !== false && (
          <Button size="sm" disabled={deepening} onClick={() => void deepen()}>
            深入分析
          </Button>
        )}
        {t.depth !== 'full' && t.evidenceComplete === false && (
          <Button size="sm" title="有检索角度没有搜索成功，证据不完整，不能深入分析" onClick={() => onRetry(t)}>
            重新搜索后深入
          </Button>
        )}
        <span className="grow" />
        <Button size="sm" variant="primary" onClick={() => navigate('memory', { draft: { topic: t.question, sourceTaskId: t.taskId } })}>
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

  return (
    <PanelPage
      title="帮我拿主意"
      onBack={running ? undefined : onNewQuestion}
      onClose={close}
      tag={dataTag ? <DataTag mode={dataTag.mode} at={dataTag.at} /> : undefined}
      footer={footer}
      bodyRef={scrollRef}
    >
      {notice && <Banner tone="warn" actions={<Button size="sm" variant="text" onClick={onDismissNotice}>知道了</Button>}>{notice}</Banner>}
      {pendingBanner}
      <p className="t-heading">{t.question}</p>
      {peopleLine && <p className="people-line">{peopleLine}</p>}
      <p className="t-meta">
        {t.angles.length || '—'} 个角度 · {t.evidence.length} 条回答{dataTag?.at ? ` · 抓取 ${hhmm(dataTag.at)}` : ''}
        {t.depth === 'full' ? ' · 深入分析' : ''}
      </p>

      <TaskBanners task={t} now={now} onCancel={cancel} noun="整理结果" />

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

      {t.report && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="row">
            <p className="section-title" style={{ margin: 0 }}>看山的整理</p>
            <Tag>AI 归纳</Tag>
          </div>
          <SummaryCard report={t.report} />
          <VerificationNote v={t.report.verification} />
          <Section title="大家基本同意" items={t.report.consensus} who={who} groups={groups} onOpen={setDrawer} />
          {t.report.disagreements.map((d, i) => {
            const key = `${i}:${d.topic}`;
            return (
              <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <p className="section-title">分歧：{d.topic}</p>
                {d.sides.map((s, j) => (
                  <div key={j} className="row" style={{ alignItems: 'flex-start' }}>
                    <span className={`letter ${j === 0 ? 'letter--a' : 'letter--b'}`}>{s.label}</span>
                    <div className="grow">
                      <ClaimRow c={s.claim} who={who} groups={groups} onOpen={setDrawer} />
                    </div>
                  </div>
                ))}
                <div className="row">
                  <span className="t-meta">我更认同：</span>
                  {d.sides.map((s) => (
                    <button key={s.label} type="button" className="chip" aria-pressed={leans[key] === s.label} onClick={() => chooseLean(key, s.label)}>
                      {s.label}
                    </button>
                  ))}
                  <span className="t-meta">只保存在这台电脑上</span>
                </div>
              </div>
            );
          })}
          <Section title="少数派意见" items={t.report.minorityViews} who={who} groups={groups} onOpen={setDrawer} />
          <Section title="风险与踩坑" items={t.report.risks} who={who} groups={groups} onOpen={setDrawer} />
          <Section title="适用条件" items={t.report.applicability} who={who} groups={groups} onOpen={setDrawer} />
          {t.report.limitations.length > 0 && (
            <div className="banner banner--neutral">
              <strong style={{ fontSize: 13 }}>局限</strong>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {t.report.limitations.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          )}
          {invalidCount > 0 && <p className="t-meta">{invalidCount} 条引用无效，已隐藏。</p>}
          <p className="t-meta">高赞不等于正确；以上是知乎用户观点的归纳，不是事实结论。</p>
        </div>
      )}

      {t.evidence.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="row">
            <p className="section-title" style={{ margin: 0 }}>知友们的原话 · {t.evidence.length} 条</p>
            <span className="t-meta">摘录不是全文</span>
          </div>
          {t.evidence.map((e) => (
            <EvidenceCard key={e.evidenceId} e={e} onOpenUrl={openUrl} similarTo={similarOf(e.evidenceId)} />
          ))}
        </div>
      )}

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
              {t.evidence.filter((e) => e.evidenceId === drawer).map((e) => (
                <EvidenceCard key={e.evidenceId} e={e} onOpenUrl={openUrl} similarTo={similarOf(e.evidenceId)} />
              ))}
            </div>
          </div>
        </>
      )}
    </PanelPage>
  );
}
