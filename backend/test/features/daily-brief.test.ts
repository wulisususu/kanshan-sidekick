/**
 * 今日看山报 live（规范 API-04 / V1.2 §4.4）。注入假的 ZhihuPort 与固定时钟，不访问网络。
 * 覆盖：映射规则、limit 边界、实时 / 缓存 / 旧缓存 / 无缓存、空列表、额度、并发去重、重启后旧缓存。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mapHotList, sanitizeThumbnail } from '../../src/features/daily-brief/mapper.js';
import { BRIEF_MAX_STALE_MS, BRIEF_TTL_MS } from '../../src/features/daily-brief/service.js';
import { FakeZhihu, hotItem, zhihuError } from '../fakes.js';
import { FakeClock, expectContract, makeApp, newSession, type TestSession } from '../helpers.js';
import { buildApp } from '../../src/app.js';
import { testConfig } from '../helpers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

const brief = (s: TestSession, q = '') => app.inject({ method: 'GET', url: `/api/v1/brief${q}`, headers: s.auth });

async function liveApp(zhihu: FakeZhihu, clock = new FakeClock(), env: Record<string, string> = {}) {
  app = await makeApp({ KANSHAN_MODE: 'live', ...env }, { zhihu, clock });
  return { s: await newSession(app), clock };
}

describe('mapHotList', () => {
  const at = '2026-11-14T06:00:00Z';

  it('去 utm；questionId 只从 URL 解析，文章为 null；空摘要 / 空缩略图为 null', () => {
    const out = mapHotList(
      [
        hotItem(1),
        { title: '文章', url: 'https://zhuanlan.zhihu.com/p/123?utm_source=x', thumbnailUrl: null, summary: null },
        { title: '  多余   空白  ', url: 'https://www.zhihu.com/question/77', thumbnailUrl: 'http://insecure.example/a.jpg', summary: '   ' },
      ],
      at,
    );
    expect(out[0]).toEqual({
      rank: 1,
      questionId: '9001',
      title: '［测试替身］热榜问题 1',
      url: 'https://www.zhihu.com/question/9001',
      thumbnailUrl: 'https://pic1.zhimg.com/v2-test-1.jpg',
      summary: '［测试替身］摘要 1',
      fetchedAt: at,
    });
    expect(out[1]).toMatchObject({ rank: 2, questionId: null, url: 'https://zhuanlan.zhihu.com/p/123', thumbnailUrl: null, summary: null });
    expect(out[2]).toMatchObject({ title: '多余 空白', thumbnailUrl: null, summary: null });
  });

  it('不可信链接（javascript:、http、非知乎域名、本机地址）整条丢弃；同一链接去重；rank 连续', () => {
    const out = mapHotList(
      [
        { title: 'xss', url: 'javascript:alert(1)', thumbnailUrl: null, summary: null },
        { title: 'http', url: 'http://www.zhihu.com/question/1', thumbnailUrl: null, summary: null },
        { title: '钓鱼', url: 'https://zhihu.com.evil.example/question/2', thumbnailUrl: null, summary: null },
        { title: '本机', url: 'https://127.0.0.1/question/3', thumbnailUrl: null, summary: null },
        hotItem(4),
        { ...hotItem(4), title: '重复链接' },
        hotItem(5),
      ],
      at,
    );
    expect(out.map((t) => [t.rank, t.questionId])).toEqual([
      [1, '9004'],
      [2, '9005'],
    ]);
  });

  it('标题中的标签按纯文本处理；最多 30 条', () => {
    const many = Array.from({ length: 40 }, (_, i) => hotItem(i + 1));
    many[0] = { ...many[0]!, title: '<b>加粗</b>&amp;标题' };
    const out = mapHotList(many, at);
    expect(out).toHaveLength(30);
    expect(out[0]!.title).toBe('加粗&标题');
    expect(sanitizeThumbnail('javascript:alert(1)')).toBeNull();
  });
});

describe('GET /brief live', () => {
  it('首次实时：dataMode=live、stale=false、fetchedAt 为真实采集时间，并扣 1 次 hotList 额度', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = Array.from({ length: 30 }, (_, i) => hotItem(i + 1));
    const { s, clock } = await liveApp(zhihu);
    const r = await brief(s);
    expectContract(app, r, 'BriefData');
    expect(r.json().meta.dataMode).toBe('live');
    expect(r.json().data).toMatchObject({ total: 30, stale: false, fetchedAt: '2026-11-14T06:00:00Z' });
    expect(r.json().data.items.every((t: { fetchedAt: string }) => t.fetchedAt === '2026-11-14T06:00:00Z')).toBe(true);
    const usage = (await app.inject({ method: 'GET', url: '/api/v1/usage', headers: s.auth })).json().data.resources;
    expect(usage.find((x: { key: string }) => x.key === 'hotList').used).toBe(1);
    void clock;
  });

  it('limit 边界：1 / 30 都可以；0、31、小数、字符串 → 400；limit 只裁剪缓存，不再请求上游', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = Array.from({ length: 30 }, (_, i) => hotItem(i + 1));
    const { s } = await liveApp(zhihu);
    const one = await brief(s, '?limit=1');
    expect(one.json().data.items).toHaveLength(1);
    expect(one.json().data.total).toBe(1);
    expect((await brief(s, '?limit=30')).json().data.total).toBe(30);
    expect((await brief(s)).json().data.total).toBe(30);
    for (const bad of ['0', '31', '1.5', 'x', '-1']) {
      const r = await brief(s, `?limit=${bad}`);
      expect(r.statusCode, bad).toBe(400);
      expect(r.json().error).toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    expect(zhihu.calls.hotList).toBe(1);
  });

  it('上游不足 limit 时 total 等于实际条数', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = [hotItem(1), hotItem(2)];
    const { s } = await liveApp(zhihu);
    expect((await brief(s, '?limit=30')).json().data).toMatchObject({ total: 2 });
  });

  it('TTL 内缓存命中 → dataMode=cache、stale=false、fetchedAt 仍是首次采集时间；过期后重新拉取', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = [hotItem(1)];
    const { s, clock } = await liveApp(zhihu);
    await brief(s);
    clock.advance(BRIEF_TTL_MS - 1000);
    const cached = await brief(s);
    expect(cached.json().meta.dataMode).toBe('cache');
    expect(cached.json().data).toMatchObject({ stale: false, fetchedAt: '2026-11-14T06:00:00Z' });
    expect(zhihu.calls.hotList).toBe(1);
    clock.advance(2000);
    const fresh = await brief(s);
    expect(fresh.json().meta.dataMode).toBe('live');
    expect(fresh.json().data.fetchedAt).toBe('2026-11-14T06:10:01Z');
    expect(zhihu.calls.hotList).toBe(2);
  });

  it('过期后上游失败且有旧缓存 → 200 + dataMode=cache + stale=true，时间是旧缓存的真实时间', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = [hotItem(1), hotItem(2)];
    const { s, clock } = await liveApp(zhihu);
    await brief(s);
    clock.advance(BRIEF_TTL_MS + 60_000);
    zhihu.hot = zhihuError('unavailable', 90001);
    const r = await brief(s, '?limit=1');
    expectContract(app, r, 'BriefData');
    expect(r.statusCode).toBe(200);
    expect(r.json().meta.dataMode).toBe('cache');
    expect(r.json().data).toMatchObject({ stale: true, total: 1, fetchedAt: '2026-11-14T06:00:00Z' });
  });

  it('旧缓存超过 24 小时视为没有缓存 → 503', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = [hotItem(1)];
    const { s, clock } = await liveApp(zhihu);
    await brief(s);
    clock.advance(BRIEF_MAX_STALE_MS + 60_000);
    zhihu.hot = zhihuError('timeout');
    const r = await brief(await newSession(app)); // 会话 2 小时过期，换新会话
    void s;
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('BRIEF_UNAVAILABLE');
  });

  it('上游失败且无缓存 → 503 BRIEF_UNAVAILABLE（不编造热榜）；鉴权失败不可重试', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = zhihuError('unavailable', 90001);
    const { s } = await liveApp(zhihu);
    const r = await brief(s);
    expectContract(app, r);
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toMatchObject({ code: 'BRIEF_UNAVAILABLE', retryable: true });
    zhihu.hot = zhihuError('auth', 20001);
    const auth = await brief(s);
    expect(auth.json().error).toMatchObject({ code: 'BRIEF_UNAVAILABLE', retryable: false });
  });

  it('上游返回空 → 200 items=[]、total=0（空热榜不是故障）', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = [];
    const { s } = await liveApp(zhihu);
    const r = await brief(s);
    expectContract(app, r, 'BriefData');
    expect(r.json().data).toEqual({ items: [], total: 0, stale: false, fetchedAt: '2026-11-14T06:00:00Z' });
    expect(r.json().meta.dataMode).toBe('live');
  });

  it('热榜额度用完：有旧缓存 → stale；没有 → 503 且不调用上游', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = [hotItem(1)];
    // 额度 6、预留 5 → 普通可用 1 次
    const { s, clock } = await liveApp(zhihu, new FakeClock(), { QUOTA_HOT_LIST: '6', QUOTA_RESERVE_MIN: '5', QUOTA_RESERVE_RATIO: '0' });
    expect((await brief(s)).json().meta.dataMode).toBe('live');
    clock.advance(BRIEF_TTL_MS + 1);
    const stale = await brief(s);
    expect(stale.json().data.stale).toBe(true);
    expect(zhihu.calls.hotList).toBe(1);
    await app.close();

    const z2 = new FakeZhihu();
    const r2 = await liveApp(z2, new FakeClock(), { QUOTA_HOT_LIST: '5', QUOTA_RESERVE_MIN: '5' });
    const none = await brief(r2.s);
    expect(none.statusCode).toBe(503);
    expect(none.json().error).toMatchObject({ code: 'BRIEF_UNAVAILABLE', retryable: false });
    expect(z2.calls.hotList).toBe(0);
  });

  it('并发请求只调用一次 hot_list、只扣一次额度', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = () => new Promise((r) => setTimeout(() => r([hotItem(1)]), 30));
    const { s } = await liveApp(zhihu);
    const rs = await Promise.all(Array.from({ length: 5 }, () => brief(s)));
    expect(rs.every((r) => r.statusCode === 200)).toBe(true);
    expect(zhihu.calls.hotList).toBe(1);
    const usage = (await app.inject({ method: 'GET', url: '/api/v1/usage', headers: s.auth })).json().data.resources;
    expect(usage.find((x: { key: string }) => x.key === 'hotList').used).toBe(1);
  });

  it('未配置知乎：503 且不扣额度', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' });
    const s = await newSession(app);
    expect((await brief(s)).statusCode).toBe(503);
    const usage = (await app.inject({ method: 'GET', url: '/api/v1/usage', headers: s.auth })).json().data.resources;
    expect(usage.find((x: { key: string }) => x.key === 'hotList').used).toBe(0);
  });

  it('缓存持久化：服务重启后上游失败仍可返回旧缓存（stale=true）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-brief-'));
    try {
      const clock = new FakeClock();
      const env = { KANSHAN_MODE: 'live', DATABASE_PATH: join(dir, 'k.db') };
      const z1 = new FakeZhihu();
      z1.hot = [hotItem(1)];
      app = await buildApp({ config: testConfig(env), zhihu: z1, clock });
      await brief(await newSession(app));
      await app.close();

      clock.advance(BRIEF_TTL_MS + 1);
      const z2 = new FakeZhihu();
      z2.hot = zhihuError('unavailable');
      app = await buildApp({ config: testConfig(env), zhihu: z2, clock });
      const r = await brief(await newSession(app));
      expect(r.statusCode).toBe(200);
      expect(r.json().meta.dataMode).toBe('cache');
      expect(r.json().data).toMatchObject({ stale: true, fetchedAt: '2026-11-14T06:00:00Z', total: 1 });
    } finally {
      await app?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('演示会话仍走共享 Mock（dataMode=mock），不触发真实上游', async () => {
    const zhihu = new FakeZhihu();
    app = await makeApp({ KANSHAN_MODE: 'live', ALLOW_DEMO_SESSIONS: 'true' }, { zhihu });
    const demo = await newSession(app, { demoMode: true });
    const r = await brief(demo);
    expect(r.json().meta.dataMode).toBe('mock');
    expect(zhihu.calls.hotList).toBe(0);
  });
});

describe('缩略图只接受知乎图片 CDN（计划任务 6）', () => {
  it('*.zhimg.com 的 https 保留；其他域名、http、带端口或凭据的一律 null（前端用文字封面）', () => {
    expect(sanitizeThumbnail('https://pic1.zhimg.com/v2-test-1.jpg')).toBe('https://pic1.zhimg.com/v2-test-1.jpg');
    expect(sanitizeThumbnail('https://picx.zhimg.com/v2-test-2.png?source=abc')).toBe('https://picx.zhimg.com/v2-test-2.png?source=abc');
    expect(sanitizeThumbnail('https://cdn.example.com/a.jpg')).toBeNull();
    expect(sanitizeThumbnail('https://zhimg.com.evil.cn/a.jpg')).toBeNull();
    expect(sanitizeThumbnail('http://pic1.zhimg.com/a.jpg')).toBeNull();
    expect(sanitizeThumbnail('https://pic1.zhimg.com:8443/a.jpg')).toBeNull();
    expect(sanitizeThumbnail('https://u:p@pic1.zhimg.com/a.jpg')).toBeNull();
    expect(sanitizeThumbnail('')).toBeNull();
  });
});
