/**
 * 今日看山报服务（队友 A 负责，规范 API-04）。
 *
 * BriefService 是路由与实现之间的唯一接口：路由根据数据模式选择 Mock 或 Live 实现。
 * 返回值里的 dataMode 必须如实：现取 live，缓存 cache（data.stale 标明是否过期），演示 mock。
 */
import { AppError } from '../../core/errors.js';
import type { MockData, MockProfile } from '../../core/mock.js';
import type { BriefData, DataMode } from '../../core/types.js';
import type { BriefDeps } from './deps.js';

export interface BriefResult {
  data: BriefData;
  dataMode: DataMode;
}

export interface BriefService {
  /** limit 已由路由按契约校验为 1–30。无条目返回 200 + items=[]；无实时结果且无缓存抛 BRIEF_UNAVAILABLE。 */
  getBrief(limit: number): Promise<BriefResult>;
}

/** Mock：共享 fixtures（contracts/mock/fixtures/brief-*.json）。 */
export class MockBriefService implements BriefService {
  constructor(
    private readonly mock: MockData,
    private readonly profile: MockProfile,
  ) {}

  async getBrief(limit: number): Promise<BriefResult> {
    if (this.profile.brief === 'unavailable') throw new AppError('BRIEF_UNAVAILABLE');
    const data = this.mock.brief(this.profile.brief);
    data.items = data.items.slice(0, limit);
    data.total = data.items.length;
    return { data, dataMode: 'mock' };
  }
}

/**
 * Live：真实热榜。TODO(队友 A)：按下列步骤实现，并补齐 test/features/daily-brief.test.ts 中的 todo 用例。
 *
 * 1. 用 deps.cache.getOrLoad('hot_list', loader, { ttlMs: 5–10 分钟, staleOnError: true })：
 *    - loader 内先 deps.quota.consume({ resource: 'hotList' })，再 deps.zhihu.hotList({ limit: 30 })；
 *    - 并发请求由 TtlCache 合并成一次上游调用；缓存持久化到 SQLite，重启后仍可作为旧缓存。
 * 2. 映射 ZhihuHotListItem → HotTopic（mapper.ts）：
 *    - url 用 core/zhihu/url.ts 的 sanitizeZhihuUrl 去掉 utm，不可信则丢弃该条；
 *    - questionId 用 parseZhihuRef 解析，失败为 null；summary / thumbnailUrl 为空时 null（不是空字符串）；
 *    - rank 为本次列表顺序（不是官方排名字段），fetchedAt 为真实采集时间（缓存条目的 storedAt）。
 * 3. 结果：fresh → dataMode=live, stale=false；缓存命中 → dataMode=cache, stale=false；
 *    上游失败用旧缓存 → dataMode=cache, stale=true；无缓存 → 抛 AppError('BRIEF_UNAVAILABLE')。
 * 4. 按 limit 裁剪 items，total = items.length；空列表返回 200。
 * 不负责“30 秒看懂”（复用决策接口），不生成官方分类。
 */
export class LiveBriefService implements BriefService {
  constructor(private readonly deps: BriefDeps) {}

  async getBrief(_limit: number): Promise<BriefResult> {
    void this.deps;
    throw new AppError('BRIEF_UNAVAILABLE', { message: '实时热榜尚未接入，也没有缓存' });
  }
}
