import type { SourceCard } from '../../../shared/api/types';

export const SOURCE_PREVIEW_COUNT = 3;

export function previewSources(sources: SourceCard[], expanded: boolean): SourceCard[] {
  return expanded ? sources : sources.slice(0, SOURCE_PREVIEW_COUNT);
}

export function distinctAuthorCount(sources: SourceCard[]): number {
  return new Set(sources.map((s) => s.authorName?.trim()).filter((name): name is string => !!name)).size;
}

/** 来源作者概况：同作者 / 多位不同作者 / 未提供；匿名来源单独计数。 */
export function sourceAuthorSummary(sources: SourceCard[]): string {
  const named = sources.filter((s) => !!s.authorName?.trim()).length;
  const distinct = distinctAuthorCount(sources);
  const anonymous = sources.length - named;
  if (distinct === 0) return anonymous > 0 ? '作者信息未提供' : '';
  const base = distinct === 1 ? '同一位作者' : `${distinct} 位不同作者`;
  return anonymous > 0 ? `${base}，另有 ${anonymous} 条匿名来源` : base;
}