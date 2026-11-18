/**
 * 事件 → 任务快照（API-10）。快照只由事件归并得出，保证 SSE 与 GET 快照一致，
 * 也让关闭面板、断线重连、应用重启后都能按 taskId 恢复到同一个结果。
 */
import type { TaskEventPayloads, TaskEventType, TaskKind, TaskSnapshot } from '../types.js';
import type { StoredEvent } from './types.js';

export function initialSnapshot(taskId: string, kind: TaskKind, createdAt: string): TaskSnapshot {
  return {
    taskId,
    kind,
    status: 'submitting',
    stage: null,
    createdAt,
    updatedAt: createdAt,
    evidence: [],
    report: null,
    answer: null,
    sources: [],
    answerProvider: null,
    answerStatus: null,
    sourceStatus: null,
    qilvNarration: null,
    qilvEvent: null,
    error: null,
  };
}

function is<T extends TaskEventType>(e: StoredEvent, type: T): e is StoredEvent & { data: TaskEventPayloads[T] } {
  return e.type === type;
}

export function applyEvent(s: TaskSnapshot, e: StoredEvent): TaskSnapshot {
  const next: TaskSnapshot = { ...s, updatedAt: e.occurredAt };
  if (is(e, 'task.status')) {
    next.status = e.data.status;
    next.stage = e.data.stage;
  } else if (is(e, 'analysis.stage')) {
    next.stage = e.data.stage;
  } else if (is(e, 'decision.evidence')) {
    const seen = new Set(s.evidence.map((x) => x.evidenceId));
    next.evidence = [...s.evidence, ...e.data.items.filter((x) => !seen.has(x.evidenceId))];
  } else if (is(e, 'decision.report')) {
    next.report = e.data.report;
  } else if (is(e, 'ask.answer.delta')) {
    next.answer = (s.answer ?? '') + e.data.text;
  } else if (is(e, 'ask.sources')) {
    next.sources = e.data.sources;
    next.sourceStatus = e.data.sourceStatus;
  } else if (is(e, 'ask.meta')) {
    next.answerProvider = e.data.answerProvider;
    next.answerStatus = e.data.answerStatus;
  } else if (is(e, 'qilv.line')) {
    // 奇旅讲解：逐句追加，按 index 去重（SSE 重放/重复帧不重复入快照）
    const lines = s.qilvNarration?.lines ?? [];
    if (!lines.some((l) => l.index === e.data.index)) next.qilvNarration = { lines: [...lines, e.data] };
  } else if (is(e, 'qilv.sources')) {
    next.sources = e.data.sources;
  } else if (is(e, 'qilv.event')) {
    next.qilvEvent = e.data;
  } else if (is(e, 'task.done')) {
    next.status = e.data.status;
    if (e.data.status === 'cancelled' && s.answerStatus === 'running') next.answerStatus = 'cancelled';
  } else if (is(e, 'task.error')) {
    next.status = 'failed';
    next.error = { code: e.data.code, message: e.data.message, retryable: e.data.retryable };
    if (s.answerStatus === 'running') next.answerStatus = 'failed';
  }
  // decision.plan / search.progress 只驱动实时 UI，不进入快照。
  return next;
}
