/**
 * 带额度与缓存的知乎搜索（队长维护）。V1.2 §5.3：搜索按规范化查询缓存 1–6 小时；同一查询并发合并为一次上游调用。
 * 调用顺序固定：缓存命中直接返回（不扣额度）→ 未命中先 quota.consume('zhihuSearch') → 再调用适配器。
 * 返回真实的抓取时间 storedAt，调用方据此填写 capturedAt，不能把缓存说成实时。
 */
import { TtlCache } from '../cache.js';
import type { Clock } from '../http.js';
import type { QuotaManager } from '../quota.js';
import { normalizeQuery, truncate } from '../text.js';
import type { ZhihuPort, ZhihuSearchItem } from './port.js';
import { UpstreamError } from '../errors.js';
import { zhihuConfigured } from './unconfigured.js';

export interface SearchResult {
  items: ZhihuSearchItem[];
  /** 本批结果真实的抓取时间（毫秒）。 */
  storedAt: number;
  fromCache: boolean;
}

/** 搜索词上限：拖入的长文本不能原样作为搜索词（知乎搜索对长查询效果差）。 */
export const SEARCH_QUERY_MAX = 100;

export class CachedZhihuSearch {
  private readonly cache: TtlCache<{ items: ZhihuSearchItem[] }>;

  constructor(
    private readonly deps: { zhihu: ZhihuPort; quota: QuotaManager; clock: Clock },
    private readonly ttlMs = 60 * 60_000,
  ) {
    this.cache = new TtlCache('zhihu-search', deps.clock, { max: 500 });
  }

  async search(rawQuery: string, count: number, signal?: AbortSignal): Promise<SearchResult> {
    const query = truncate(rawQuery.replace(/\s+/g, ' ').trim(), SEARCH_QUERY_MAX).replace(/…$/, '');
    if (!zhihuConfigured(this.deps.zhihu)) throw new UpstreamError('zhihu', 'not_configured', null, '知乎搜索尚未接入');
    const key = `${count}:${normalizeQuery(query)}`;
    // 并发请求共享同一次上游调用，所以加载本身不绑定某一个调用方的 signal（避免一个任务取消连带其他任务失败）；
    // 调用方取消时只是不再等待。额度在发请求前已扣，取消不会产生额外消耗。
    const load = this.cache.getOrLoad(
      key,
      async () => {
        this.deps.quota.consume({ resource: 'zhihuSearch' });
        return { items: await this.deps.zhihu.search({ query, count }) };
      },
      { ttlMs: this.ttlMs },
    );
    const r = await abortable(load, signal);
    return { items: r.value.items, storedAt: r.storedAt, fromCache: !r.fresh };
  }
}

/** 等待 promise，signal 中止时立即以 AbortError 结束（不取消底层 promise）。 */
export function abortable<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) {
    p.catch(() => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}
