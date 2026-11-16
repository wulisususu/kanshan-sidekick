import type { DataMode } from '../../../shared/api/types';

export function hhmm(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function dateLabel(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 数值缺失显示“—”，绝不显示 0（DESIGN_SPEC 第 3 节）。 */
export function count(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  if (n >= 10000) return `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}万`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export const author = (name: string | null | undefined): string => (name && name.trim() ? name : '匿名用户');

export const dataModeLabel = (mode: DataMode, at: string | null | undefined): string =>
  mode === 'mock' ? '演示数据' : mode === 'cache' ? `缓存 · ${hhmm(at)}` : `实时 · ${hhmm(at)}`;

export function errorText(code: string | undefined, fallback?: string): string {
  switch (code) {
    case 'NETWORK_ERROR':
      return '网络断开了。联网后再试一次。';
    case 'QUOTA_EXHAUSTED':
      return '今天的调用次数用完了，明天再来，或者先看看已有的内容。';
    case 'RATE_LIMITED':
      return '请求有点频繁，稍等一会儿再试。';
    case 'UPSTREAM_UNAVAILABLE':
      return '知乎或模型服务暂时不可用，稍后再试。';
    case 'FEATURE_DISABLED':
      return '这个功能暂未开放。';
    case 'AUTH_REQUIRED':
      return '连接已过期，正在重新连接。';
    case 'VALIDATION_ERROR':
      return fallback || '内容不太对，检查一下再提交。';
    case 'ZHIHU_NOT_BOUND':
      return '还没有绑定知乎账号（或还没确认），到 设置 › 知乎账号 完成绑定。';
    case 'ACCESS_CODE_REQUIRED':
      return '需要体验码：到 设置 › 体验码 填写（体验码缺失、填错或已停用）。';
    case 'ZHIHU_AUTH_EXPIRED':
      return '知乎授权已过期，到 设置 › 知乎账号 重新授权。';
    default:
      return fallback || '出了点问题，稍后再试。';
  }
}
