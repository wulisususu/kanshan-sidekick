import { describe, expect, it } from 'vitest';
import type { SourceCard, ZhihuEvidence } from '../api/types';
import { decisionPeopleLine, dedupeReposts, doneBubbleText, evidencePeople, reportMetaLine, sourcePeopleLine } from '../people';

const ev = (evidenceId: string, authorName: string | null): ZhihuEvidence => ({
  evidenceId,
  sourceType: 'answer',
  questionId: '1',
  answerId: evidenceId,
  questionTitle: '问题',
  url: `https://www.zhihu.com/question/1/answer/${evidenceId}`,
  excerpt: '摘录',
  authorName,
  authorHeadline: null,
  authorBadgeText: null,
  voteUpCount: 1,
  commentCount: 0,
  featuredComments: [],
  authorityLevel: null,
  createTime: null,
  editTime: null,
  capturedAt: '2026-11-20T00:00:00Z',
});

const src = (authorName: string | null, n: number): SourceCard => ({
  title: `来源 ${n}`,
  url: `https://www.zhihu.com/question/${n}/answer/${n}`,
  authorName,
  voteUpCount: n,
  excerpt: null,
  capturedAt: null,
});

describe('知友人数（A1–A5）', () => {
  it('署名按名字去重，空白名字算匿名，匿名只计条数', () => {
    const list = [ev('E1', '甲'), ev('E2', '乙'), ev('E3', '甲'), ev('E4', null), ev('E5', '  ')];
    expect(evidencePeople(list)).toEqual({ named: 2, anonymous: 2 });
  });

  it('转载组内只保留第一条（按证据顺序），不影响组外证据', () => {
    const list = [ev('E1', '甲'), ev('E2', '搬运号'), ev('E3', '乙')];
    expect(dedupeReposts(list, [['E2', 'E1']]).map((e) => e.evidenceId)).toEqual(['E1', 'E3']);
    expect(evidencePeople(list, [['E1', 'E2']])).toEqual({ named: 2, anonymous: 0 });
    expect(evidencePeople(list, [['E9', 'E2']])).toEqual({ named: 3, anonymous: 0 });
  });

  it('拿主意头部', () => {
    expect(decisionPeopleLine([ev('E1', '甲'), ev('E2', '乙')])).toBe('看山替你翻了 2 位知友的回答');
    expect(decisionPeopleLine([ev('E1', '甲'), ev('E2', null), ev('E3', null)])).toBe('看山替你翻了 1 位知友的回答，另有 2 条匿名回答');
    expect(decisionPeopleLine([ev('E1', null)])).toBe('看山替你翻了 1 条匿名回答');
    expect(decisionPeopleLine([])).toBe('');
  });

  it('随手问来源区', () => {
    expect(sourcePeopleLine([src('甲', 1), src('乙', 2), src('甲', 3), src(null, 4), src('丙', 5)])).toBe('参考了 3 位知友的回答，另有 1 条匿名回答');
    expect(sourcePeopleLine([src('甲', 1), src('甲', 2)])).toBe('都来自同一位知友');
    expect(sourcePeopleLine([src('甲', 1)])).toBe('参考了 1 位知友的回答');
    expect(sourcePeopleLine([src(null, 1), src(null, 2)])).toBe('参考了 2 条匿名回答');
    expect(sourcePeopleLine([])).toBe('');
  });

  it('完成气泡：有署名作者时带人数，否则沿用原文案', () => {
    const base = { evidence: [], report: null, sources: [] };
    expect(doneBubbleText({ ...base, kind: 'decision', evidence: [ev('E1', '甲'), ev('E2', '乙'), ev('E3', null)] })).toBe('问到了 2 位知友的说法，点我看');
    expect(doneBubbleText({ ...base, kind: 'decision' })).toBe('分析好了，点我查看');
    expect(doneBubbleText({ ...base, kind: 'ask', sources: [src('甲', 1)] })).toBe('问到了 1 位知友的说法，点我看');
    expect(doneBubbleText({ ...base, kind: 'ask', sources: [src(null, 1)] })).toBe('回答好了，点我查看');
  });
});

describe('reportMetaLine', () => {
  it('按知友计数，转载只算一次；只有匿名时说匿名；没有回答时为空', () => {
    expect(reportMetaLine([ev('E1', '甲'), ev('E2', '乙'), ev('E3', '甲'), ev('E4', null)])).toBe('整理自 2 位知友的真实回答');
    expect(reportMetaLine([ev('E1', '甲'), ev('E2', '乙')], [['E1', 'E2']])).toBe('整理自 1 位知友的真实回答');
    expect(reportMetaLine([ev('E1', null), ev('E2', '')])).toBe('整理自 2 条匿名回答');
    expect(reportMetaLine([])).toBe('');
  });
});
