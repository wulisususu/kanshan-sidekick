/**
 * V1.4 主动式收藏陪伴：POST /api/v1/favorites/discover。
 * 覆盖：正常返回（契约校验）、排除已收藏、6 小时缓存、模型超时 / 输出不合格降级为模板、超长输入拒绝、
 * 独立轻额度（不占随手问）、未接入知乎时 403、日志不含收藏内容。
 */
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelPort } from '../../src/core/model/port.js';
import { CachedZhihuSearch } from '../../src/core/zhihu/search.js';
import type { ZhihuSearchItem } from '../../src/core/zhihu/port.js';
import { QuotaManager } from '../../src/core/quota.js';
import { openDatabase, runMigrations, coreMigrations } from '../../src/core/db.js';
import { discover, parseCopy, seedQueries } from '../../src/features/favorites-companion/service.js';
import { FakeModel, FakeZhihu, zhihuError } from '../fakes.js';
import { expectContract, FakeClock, makeApp, newSession, testConfig, type TestSession } from '../helpers.js';

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

const item = (i: number, over: Partial<ZhihuSearchItem> = {}): ZhihuSearchItem => ({
  title: `南京小众路线 ${i} - 知乎`,
  contentType: 'answer',
  contentText: `<em>避开人潮</em>的第 ${i} 条路线`,
  url: `https://www.zhihu.com/question/${100 + i}/answer/${200 + i}?utm_source=x`,
  contentId: null,
  voteUpCount: 100 - i,
  commentCount: 3,
  authorName: `答主${i}`,
  authorHeadline: null,
  authorBadgeText: null,
  authorityLevel: null,
  commentInfoList: [],
  createTime: null,
  editTime: null,
  ...over,
});

const SEED_TITLE = '南京三日游私藏攻略［测试种子］';
const SEED_SUMMARY = '老城南和玄武湖的私房路线［测试摘要］';
const body = (over: Record<string, unknown> = {}) => ({
  seeds: [{ title: SEED_TITLE, summary: SEED_SUMMARY, url: 'https://www.zhihu.com/question/1/answer/2', favlistTitle: '旅行' }],
  focusKeywords: ['小众'],
  excludeUrls: ['https://www.zhihu.com/question/101/answer/201'],
  mode: 'proactive',
  ...over,
});
const post = (s: TestSession, payload: unknown) => app.inject({ method: 'POST', url: '/api/v1/favorites/discover', headers: s.auth, payload: payload as Record<string, unknown> });

function captureLogs() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { stream, text: () => lines.join('') };
}

describe('POST /favorites/discover', () => {
  it('正常返回：真实搜索结果（去后缀、去标签、去 utm）、排除已收藏、模型写开场白；契约校验通过', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [item(1), item(2), item(3), item(4)];
    const model = new FakeModel();
    model.json = JSON.stringify({ opener: '翻到你存的南京攻略，知乎上又有几条避开人潮的新路线，歇会儿看看？', reason: '三篇都在讲错峰和小众景点，正好补上原攻略。', suggested_prompt: '聊聊我收藏的南京攻略，结合这几篇帮我排个错峰路线。' });
    app = await makeApp({}, { zhihu, model });
    const s = await newSession(app);
    const r = await post(s, body());
    expect(r.statusCode, r.body).toBe(200);
    expectContract(app, r, 'FavoritesDiscoverData');
    const d = r.json().data;
    expect(d.generatedBy).toBe('model');
    expect(d.opener).toContain('南京');
    expect(d.items.map((i: { url: string }) => i.url)).toEqual(['https://www.zhihu.com/question/102/answer/202', 'https://www.zhihu.com/question/103/answer/203', 'https://www.zhihu.com/question/104/answer/204']);
    expect(d.items[0]).toMatchObject({ title: '南京小众路线 2', excerpt: '避开人潮的第 2 条路线', authorName: '答主2', voteUpCount: 98 });
    expect(zhihu.searchQueries[0]).toBe('小众 南京三日游私藏攻略［测试种子］');
    expect(model.lastMessages[1]?.content).toContain('南京小众路线 2');
  });

  it('同一主题 6 小时内命中缓存：不再请求知乎，dataMode=cache', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [item(1), item(2), item(3)];
    app = await makeApp({}, { zhihu });
    const s = await newSession(app);
    expect((await post(s, body())).json().meta.dataMode).toBe('live');
    const again = await post(s, body());
    expect(again.json().meta.dataMode).toBe('cache');
    expect(zhihu.calls.search).toBe(1);
  });

  it('模型输出不合格（超长 / 带链接）降级为模板，不报错；没有搜到时只做回顾', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [item(2)];
    const model = new FakeModel();
    model.json = JSON.stringify({ opener: `看看这个 https://evil.example ${'长'.repeat(50)}`, reason: 'r', suggested_prompt: 'p' });
    app = await makeApp({}, { zhihu, model });
    const s = await newSession(app);
    const d = (await post(s, body())).json().data;
    expect(d.generatedBy).toBe('template');
    expect(Array.from(d.opener as string).length).toBeLessThanOrEqual(46);
    zhihu.searchResult = [];
    const empty = (await post(s, body({ seeds: [{ title: '冷门话题', url: '' }] }))).json().data;
    expect(empty).toMatchObject({ items: [], generatedBy: 'template' });
    expect(empty.opener).toContain('冷门话题');
  });

  it('参数校验：超长标题、超过 3 条种子、超过 5 个兴趣词、超过 50 个排除链接、非知乎链接都拒绝', async () => {
    const zhihu = new FakeZhihu();
    app = await makeApp({}, { zhihu });
    const s = await newSession(app);
    const seed = { title: 't', url: '' };
    for (const bad of [
      body({ seeds: [{ title: '长'.repeat(121), url: '' }] }),
      body({ seeds: [seed, seed, seed, seed] }),
      body({ focusKeywords: ['a', 'b', 'c', 'd', 'e', 'f'] }),
      body({ excludeUrls: Array.from({ length: 51 }, (_, i) => `https://www.zhihu.com/question/${i}`) }),
      body({ seeds: [{ title: '外站', url: 'https://evil.example/x' }] }),
      body({ seeds: [{ title: 't', url: '', accessSecret: 'x' }] }),
      body({ mode: 'push' }),
    ]) {
      const r = await post(s, bad);
      expect(r.statusCode, JSON.stringify(bad).slice(0, 80)).toBe(400);
      expectContract(app, r);
    }
    expect(zhihu.calls.search).toBe(0);
  });

  it('独立轻额度：每设备每天 discoverDevice 次，用完 429，不占随手问额度；/usage 如实给出', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [item(2)];
    app = await makeApp({ QUOTA_DISCOVER_PER_DEVICE: '2' }, { zhihu });
    const s = await newSession(app);
    expect((await post(s, body())).statusCode).toBe(200);
    expect((await post(s, body())).statusCode).toBe(200);
    const third = await post(s, body());
    expect(third.statusCode).toBe(429);
    expect(third.json().error).toMatchObject({ code: 'QUOTA_EXHAUSTED' });
    expect(third.json().error.message).toContain('翻收藏');
    const usage = (await app.inject({ method: 'GET', url: '/api/v1/usage', headers: s.auth })).json().data.resources as { key: string; used: number; scope: string }[];
    expect(usage.find((r) => r.key === 'discoverDevice')).toMatchObject({ used: 2, scope: 'device' });
    expect(usage.find((r) => r.key === 'askDevice')).toMatchObject({ used: 0 });
  });

  it('没有接入知乎：403 FEATURE_DISABLED（桌面端据此改走个人直连）；知乎搜索失败：503，不吞错', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const r = await post(s, body());
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe('FEATURE_DISABLED');
    await app.close();
    const zhihu = new FakeZhihu();
    zhihu.searchResult = zhihuError('unavailable');
    app = await makeApp({}, { zhihu });
    const s2 = await newSession(app);
    const r2 = await post(s2, body());
    expect(r2.statusCode).toBe(503);
    expectContract(app, r2);
  });

  it('日志脱敏：请求里的收藏标题、摘要、链接都不进日志；模型失败只记降级原因', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [item(2)];
    const model = new FakeModel();
    model.chatJson = async () => {
      throw new Error(`upstream echoed ${SEED_TITLE}`);
    };
    const logs = captureLogs();
    app = await makeApp({ LOG_LEVEL: 'info' }, { zhihu, model, logStream: logs.stream });
    const s = await newSession(app);
    expect((await post(s, body())).json().data.generatedBy).toBe('template');
    const text = logs.text();
    expect(text).toContain('favorites discover copy fell back to template');
    for (const secret of ['测试种子', '测试摘要', 'question/1/answer/2', s.token]) expect(text).not.toContain(secret);
  });
});

describe('discover 服务（纯逻辑）', () => {
  const deps = (model: ModelPort, zhihu = new FakeZhihu()) => {
    const clock = new FakeClock();
    const db = openDatabase(':memory:');
    runMigrations(db, coreMigrations);
    const quota = new QuotaManager(db, clock, testConfig().quota);
    return { search: new CachedZhihuSearch({ zhihu, quota, clock }), model, quota, clock, zhihu };
  };

  it('模型超时（6 秒上限，这里设 50 毫秒）优雅降级为模板', async () => {
    const slow: ModelPort = {
      chatJson: (_o, signal) => new Promise((_r, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))),
      // eslint-disable-next-line require-yield
      async *streamText() {
        throw new Error('unused');
      },
    };
    const d = deps(slow);
    d.zhihu.searchResult = [item(2), item(3)];
    const started = Date.now();
    const r = await discover({ ...d, modelTimeoutMs: 50 }, body() as never);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.data.generatedBy).toBe('template');
    expect(r.data.items).toHaveLength(2);
  });

  it('检索词：兴趣词在前、去问句开头与标点；收藏夹名作为第二条', () => {
    expect(seedQueries({ title: '如何规划南京三日游？ - 知乎', url: '', favlistTitle: '旅行' }, ['小众'])).toEqual(['小众 规划南京三日游', '旅行 规划南京三日游']);
  });

  it('模型文案校验：缺字段、超长、带链接、AI 腔都不合格', () => {
    expect(parseCopy('{"opener":"嗨","reason":"r","suggested_prompt":"聊聊这篇"}')).toEqual({ opener: '嗨', reason: 'r', suggestedPrompt: '聊聊这篇' });
    expect(parseCopy('{"opener":"作为AI我推荐","reason":"r","suggested_prompt":"聊聊这篇"}')).toBeNull();
    expect(parseCopy('{"opener":"嗨"}')).toBeNull();
    expect(parseCopy('not json')).toBeNull();
  });
});
