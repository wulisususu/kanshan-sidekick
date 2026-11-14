/**
 * 进程内缓存 + 请求去重（V1.2 §5.3：同一查询的并发请求合并为一次上游调用）。
 * - fresh：在 ttl 内直接返回；
 * - 过期后重新加载；加载失败且有旧值、且 staleOnError=true 时返回旧值（stale=true），让业务返回 dataMode=cache；
 * - persist=true 时写入 SQLite snapshots 表，重启后仍可作为旧缓存（例如热榜、题包）。
 * 缓存条目带真实 storedAt，业务据此填写 fetchedAt / capturedAt，不能把缓存描述成实时。
 */
import { LRUCache } from 'lru-cache';
import type { Db } from './db.js';
import type { Clock } from './http.js';

export interface CacheEntry<V> {
  value: V;
  storedAt: number;
}

export interface CacheResult<V> extends CacheEntry<V> {
  /** 本次是否由 loader 现取。 */
  fresh: boolean;
  /** 是否为加载失败后的过期旧值。 */
  stale: boolean;
}

export interface LoadOptions {
  ttlMs: number;
  staleOnError?: boolean;
  /** 旧值最长可用多久（默认 24 小时），超过则视为没有缓存。 */
  maxStaleMs?: number;
}

export class SnapshotStore {
  constructor(private readonly db: Db) {}

  get<V>(namespace: string, key: string): CacheEntry<V> | null {
    const row = this.db.prepare('SELECT value_json, stored_at FROM snapshots WHERE namespace = ? AND key = ?').get(namespace, key) as
      | { value_json: string; stored_at: number }
      | undefined;
    return row ? { value: JSON.parse(row.value_json) as V, storedAt: row.stored_at } : null;
  }

  set<V>(namespace: string, key: string, entry: CacheEntry<V>): void {
    this.db
      .prepare(
        `INSERT INTO snapshots (namespace, key, value_json, stored_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (namespace, key) DO UPDATE SET value_json = excluded.value_json, stored_at = excluded.stored_at`,
      )
      .run(namespace, key, JSON.stringify(entry.value), entry.storedAt);
  }
}

export class TtlCache<V extends object> {
  private readonly lru: LRUCache<string, CacheEntry<V>>;
  private readonly inflight = new Map<string, Promise<CacheEntry<V>>>();

  constructor(
    private readonly namespace: string,
    private readonly clock: Clock,
    opts: { max?: number; persist?: SnapshotStore | null } = {},
  ) {
    this.lru = new LRUCache({ max: opts.max ?? 500 });
    this.persist = opts.persist ?? null;
  }

  private readonly persist: SnapshotStore | null;

  peek(key: string): CacheEntry<V> | null {
    const mem = this.lru.get(key);
    if (mem) return mem;
    const disk = this.persist?.get<V>(this.namespace, key) ?? null;
    if (disk) this.lru.set(key, disk);
    return disk;
  }

  set(key: string, value: V, storedAt = this.clock.now()): CacheEntry<V> {
    const entry = { value, storedAt };
    this.lru.set(key, entry);
    this.persist?.set(this.namespace, key, entry);
    return entry;
  }

  async getOrLoad(key: string, loader: () => Promise<V>, opts: LoadOptions): Promise<CacheResult<V>> {
    const now = this.clock.now();
    const cached = this.peek(key);
    if (cached && now - cached.storedAt < opts.ttlMs) return { ...cached, fresh: false, stale: false };

    let pending = this.inflight.get(key);
    if (!pending) {
      pending = loader()
        .then((value) => this.set(key, value))
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    try {
      const entry = await pending;
      return { ...entry, fresh: true, stale: false };
    } catch (err) {
      const maxStale = opts.maxStaleMs ?? 24 * 3600_000;
      if (opts.staleOnError && cached && now - cached.storedAt <= maxStale) return { ...cached, fresh: false, stale: true };
      throw err;
    }
  }
}
