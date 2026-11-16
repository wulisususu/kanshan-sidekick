import { describe, expect, it } from 'vitest';
import type { SourceCard } from '../../../../shared/api/types';
import { distinctAuthorCount, previewSources, sourceAuthorSummary } from '../sources';

const source = (authorName: string | null, n: number): SourceCard => ({
  title: `来源 ${n}`,
  url: `https://www.zhihu.com/question/${n}/answer/${n}`,
  authorName,
  voteUpCount: n,
  excerpt: null,
  capturedAt: '2026-11-14T05:50:00Z',
});

describe('随手问来源卡（P1 展开全部）', () => {
  it('默认只取前三条，展开后返回全部', () => {
    const sources = [1, 2, 3, 4, 5].map((n) => source(`答主${n}`, n));
    expect(previewSources(sources, false).map((s) => s.title)).toEqual(['来源 1', '来源 2', '来源 3']);
    expect(previewSources(sources, true)).toHaveLength(5);
  });

  it('统计不同作者，匿名来源单独说明', () => {
    const sources = [source('甲', 1), source('乙', 2), source('甲', 3), source(null, 4), source('丙', 5)];
    expect(distinctAuthorCount(sources)).toBe(3);
    expect(sourceAuthorSummary(sources)).toBe('3 位不同作者，另有 1 条匿名来源');
    expect(sourceAuthorSummary([source('甲', 1), source('甲', 2)])).toBe('同一位作者');
    expect(sourceAuthorSummary([source(null, 1), source(null, 2)])).toBe('作者信息未提供');
  });
});