/**
 * 知乎开放平台适配器接口（队长维护）。业务模块只依赖这个接口，不直接发 HTTP。
 *
 * 字段说明来自 M0 实测（spike/M0_验证报告.md）与 http-api.md：
 * - 适配器负责鉴权头（Bearer Access Secret + X-Request-Timestamp）、超时、错误码翻译（UpstreamError）；
 * - 返回值是“已解析但未加工”的上游数据：缺失字段保持 null，不补造；标题后缀、空作者等由业务 mapper 处理；
 * - 不在这里做缓存和额度扣减：调用方先 QuotaManager.consume()，再通过 TtlCache 调用适配器。
 */

export interface ZhihuHotListItem {
  title: string;
  url: string;
  thumbnailUrl: string | null;
  summary: string | null;
}

export interface ZhihuCommentInfo {
  authorName: string | null;
  content: string;
  likeCount: number | null;
}

export interface ZhihuSearchItem {
  /** 末尾通常带 " - 知乎"。 */
  title: string;
  contentType: string | null;
  contentText: string | null;
  url: string;
  /** 与回答 ID 不同，不能当 answerId 使用。 */
  contentId: string | null;
  voteUpCount: number | null;
  commentCount: number | null;
  authorName: string | null;
  authorHeadline: string | null;
  authorBadgeText: string | null;
  authorityLevel: string | null;
  commentInfoList: ZhihuCommentInfo[];
  createTime: string | null;
  editTime: string | null;
}

export interface ZhihuQuestionAnswer {
  contentType: string | null;
  contentToken: string | null;
  url: string;
  summary: string | null;
}

export interface ZhihuChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** 直答流式片段。reasoning 只用于驱动角色状态，绝不把原文透传给客户端（规范 0.7）。 */
export type ZhihuChatChunk = { type: 'answer'; text: string } | { type: 'reasoning' } | { type: 'done' };

export type ZhihuDirectModel = 'zhida-fast-1p5' | 'zhida-thinking-1p5' | 'zhida-agent';

export interface ZhihuQuotaInfo {
  apiId: string;
  totalQuota: number | null;
  totalUsed: number | null;
  remainingQuota: number | null;
}

export interface ZhihuPort {
  /** hot_list，limit ≤ 30。 */
  hotList(opts: { limit: number }, signal?: AbortSignal): Promise<ZhihuHotListItem[]>;
  /** zhihu_search，count ≤ 10。 */
  search(opts: { query: string; count: number }, signal?: AbortSignal): Promise<ZhihuSearchItem[]>;
  /** question_answers，limit ≤ 50；消耗紧缺的 question_discovery 额度。 */
  questionAnswers(opts: { questionUrl: string; limit: number }, signal?: AbortSignal): Promise<ZhihuQuestionAnswer[]>;
  /** 知乎直答（OpenAI 兼容流）；不遵循 system 指令输出 JSON，不承担结构化输出。只有上游正常结束才产出 done 并正常完成，提前断流必须抛错。 */
  directChat(opts: { model: ZhihuDirectModel; messages: ZhihuChatMessage[] }, signal?: AbortSignal): AsyncIterable<ZhihuChatChunk>;
  /** 官方 quota（显示有延迟），只用于校准本地计数。 */
  quota(apiId: string, signal?: AbortSignal): Promise<ZhihuQuotaInfo>;
}
