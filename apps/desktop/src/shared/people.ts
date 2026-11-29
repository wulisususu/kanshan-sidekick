/**
 * 「背后是哪些人」：把证据 / 来源换算成知友人数（桌宠主线 A1–A5）。
 * 规则：有名字的按名字去重；匿名回答无法判断是不是同一人，单独计条数，不并入人数；
 * 报告给出的转载组（evidenceGroups）内只算第一条，搬运不算多一个人的说法。
 */
import type { SourceCard, ZhihuEvidence } from './api/types';
import type { TaskView } from './task/model';

export interface PeopleCount {
  /** 不同署名作者数。 */
  named: number;
  /** 匿名回答条数。 */
  anonymous: number;
}

const nameOf = (name: string | null | undefined): string | null => {
  const t = name?.trim();
  return t ? t : null;
};

function countAuthors(names: (string | null | undefined)[]): PeopleCount {
  const named = new Set<string>();
  let anonymous = 0;
  for (const raw of names) {
    const n = nameOf(raw);
    if (n) named.add(n);
    else anonymous += 1;
  }
  return { named: named.size, anonymous };
}

/** 去掉转载组里除第一条以外的证据（按证据原顺序）。 */
export function dedupeReposts(evidence: ZhihuEvidence[], groups?: string[][] | null): ZhihuEvidence[] {
  if (!groups || groups.length === 0) return evidence;
  const dropped = new Set<string>();
  for (const g of groups) {
    const present = evidence.filter((e) => g.includes(e.evidenceId));
    for (const e of present.slice(1)) dropped.add(e.evidenceId);
  }
  return evidence.filter((e) => !dropped.has(e.evidenceId));
}

export function evidencePeople(evidence: ZhihuEvidence[], groups?: string[][] | null): PeopleCount {
  return countAuthors(dedupeReposts(evidence, groups).map((e) => e.authorName));
}

export function sourcePeople(sources: SourceCard[]): PeopleCount {
  return countAuthors(sources.map((s) => s.authorName));
}

/** 「{动词} 14 位知友的回答，另有 2 条匿名回答」「{动词} 3 条匿名回答」；都没有时返回空串。 */
function peopleLine(verb: string, c: PeopleCount): string {
  if (c.named === 0) return c.anonymous > 0 ? `${verb} ${c.anonymous} 条匿名回答` : '';
  const base = `${verb} ${c.named} 位知友的回答`;
  return c.anonymous > 0 ? `${base}，另有 ${c.anonymous} 条匿名回答` : base;
}

/** 拿主意报告头部（A1）：「看山替你翻了 14 位知友的回答」。 */
export function decisionPeopleLine(evidence: ZhihuEvidence[], groups?: string[][] | null): string {
  return peopleLine('看山替你翻了', evidencePeople(evidence, groups));
}

/** 报告页副信息：「整理自 14 位知友的真实回答」；只有匿名回答时「整理自 3 条匿名回答」。 */
export function reportMetaLine(evidence: ZhihuEvidence[], groups?: string[][] | null): string {
  const c = evidencePeople(evidence, groups);
  if (c.named > 0) return `整理自 ${c.named} 位知友的真实回答`;
  return c.anonymous > 0 ? `整理自 ${c.anonymous} 条匿名回答` : '';
}

/** 随手问来源区（A4）：「参考了 3 位知友的回答」；多条都来自同一人时如实说明。 */
export function sourcePeopleLine(sources: SourceCard[]): string {
  const c = sourcePeople(sources);
  if (c.named === 1 && c.anonymous === 0 && sources.length > 1) return '都来自同一位知友';
  return peopleLine('参考了', c);
}

/** 任务完成气泡（A5）：带上问到了几位知友；一个人都没有时沿用原文案。 */
export function doneBubbleText(view: Pick<TaskView, 'kind' | 'evidence' | 'report' | 'sources'>): string {
  const c = view.kind === 'decision' ? evidencePeople(view.evidence, view.report?.evidenceGroups) : sourcePeople(view.sources);
  if (c.named > 0) return `问到了 ${c.named} 位知友的说法，点我看`;
  return view.kind === 'decision' ? '分析好了，点我查看' : '回答好了，点我查看';
}
