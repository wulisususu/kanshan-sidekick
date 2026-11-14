/**
 * 来源卡业务映射（队友 C 实现）：ZhihuSearchItem → SourceCard。
 *
 * TODO(队友 C)：
 * - url 用 sanitizeZhihuUrl 清洗，不可信的条目丢弃；按 url 去重；
 * - title 用 stripZhihuTitleSuffix 去掉 " - 知乎"；
 * - authorName 为空保持 null（前端显示“匿名用户”），不从其他记录猜测；
 * - excerpt 截断为短摘录（不是全文），voteUpCount 缺失为 null（不是 0）；
 * - capturedAt 为本次检索的真实时间；
 * - 最多返回若干条（建议 3–5），顺序稳定。
 * 引擎调用它后推送 ask.sources：有结果 sourceStatus=available；空数组 empty；抛错 failed。
 */
import type { SourceCard } from '../../core/types.js';
import type { ZhihuSearchItem } from '../../core/zhihu/port.js';

export function mapSources(_items: ZhihuSearchItem[], _question: string, _capturedAt: string): SourceCard[] {
  throw new Error('mapSources 尚未实现（队友 C）');
}
