import { describe, expect, it } from 'vitest';
import { followUpCopy, readFollowUp, readFollowUpLink, saveFollowUpLink, searchQuestion } from '../decision/follow-up';
import { TEXT_LIMIT } from '../text/limit';

describe('报告跟进动作（DecisionReport.followUp）', () => {
  it('旧快照没有 followUp、字段不合格时按正常报告展示（返回 null）', () => {
    expect(readFollowUp(null)).toBeNull();
    expect(readFollowUp({})).toBeNull();
    for (const bad of [{ kind: 'clarify', questions: [] }, { kind: 'clarify', questions: ['  '] }, { kind: 'search', subQuestion: '' }, { kind: 'buy' }, 'clarify', { kind: 'clarify', questions: 'x' }]) {
      expect(readFollowUp({ followUp: bad as never })).toBeNull();
    }
  });

  it('clarify 最多 3 个、去重、去空白；source 缺失按 analysis', () => {
    const fu = readFollowUp({ followUp: { kind: 'clarify', questions: [' a？', 'a？', 'b？', 'c？', 'd？'] } as never });
    expect(fu).toEqual({ kind: 'clarify', questions: ['a？', 'b？', 'c？'], source: 'analysis' });
  });

  it('文案：取舍缺参写“还差这些条件才能算清”；精简档的证据缺口写“本次报告未覆盖”', () => {
    expect(followUpCopy({ kind: 'clarify', questions: ['每周或每月去公司几天？'], source: 'tradeoff' }, 'compact')).toMatchObject({ lead: '还差这些条件才能算清：', action: '补充条件' });
    const s = followUpCopy({ kind: 'search', subQuestion: '怎么和父母说' }, 'compact');
    expect(s).toMatchObject({ title: '本次报告未覆盖', items: ['怎么和父母说'], action: '补查这个问题' });
    expect(followUpCopy({ kind: 'search', subQuestion: '怎么和父母说' }, 'full').title).not.toContain('本次报告');
  });

  it('补查问题：子问题在前、原问题作背景；超长时截背景，子问题完整、总长不超过输入上限', () => {
    expect(searchQuestion('毕业了，回老家考公还是留在大城市？想留下的话怎么和父母说？', '怎么和父母说')).toBe('怎么和父母说（背景：毕业了，回老家考公还是留在大城市？想留下的话怎么和父母说？）');
    const long = searchQuestion('很长的背景'.repeat(500), '怎么和父母说');
    expect(long.startsWith('怎么和父母说（背景：很长的背景')).toBe(true);
    expect(Array.from(long).length).toBeLessThanOrEqual(TEXT_LIMIT);
  });

  it('新一轮 → 原报告的关联只存本机；坏数据读成 null', () => {
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    saveFollowUpLink(storage, 'task_new', { fromTaskId: 'task_old', kind: 'search' });
    expect(readFollowUpLink(storage, 'task_new')).toEqual({ fromTaskId: 'task_old', kind: 'search' });
    expect(readFollowUpLink(storage, 'task_x')).toBeNull();
    m.set('kanshan.decision.followup.bad', '{"fromTaskId":1}');
    expect(readFollowUpLink(storage, 'bad')).toBeNull();
  });
});
