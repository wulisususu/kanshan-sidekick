/** 今日看山报可用的公共能力（由 core 提供，不要在模块内自建 HTTP 客户端或计数器）。 */
import type { TtlCache } from '../../core/cache.js';
import type { Clock } from '../../core/http.js';
import type { QuotaManager } from '../../core/quota.js';
import type { HotTopic } from '../../core/types.js';
import type { ZhihuPort } from '../../core/zhihu/port.js';

export interface BriefDeps {
  zhihu: ZhihuPort;
  quota: QuotaManager;
  /** 热榜共享缓存（namespace 'daily-brief'，持久化到 SQLite）。 */
  cache: TtlCache<HotTopic[]>;
  clock: Clock;
}
