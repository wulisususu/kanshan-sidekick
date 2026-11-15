/**
 * 看山报文字封面（DESIGN_SPEC v1.1 §2.6）：热榜条目没有配图或图片加载失败时，用排名 + 标题关键词排版，
 * 不伪造图片。关键词只从标题本身切出来，不猜分类。
 */
const SEP = /[\s，,。．.？?！!：:；;、「」『』“”"'‘’（）()［］[\]【】《》<>…~～—\-·/|]+/u;
// 长的放前面：正则按顺序尝试，“如何”不能先于“如何看待”匹配。
const FILLER = /^(?:如何看待|怎么看待|你怎么看|对此你|如何|怎么|怎样|为什么|为何|是否|有没有|有哪些|什么|哪些|你觉得|大家|请问)/u;

/** 从标题取最多 n 个关键词（每个最多 6 字）。去掉“［示意］”前缀和问句开头。 */
export function coverWords(title: string, n = 3): string[] {
  const clean = title.replace(/^［示意］/, '');
  const out: string[] = [];
  for (const raw of clean.split(SEP)) {
    const w = raw.replace(FILLER, '').trim();
    if (Array.from(w).length < 2) continue;
    const clipped = Array.from(w).slice(0, 6).join('');
    if (!out.includes(clipped)) out.push(clipped);
    if (out.length >= n) break;
  }
  return out;
}

/** 缩略图是否来自允许的知乎图片 CDN（与构建产物 CSP img-src 一致）；不是就直接用文字封面，不去请求。 */
export function isAllowedThumb(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && (u.hostname === 'zhimg.com' || u.hostname.endsWith('.zhimg.com'));
  } catch {
    return false;
  }
}
