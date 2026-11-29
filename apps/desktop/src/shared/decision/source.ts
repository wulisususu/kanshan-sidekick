/**
 * 报告页按入口区分（纯函数）：
 * - 从看山报 / 高赞猜猜猜带进来的只是想了解讨论全貌：标题叫「看懂大家在聊什么」，分歧下不出选择题；
 * - 同样是这两个入口、且带来的 sourceRef.url 确实是知乎链接时，报告页给一枚「去知乎看原问题 ↗」，读完一键回知乎点赞 / 评论 / 作答。
 */
import type { DecisionSourceContext } from '../api/types';
import { isZhihuUrl } from '../zhihu/url';

export const isBrowseContext = (ctx: DecisionSourceContext | null | undefined): boolean => ctx === 'hot-topic' || ctx === 'high-vote';

export function decisionTitle(ctx: DecisionSourceContext | null | undefined): string {
  return isBrowseContext(ctx) ? '看懂大家在聊什么' : '帮我拿主意';
}

/** 「去知乎看原问题」要打开的地址；不该出现时返回 null。 */
export function zhihuBackLink(t: { sourceContext: DecisionSourceContext | null; sourceUrl: string | null }): string | null {
  return isBrowseContext(t.sourceContext) && isZhihuUrl(t.sourceUrl) ? t.sourceUrl : null;
}
