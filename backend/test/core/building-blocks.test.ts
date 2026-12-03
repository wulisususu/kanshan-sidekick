import { describe, expect, it, vi } from 'vitest';
import { SnapshotStore, TtlCache } from '../../src/core/cache.js';
import { coreMigrations, openDatabase, runMigrations } from '../../src/core/db.js';
import { AppError } from '../../src/core/errors.js';
import { QuotaManager } from '../../src/core/quota.js';
import { parseZhihuRef, sanitizeZhihuUrl, stripZhihuTitleSuffix } from '../../src/core/zhihu/url.js';
import { FakeClock } from '../helpers.js';

const db = () => {
  const d = openDatabase(':memory:');
  runMigrations(d, coreMigrations);
  return d;
};

const limits = { zhihuSearch: 5000, hotList: 100, questionDiscovery: 100, zhihuDirect: 100, zhihuDirectDevice: 5, generalModel: 500, askDevice: 40, planDevice: 30, decisionDevice: 12, aiTasksPerIp: 600, discoverDevice: 20 };

describe('额度管理（V1.2 §5.3）', () => {
  it('可用预算 = 剩余 − max(5, ceil(总额 × 20%))', () => {
    const q = new QuotaManager(db(), new FakeClock(), { timeZone: 'Asia/Shanghai', reserveRatio: 0.2, reserveMin: 5, limits });
    expect(q.reserve('zhihuDirect')).toBe(20);
    expect(q.available('zhihuDirect')).toBe(80);
    expect(q.reserve('zhihuSearch')).toBe(1000);
    expect(q.reserve('zhihuDirectDevice')).toBe(0);
    const small = new QuotaManager(db(), new FakeClock(), { timeZone: 'Asia/Shanghai', reserveRatio: 0.2, reserveMin: 5, limits: { ...limits, hotList: 10 } });
    expect(small.reserve('hotList')).toBe(5);
  });

  it('设备软上限与全局额度同时扣减，耗尽时抛 QUOTA_EXHAUSTED', () => {
    const q = new QuotaManager(db(), new FakeClock(), { timeZone: 'Asia/Shanghai', reserveRatio: 0.2, reserveMin: 5, limits });
    for (let i = 0; i < 5; i++) q.consume({ resource: 'zhihuDirectDevice', deviceId: 'dev-a' });
    expect(q.used('zhihuDirect')).toBe(5);
    expect(() => q.consume({ resource: 'zhihuDirectDevice', deviceId: 'dev-a' })).toThrow(AppError);
    // 失败的扣减不留下部分计数
    expect(q.used('zhihuDirect')).toBe(5);
    q.consume({ resource: 'zhihuDirectDevice', deviceId: 'dev-b' });
    expect(q.used('zhihuDirect')).toBe(6);
    const usage = q.usage('dev-a');
    expect(usage.resources.find((r) => r.key === 'zhihuDirectDevice')).toEqual({ key: 'zhihuDirectDevice', limit: 5, used: 5, remaining: 0, scope: 'device' });
    expect(usage.degraded).toBe(true);
  });

  it('全局预留部分普通请求拿不到', () => {
    const q = new QuotaManager(db(), new FakeClock(), { timeZone: 'Asia/Shanghai', reserveRatio: 0.2, reserveMin: 5, limits: { ...limits, hotList: 10 } });
    for (let i = 0; i < 5; i++) q.consume({ resource: 'hotList' });
    expect(() => q.consume({ resource: 'hotList' })).toThrow(/额度/);
  });

  it('计数日按配置时区切分；quota 校准只会调高', () => {
    const clock = new FakeClock(Date.parse('2026-11-14T15:59:00Z')); // 上海 23:59
    const q = new QuotaManager(db(), clock, { timeZone: 'Asia/Shanghai', reserveRatio: 0.2, reserveMin: 5, limits });
    q.consume({ resource: 'zhihuSearch', amount: 3 });
    expect(q.day()).toBe('2026-11-14');
    clock.advance(2 * 60_000); // 上海次日 00:01
    expect(q.day()).toBe('2026-11-15');
    expect(q.used('zhihuSearch')).toBe(0);
    q.consume({ resource: 'zhihuSearch', amount: 2 });
    q.calibrate('zhihuSearch', 1);
    expect(q.used('zhihuSearch')).toBe(2);
    q.calibrate('zhihuSearch', 9);
    expect(q.used('zhihuSearch')).toBe(9);
  });
});

describe('缓存与请求去重', () => {
  it('ttl 内命中；并发请求合并为一次上游调用', async () => {
    const clock = new FakeClock();
    const cache = new TtlCache<{ n: number }>('t', clock);
    const loader = vi.fn(async () => ({ n: 1 }));
    const [a, b] = await Promise.all([cache.getOrLoad('k', loader, { ttlMs: 1000 }), cache.getOrLoad('k', loader, { ttlMs: 1000 })]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(a.fresh && b.fresh).toBe(true);
    const c = await cache.getOrLoad('k', loader, { ttlMs: 1000 });
    expect(c).toMatchObject({ fresh: false, stale: false, value: { n: 1 } });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('过期后加载失败：staleOnError 返回旧值并标记 stale；否则抛错', async () => {
    const clock = new FakeClock();
    const cache = new TtlCache<{ n: number }>('t', clock);
    await cache.getOrLoad('k', async () => ({ n: 1 }), { ttlMs: 1000 });
    const storedAt = clock.now();
    clock.advance(5000);
    const failing = async () => {
      throw new Error('upstream down');
    };
    const r = await cache.getOrLoad('k', failing, { ttlMs: 1000, staleOnError: true });
    expect(r).toMatchObject({ stale: true, fresh: false, storedAt, value: { n: 1 } });
    await expect(cache.getOrLoad('k', failing, { ttlMs: 1000 })).rejects.toThrow('upstream down');
    await expect(cache.getOrLoad('none', failing, { ttlMs: 1000, staleOnError: true })).rejects.toThrow('upstream down');
  });

  it('persist：重启后仍可读到旧快照（真实 storedAt）', async () => {
    const d = db();
    const clock = new FakeClock();
    const store = new SnapshotStore(d);
    await new TtlCache<{ n: number }>('brief', clock, { persist: store }).getOrLoad('hot', async () => ({ n: 7 }), { ttlMs: 1000 });
    const restarted = new TtlCache<{ n: number }>('brief', clock, { persist: store });
    expect(restarted.peek('hot')).toEqual({ value: { n: 7 }, storedAt: clock.now() });
  });
});

describe('知乎链接工具', () => {
  it('只允许 https 知乎域名，去掉 utm 等追踪参数', () => {
    expect(sanitizeZhihuUrl('https://www.zhihu.com/question/123?utm_source=x&utm_medium=openapi_platform')).toBe('https://www.zhihu.com/question/123');
    expect(sanitizeZhihuUrl('https://zhuanlan.zhihu.com/p/987?utm_medium=a#frag')).toBe('https://zhuanlan.zhihu.com/p/987');
    expect(sanitizeZhihuUrl('https://zhihu.com/question/1')).toBe('https://www.zhihu.com/question/1');
    for (const bad of ['http://www.zhihu.com/question/1', 'javascript:alert(1)', 'file:///etc/passwd', 'https://127.0.0.1/x', 'https://zhihu.com.evil.com/question/1', 'https://user:pw@www.zhihu.com/', 'https://www.zhihu.com:8443/', '', null]) {
      expect(sanitizeZhihuUrl(bad), String(bad)).toBeNull();
    }
  });

  it('问题 / 回答 ID 只从 URL 结构解析', () => {
    expect(parseZhihuRef('https://www.zhihu.com/question/123/answer/456?utm_source=a')).toEqual({ questionId: '123', answerId: '456', articleId: null });
    expect(parseZhihuRef('https://www.zhihu.com/question/123')).toEqual({ questionId: '123', answerId: null, articleId: null });
    expect(parseZhihuRef('https://www.zhihu.com/answer/456')).toEqual({ questionId: null, answerId: '456', articleId: null });
    expect(parseZhihuRef('https://zhuanlan.zhihu.com/p/789')).toEqual({ questionId: null, answerId: null, articleId: '789' });
    expect(parseZhihuRef('https://evil.com/question/1/answer/2')).toEqual({ questionId: null, answerId: null, articleId: null });
    expect(stripZhihuTitleSuffix('第一份工作怎么选？ - 知乎')).toBe('第一份工作怎么选？');
  });
});
