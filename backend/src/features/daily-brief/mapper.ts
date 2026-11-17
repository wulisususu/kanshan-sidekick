/**
 * hot_list → HotTopic（规范 API-04 / V1.2 §4.4、§9）。
 * - url 用 sanitizeZhihuUrl 去掉 utm 等追踪参数；不可信（非 https 知乎域名、javascript: 等）的条目整条丢弃；
 * - questionId 只从 URL 解析（/question/{id}），文章或解析失败为 null；
 * - summary / thumbnailUrl 为空（上游用 "" 表示）一律 null，不是空字符串；缩略图同样只接受 https；
 * - rank 是过滤后本次列表的顺序（不是官方排名字段），fetchedAt 是真实采集时间；
 * - 标题、摘要按纯文本处理（去标签、折叠空白），不生成 AI 摘要、不补造分类。
 */
import { plainText } from '../../core/text.js';
import type { HotTopic } from '../../core/types.js';
import type { ZhihuHotListItem } from '../../core/zhihu/port.js';
import { parseZhihuRef, sanitizeZhihuUrl } from '../../core/zhihu/url.js';

/** 热榜接口上限（实测返回 30 条）。 */
export const HOT_LIST_MAX = 30;

/** 缩略图只接受 https 链接（知乎图床为 zhimg.com），其余视为缺失。 */
/**
 * 缩略图只接受知乎图片 CDN（*.zhimg.com，与桌面端 CSP 的 img-src 一致）的 https 链接；其他域名返回 null，
 * 由前端显示文字封面，而不是给出一个注定被 CSP 拦掉的链接。
 */
export function sanitizeThumbnail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    if (u.hostname !== 'zhimg.com' && !u.hostname.endsWith('.zhimg.com')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function mapHotList(items: ZhihuHotListItem[], fetchedAt: string): HotTopic[] {
  const out: HotTopic[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const url = sanitizeZhihuUrl(item.url);
    const title = plainText(item.title);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    out.push({
      rank: out.length + 1,
      questionId: parseZhihuRef(url).questionId,
      title,
      url,
      thumbnailUrl: sanitizeThumbnail(item.thumbnailUrl),
      summary: plainText(item.summary),
      fetchedAt,
    });
    if (out.length >= HOT_LIST_MAX) break;
  }
  return out;
}
