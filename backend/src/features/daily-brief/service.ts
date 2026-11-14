/**
 * 今日看山报服务（队友 A 负责，规范 API-04）。
 *
 * BriefService 是路由与实现之间的唯一接口：路由根据数据模式选择 Mock 或 Live 实现。
 * 返回值里的 dataMode 必须如实：现取 live，缓存 cache（data.stale 标明是否过期），演示 mock。
 */
import { AppError, UpstreamError } from '../../core/errors.js';
import { iso } from '../../core/http.js';
import type { MockData, MockProfile } from '../../core/mock.js';
import type { BriefData, DataMode, HotTopic } from '../../core/types.js';
import { zhihuConfigured } from '../../core/zhihu/unconfigured.js';
import type { BriefDeps } from './deps.js';
import { HOT_LIST_MAX, mapHotList } from './mapper.js';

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

/** 热榜共享缓存：10 分钟（V1.2 建议 5–10 分钟；热榜每天只有 100 次、预留 20%，取上限以拉长可用时间）。 */
export const BRIEF_TTL_MS = 10 * 60_000;
/** 上游失败时旧缓存最长可用 24 小时，更旧的视为没有缓存。 */
export const BRIEF_MAX_STALE_MS = 24 * 3600_000;
export const HOT_LIST_CACHE_KEY = 'hot_list';

/**
 * Live：真实热榜（队友 A）。
 * - deps.cache.getOrLoad：TTL 内直接用缓存（dataMode=cache）；过期后 loader 先扣 hotList 额度再调 hot_list，
 *   并发请求由 TtlCache 合并为一次上游调用；缓存持久化到 SQLite，重启后仍可兜底；
 * - 缓存里存完整的 30 条（按 limit 裁剪在返回时做），fetchedAt 取缓存条目的真实写入时间；
 * - 上游失败（含额度耗尽、未配置）有旧缓存 → dataMode=cache + stale=true；没有 → 503 BRIEF_UNAVAILABLE；
 * - 上游正常返回空 → 200 + items=[]（空热榜不是故障）。
 * 不负责“30 秒看懂”（复用决策接口），不生成官方分类。
 */
export class LiveBriefService implements BriefService {
  constructor(private readonly deps: BriefDeps) {}

  async getBrief(limit: number): Promise<BriefResult> {
    const { cache } = this.deps;
    let result;
    try {
      result = await cache.getOrLoad(HOT_LIST_CACHE_KEY, () => this.load(), { ttlMs: BRIEF_TTL_MS, staleOnError: true, maxStaleMs: BRIEF_MAX_STALE_MS });
    } catch (err) {
      throw unavailable(err);
    }
    const fetchedAt = iso(result.storedAt);
    // 旧缓存条目里的 fetchedAt 与条目写入时间一致；这里统一按条目时间重写，保证列表与外层时间一致。
    const items = result.value.slice(0, limit).map((t) => ({ ...t, fetchedAt }));
    const data: BriefData = { items, total: items.length, stale: result.stale, fetchedAt };
    return { data, dataMode: result.fresh ? 'live' : 'cache' };
  }

  private async load(): Promise<HotTopic[]> {
    const { zhihu, quota, clock } = this.deps;
    // 未接入知乎时不扣额度：调用必然失败，扣了只会让 /usage 失真。
    if (!zhihuConfigured(zhihu)) throw new UpstreamError('zhihu', 'not_configured', null, '热榜尚未接入');
    quota.consume({ resource: 'hotList' });
    const raw = await zhihu.hotList({ limit: HOT_LIST_MAX });
    return mapHotList(raw, iso(clock.now()));
  }
}

function unavailable(err: unknown): AppError {
  if (err instanceof AppError && err.code === 'QUOTA_EXHAUSTED') {
    return new AppError('BRIEF_UNAVAILABLE', { message: '今天的热榜额度已用完，也没有可用的缓存', retryable: false });
  }
  if (err instanceof UpstreamError) {
    if (err.kind === 'not_configured') return new AppError('BRIEF_UNAVAILABLE', { message: '实时热榜尚未接入，也没有缓存', retryable: false });
    if (err.kind === 'auth') return new AppError('BRIEF_UNAVAILABLE', { message: '热榜服务鉴权失败，也没有缓存', retryable: false });
    if (err.kind === 'rate_limit') return new AppError('BRIEF_UNAVAILABLE', { message: '热榜请求受限，也没有缓存，请稍后再试' });
  }
  return new AppError('BRIEF_UNAVAILABLE');
}
