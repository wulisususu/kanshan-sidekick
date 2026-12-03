/**
 * 决策报告的跟进动作（契约 V1.3 DecisionReport.followUp）：一个报告最多一个。
 * 动作只把用户带回已有的确认流程（可编辑问题 → 检索计划 → 开始分析），不自动发起检索；原报告保留，新一轮可以返回对照。
 */
import type { DecisionDepth, DecisionFollowUp, DecisionReport } from '../api/types';
import { TEXT_LIMIT } from '../text/limit';

const MAX_QUESTIONS = 3;
const MAX_ITEM = 60;
const clean = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && Array.from(t).length <= MAX_ITEM ? t : null;
};

/** 读取报告里的跟进动作；旧快照没有、或字段不合格（不认识的 kind、空问题）时返回 null，报告照常展示。 */
export function readFollowUp(report: Pick<DecisionReport, 'followUp'> | null | undefined): DecisionFollowUp | null {
  const fu = report?.followUp as unknown;
  if (!fu || typeof fu !== 'object') return null;
  const f = fu as Record<string, unknown>;
  if (f.kind === 'clarify' && Array.isArray(f.questions)) {
    const questions = [...new Set(f.questions.map(clean).filter((q): q is string => q !== null))].slice(0, MAX_QUESTIONS);
    if (!questions.length) return null;
    return { kind: 'clarify', questions, source: f.source === 'tradeoff' ? 'tradeoff' : 'analysis' };
  }
  if (f.kind === 'search') {
    const subQuestion = clean(f.subQuestion);
    return subQuestion ? { kind: 'search', subQuestion } : null;
  }
  return null;
}

export interface FollowUpCopy {
  title: string;
  lead: string;
  items: string[];
  action: string;
}

/** 报告里的跟进卡片文案。精简档判断的证据缺口写“本次报告未覆盖”（只读了部分回答，不说“知乎上没有”）。 */
export function followUpCopy(fu: DecisionFollowUp, depth: DecisionDepth): FollowUpCopy {
  if (fu.kind === 'clarify') {
    return fu.source === 'tradeoff'
      ? { title: '补充条件', lead: '还差这些条件才能算清：', items: fu.questions, action: '补充条件' }
      : { title: '补充条件', lead: '这个条件会改变结论，说清楚后看山可以给你更具体的判断：', items: fu.questions, action: '补充条件' };
  }
  return {
    title: depth === 'compact' ? '本次报告未覆盖' : '这些回答没有覆盖',
    lead: depth === 'compact' ? '你问到的这一点，下面的观点还没有具体回答：' : '你问到的这一点，已读的回答里没人具体谈到：',
    items: [fu.subQuestion],
    action: '补查这个问题',
  };
}

/**
 * 补查用的新问题：子问题放在前面（检索计划优先围绕它），原问题作为背景。超过输入上限时截短背景，子问题完整保留。
 * 例：「怎么和父母说（背景：毕业了，回老家考公还是留在大城市？）」
 */
export function searchQuestion(original: string, subQuestion: string): string {
  const head = subQuestion.trim();
  const bg = original.trim();
  if (!bg || bg === head) return head;
  const wrap = (b: string) => `${head}（背景：${b}）`;
  const full = wrap(bg);
  if (Array.from(full).length <= TEXT_LIMIT) return full;
  const room = TEXT_LIMIT - Array.from(wrap('')).length - 1;
  return wrap(`${Array.from(bg).slice(0, Math.max(0, room)).join('')}…`);
}

/** 新一轮任务 → 发起它的原报告任务（只存在本机，用来在新报告里“看上一轮报告”）。 */
const LINK_KEY = (taskId: string) => `kanshan.decision.followup.${taskId}`;

export interface FollowUpLink {
  fromTaskId: string;
  kind: DecisionFollowUp['kind'];
}

export function saveFollowUpLink(storage: Pick<Storage, 'setItem'>, taskId: string, link: FollowUpLink): void {
  try {
    storage.setItem(LINK_KEY(taskId), JSON.stringify(link));
  } catch {
    /* 只保存在本机，失败不影响 */
  }
}

export function readFollowUpLink(storage: Pick<Storage, 'getItem'>, taskId: string): FollowUpLink | null {
  try {
    const raw = storage.getItem(LINK_KEY(taskId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<FollowUpLink>;
    if (typeof v.fromTaskId !== 'string' || !v.fromTaskId || (v.kind !== 'clarify' && v.kind !== 'search')) return null;
    return { fromTaskId: v.fromTaskId, kind: v.kind };
  } catch {
    return null;
  }
}
