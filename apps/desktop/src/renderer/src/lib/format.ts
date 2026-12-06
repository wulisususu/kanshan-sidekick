import type { DataMode, UsageData } from '../../../shared/api/types';

export function hhmm(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 可能不在今天的时间点（例如知乎授权到期）：今天 / 明天 / 昨天只写时分，其余补上日期，跨年再补年份。
 * 只写时分会出现“绑定于 23:10；授权 23:09 到期”这种看着像已过期、其实是一个月后的歧义。
 */
export function dayTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const t = hhmm(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86_400_000);
  if (diff === 0) return `今天 ${t}`;
  if (diff === 1) return `明天 ${t}`;
  if (diff === -1) return `昨天 ${t}`;
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return d.getFullYear() === now.getFullYear() ? `${md} ${t}` : `${d.getFullYear()}年${md} ${t}`;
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

export const dataModeLabel = (mode: Exclude<DataMode, 'mock'>, at: string | null | undefined): string =>
  mode === 'cache' ? `缓存 · ${hhmm(at)}` : `实时 · ${hhmm(at)}`;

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
      return '看山服务正在维护，暂时只对部分设备开放，稍后再试。岛上的运动公园、听雨亭照常能玩。';
    case 'ZHIHU_AUTH_EXPIRED':
      return '知乎授权已过期，到 设置 › 知乎账号 重新授权。';
    default:
      return fallback || '出了点问题，稍后再试。';
  }
}

/** 今日剩余额度：只挑用户关心的几项（这台设备的随手问 / 帮我拿主意次数），没有就不显示。 */
export function quotaLine(u: UsageData | null): string | null {
  if (!u) return null;
  const left = (key: string) => u.resources.find((r) => r.key === key)?.remaining;
  const parts: string[] = [];
  const ask = left('askDevice');
  const decision = left('decisionDevice');
  if (typeof ask === 'number') parts.push(`随手问还剩 ${ask} 次`);
  if (typeof decision === 'number') parts.push(`帮我拿主意还剩 ${decision} 次`);
  return parts.length ? parts.join(' · ') : null;
}
