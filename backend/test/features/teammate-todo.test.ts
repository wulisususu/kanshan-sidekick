/**
 * 队友 A / B / C 的 live 实现验收清单（规范 §10「必须测试」）。
 * 实现对应功能时把 it.todo 改成真实测试；不要删除条目。可以注入假的 ZhihuPort：
 *   makeApp({ KANSHAN_MODE: 'live' }, { zhihu: fakeZhihu })
 */
import { describe, it } from 'vitest';

describe('队友 A：今日看山报 live（features/daily-brief）', () => {
  it.todo('hot_list → HotTopic：去 utm、questionId 解析失败为 null、summary/thumbnailUrl 为空时 null');
  it.todo('rank 为本次列表顺序，fetchedAt 为真实采集时间，最多 30 条');
  it.todo('缓存命中 → dataMode=cache；上游失败有旧缓存 → stale=true + dataMode=cache');
  it.todo('上游失败且无缓存 → 503 BRIEF_UNAVAILABLE；上游返回空 → 200 items=[]');
  it.todo('并发请求只调用一次 hot_list，并扣减 hotList 额度');
});

describe('队友 B：高赞题包（features/high-vote-game）', () => {
  it.todo('只从 /question/{qid}/answer/{aid} 解析关系，ContentID 不当 answerId');
  it.todo('两条回答同 questionId、不同 answerId；高赞 ≥ 20 且 ≥ 低赞 × 3');
  it.todo('缺票数、无效 URL、不完整字段一律淘汰');
  it.todo('没有合格题 → questions=[]；GET 不触发任何 ZhihuPort 调用');
  it.todo('题包含 capturedAt 与 sourceRefs，可追溯到实际知乎响应');
});

describe('队友 C：随手问业务（features/quick-ask）', () => {
  it.todo('mapSources：可信 URL、去 " - 知乎"、作者为空保持 null、赞同数缺失为 null、摘录截断');
  it.todo('mapSources：按 URL 去重，顺序稳定，最多若干条');
  it.todo('仅回答 / 仅来源 / 直答降级时 answerStatus、sourceStatus 各自独立');
  it.todo('不透传 reasoning_content 与模型提示词');
});
