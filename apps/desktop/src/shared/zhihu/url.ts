/** 只允许打开知乎官方 https 链接（接口规范 2.3）。主进程打开外链前、渲染进程决定要不要露出「去知乎」按钮时都用它。 */
export function isZhihuUrl(v: unknown): v is string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 2000) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && (u.hostname === 'zhihu.com' || u.hostname.endsWith('.zhihu.com'));
  } catch {
    return false;
  }
}
