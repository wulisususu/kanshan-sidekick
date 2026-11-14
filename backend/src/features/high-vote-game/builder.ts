/**
 * 题包生成（队友 B 实现；每日刷新由队长统一调度，规范 API-05 / V1.2 §4.6.1、§7.4）。
 *
 * TODO(队友 B)：
 * 1. 选题：hot_list（复用看山报缓存）+ 经典问题清单；
 * 2. 每题 zhihu_search ×1（标题去掉 " - 知乎" 后精确匹配；先 quota.consume({ resource: 'zhihuSearch' })）；
 * 3. 只用 parseZhihuRef 从 /question/{qid}/answer/{aid} 解析关系，保留同 questionId、不同 answerId 的回答；
 *    禁止用 ContentID 当 answerId；
 * 4. 过滤：较高赞 ≥ 20 且 ≥ 较低赞 × 3；缺票数、无效 URL、不完整字段一律淘汰；
 * 5. 产出 GameQuestion（qualityStatus='valid'，capturedAt 为真实抓取时间，sourceRefs 为两条回答 URL），
 *    随机决定 A/B 顺序，correctOptionId 指向高赞项；
 * 6. 返回 StoredPack，由调度方 PackStore.save()。题包没有合格题时返回 questions=[]。
 */
import type { QuotaManager } from '../../core/quota.js';
import type { ZhihuPort } from '../../core/zhihu/port.js';
import type { StoredPack } from './store.js';

export interface BuildPackDeps {
  zhihu: ZhihuPort;
  quota: QuotaManager;
  now(): number;
}

export async function buildQuestionPack(_deps: BuildPackDeps, _opts: { maxQuestions: number }): Promise<StoredPack> {
  throw new Error('buildQuestionPack 尚未实现（队友 B）');
}
