/**
 * 来源卡业务映射（队友 C）：ZhihuSearchItem → SourceCard（规范 API-06 / V1.2 §4.3、§9.1）。
 *
 * - url 用 sanitizeZhihuUrl 清洗（去 utm、只认 https 知乎域名），不可信的条目丢弃；按清洗后的 url 去重；
 * - title 去标签、去“ - 知乎”；清洗后为空的条目丢弃（不编造标题）；
 * - authorName 为空保持 null（前端显示“匿名用户”），不从其他记录猜测；
 * - excerpt 是截断的短摘录（不是全文），没有内容为 null；voteUpCount 缺失为 null（不是 0）；
 * - capturedAt 为这批搜索结果真实的抓取时间（命中缓存时是缓存时间）；
 * - 保持搜索返回的相关性顺序，最多 SOURCE_LIMIT 条。
 * 引擎调用它后推送 ask.sources：有结果 available；空数组 empty；搜索或映射抛错 failed。
 */
import { plainText, truncate } from '../../core/text.js';
import type { SourceCard } from '../../core/types.js';
import type { ZhihuSearchItem } from '../../core/zhihu/port.js';
import { sanitizeZhihuUrl, stripZhihuTitleSuffix } from '../../core/zhihu/url.js';

/** V1.2 §4.3：默认展示最相关的 3 条。 */
export const SOURCE_LIMIT = 3;
export const SOURCE_EXCERPT_MAX = 120;
export const SOURCE_TITLE_MAX = 80;

export function mapSources(items: ZhihuSearchItem[], _question: string, capturedAt: string, limit = SOURCE_LIMIT): SourceCard[] {
  const out: SourceCard[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (out.length >= limit) break;
    const url = sanitizeZhihuUrl(item.url);
    if (!url || seen.has(url)) continue;
    const title = stripZhihuTitleSuffix(plainText(item.title) ?? '');
    if (!title) continue;
    seen.add(url);
    const excerpt = plainText(item.contentText);
    out.push({
      title: truncate(title, SOURCE_TITLE_MAX),
      url,
      authorName: plainText(item.authorName),
      voteUpCount: typeof item.voteUpCount === 'number' && Number.isInteger(item.voteUpCount) && item.voteUpCount >= 0 ? item.voteUpCount : null,
      excerpt: excerpt ? truncate(excerpt, SOURCE_EXCERPT_MAX) : null,
      capturedAt,
    });
  }
  return out;
}
