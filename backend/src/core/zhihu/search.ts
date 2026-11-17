/**
 * 带额度与缓存的知乎搜索（队长维护）。V1.2 §5.3：搜索按规范化查询缓存 1–6 小时；同一查询并发合并为一次上游调用。
 * 调用顺序固定：缓存命中直接返回（不扣额度）→ 未命中先 quota.consume('zhihuSearch') → 再调用适配器。
 * 调用方取消：只有同一查询的所有等待者都取消了，才中止底层知乎请求。
 * 返回真实的抓取时间 storedAt，调用方据此填写 capturedAt，不能把缓存说成实时。
 */
import { TtlCache, type CacheEntry } from '../cache.js';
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

/** 一次进行中的上游搜索：同一查询的并发调用方共享，最后一个等待者取消时才中止上游请求。 */
interface Inflight {
  promise: Promise<CacheEntry<{ items: ZhihuSearchItem[] }>>;
  controller: AbortController;
  waiters: number;
}

export class CachedZhihuSearch {
  private readonly cache: TtlCache<{ items: ZhihuSearchItem[] }>;
  private readonly inflight = new Map<string, Inflight>();

  constructor(
    private readonly deps: { zhihu: ZhihuPort; quota: QuotaManager; clock: Clock },
    private readonly ttlMs = 60 * 60_000,
  ) {
    this.cache = new TtlCache('zhihu-search', deps.clock, { max: 500 });
  }

  async search(rawQuery: string, count: number, signal?: AbortSignal): Promise<SearchResult> {
    const query = truncate(rawQuery.replace(/\s+/g, ' ').trim(), SEARCH_QUERY_MAX).replace(/…$/, '');
    if (!zhihuConfigured(this.deps.zhihu)) throw new UpstreamError('zhihu', 'not_configured', null, '知乎搜索尚未接入');
    if (signal?.aborted) throw signal.reason;
    const key = `${count}:${normalizeQuery(query)}`;
    const hit = this.cache.peek(key);
    if (hit && this.deps.clock.now() - hit.storedAt < this.ttlMs) return { items: hit.value.items, storedAt: hit.storedAt, fromCache: true };

    // 并发请求共享同一次上游调用。上游请求用自己的 AbortController，不绑定某一个调用方的 signal：
    // 一个调用方取消只是不再等待，不影响仍在等待同一搜索的其他调用方；所有等待者都取消了才中止上游请求
    // （额度在发请求前已扣，中止不会退回，也不会产生额外消耗）。
    let job = this.inflight.get(key);
    if (!job) {
      const controller = new AbortController();
      const promise = (async () => {
        this.deps.quota.consume({ resource: 'zhihuSearch' });
        const items = await this.deps.zhihu.search({ query, count }, controller.signal);
        return this.cache.set(key, { items });
      })();
      const created: Inflight = { promise, controller, waiters: 0 };
      promise
        .finally(() => {
          if (this.inflight.get(key) === created) this.inflight.delete(key);
        })
        .catch(() => undefined);
      this.inflight.set(key, created);
      job = created;
    }
    job.waiters++;
    let gaveUp = false;
    try {
      const entry = await abortable(job.promise, signal);
      return { items: entry.value.items, storedAt: entry.storedAt, fromCache: false };
    } catch (err) {
      gaveUp = signal?.aborted ?? false;
      throw err;
    } finally {
      job.waiters--;
      if (gaveUp && job.waiters === 0 && !job.controller.signal.aborted) {
        // 没有人再等这次搜索：中止上游请求，并让之后的调用方重新发起，而不是加入一个已中止的请求。
        if (this.inflight.get(key) === job) this.inflight.delete(key);
        job.controller.abort(signal?.reason);
      }
    }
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
