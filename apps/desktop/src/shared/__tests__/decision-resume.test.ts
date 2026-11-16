/**
 * 评审回归：决策页面先打开、重启恢复的任务后到时，页面要切过去（或在用户已经开始输入时提示），
 * 不能一直停在输入框让用户以为没有任务在进行。
 */
import { describe, expect, it } from 'vitest';
import { lateDecisionTask } from '../decision/resume';
import { summaryBadge } from '../decision/summary';
import { createTaskView, type TaskView } from '../task/model';

const decision = (taskId: string, status: TaskView['status'] = 'running'): TaskView => ({
  ...createTaskView({ taskId, kind: 'decision', question: '［测试替身］要不要换工作？', dataMode: 'live', createdAt: '2026-11-16T01:00:00.000Z', now: 0 }),
  status,
});

describe('lateDecisionTask：任务列表比页面晚到', () => {
  it('打开页面时列表还是空的：什么都不做；恢复的任务到了、用户没动过页面 → 切过去', () => {
    const o = { intentTaskId: null, pristine: true, dismissed: null };
    expect(lateDecisionTask({}, o)).toBeNull();
    expect(lateDecisionTask({ tsk_d1: decision('tsk_d1') }, o)).toEqual({ kind: 'switch', taskId: 'tsk_d1' });
  });

  it('入口指定的任务后到：优先切到它（即使它已经结束）', () => {
    const tasks = { tsk_old: decision('tsk_old', 'succeeded'), tsk_d2: decision('tsk_d2') };
    expect(lateDecisionTask(tasks, { intentTaskId: 'tsk_old', pristine: true, dismissed: null })).toEqual({ kind: 'switch', taskId: 'tsk_old' });
    // 用户已经动过页面：已结束的任务不提示，只提示还在进行的
    expect(lateDecisionTask({ tsk_old: decision('tsk_old', 'succeeded') }, { intentTaskId: 'tsk_old', pristine: false, dismissed: null })).toBeNull();
  });

  it('用户已经在输入或看计划：不打断，只提示；关掉提示后不再提示同一个任务', () => {
    const tasks = { tsk_d1: decision('tsk_d1') };
    expect(lateDecisionTask(tasks, { intentTaskId: null, pristine: false, dismissed: null })).toEqual({ kind: 'offer', taskId: 'tsk_d1' });
    expect(lateDecisionTask(tasks, { intentTaskId: null, pristine: false, dismissed: 'tsk_d1' })).toBeNull();
  });

  it('只有已结束的决策任务或随手问任务：不切换', () => {
    const ask = { ...decision('tsk_a1'), kind: 'ask' as const };
    expect(lateDecisionTask({ tsk_d1: decision('tsk_d1', 'failed'), tsk_a1: ask }, { intentTaskId: null, pristine: true, dismissed: null })).toBeNull();
  });
});

describe('summaryBadge：顶部总结的核对标记', () => {
  it('只有 checked / revised 标为已核对；withheld 按系统说明显示；其余都标“总结未核对”', () => {
    expect(summaryBadge({ status: 'checked', removed: 0, uncertain: 0, summary: 'checked' })).toMatchObject({ tone: 'ok', label: '已核对' });
    expect(summaryBadge({ status: 'checked', removed: 1, uncertain: 0, summary: 'revised' })).toMatchObject({ tone: 'ok', label: '已按核对结果改写' });
    expect(summaryBadge({ status: 'checked', removed: 1, uncertain: 0, summary: 'withheld' })).toMatchObject({ tone: 'warn', systemNote: true });
    for (const v of [undefined, { status: 'unavailable' as const, removed: 0, uncertain: 0 }, { status: 'checked' as const, removed: 0, uncertain: 0 }, { status: 'checked' as const, removed: 0, uncertain: 0, summary: 'unchecked' as const }]) {
      expect(summaryBadge(v)).toMatchObject({ tone: 'warn', label: '总结未核对', systemNote: false });
    }
  });
});
