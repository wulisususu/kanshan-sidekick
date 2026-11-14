/**
 * 队友 A / B / C 的 live 实现验收清单（规范 §10「必须测试」）。原 it.todo 条目已全部改成真实测试，条目名称保持不变；
 * 更细的用例见 daily-brief.test.ts、high-vote-game.test.ts、quick-ask.test.ts 与 core/ask-engine.test.ts。
 * 全部注入假的 ZhihuPort / ModelPort（测试替身），不访问网络。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mapHotList } from '../../src/features/daily-brief/mapper.js';
import { BRIEF_TTL_MS } from '../../src/features/daily-brief/service.js';
import { buildQuestionPack, extractSameQuestionAnswers, pairAnswers } from '../../src/features/high-vote-game/builder.js';
import { PackStore } from '../../src/features/high-vote-game/store.js';
import { mapSources } from '../../src/features/quick-ask/sources.js';
import { FakeModel, FakeZhihu, hotItem, searchItem, zhihuError } from '../fakes.js';
import { FakeClock, expectContract, makeApp, newSession, waitForTask, type TestSession } from '../helpers.js';

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

const AT = '2026-11-14T06:00:00Z';
const get = (s: TestSession, url: string) => app.inject({ method: 'GET', url: `/api/v1${url}`, headers: s.auth });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const finished = (t: Record<string, any>) => ['succeeded', 'failed', 'cancelled'].includes(t.status);
const LONG = '［测试替身］这是一条足够长的回答摘录，用于通过摘录长度校验，只用于测试。';
const ans = (qid: string, aid: string, votes: number | null, over = {}) =>
  searchItem({ url: `https://www.zhihu.com/question/${qid}/answer/${aid}?utm_source=t`, contentId: `-${aid}`, voteUpCount: votes, contentText: `${LONG}${aid}`, ...over });

describe('队友 A：今日看山报 live（features/daily-brief）', () => {
  it('hot_list → HotTopic：去 utm、questionId 解析失败为 null、summary/thumbnailUrl 为空时 null', () => {
    const [q, a] = mapHotList([hotItem(1, { summary: null, thumbnailUrl: null }), { title: '文章', url: 'https://zhuanlan.zhihu.com/p/9?utm_source=x', thumbnailUrl: null, summary: null }], AT);
    expect(q).toMatchObject({ url: 'https://www.zhihu.com/question/9001', questionId: '9001', summary: null, thumbnailUrl: null });
    expect(a).toMatchObject({ url: 'https://zhuanlan.zhihu.com/p/9', questionId: null });
  });

  it('rank 为本次列表顺序，fetchedAt 为真实采集时间，最多 30 条', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = Array.from({ length: 35 }, (_, i) => hotItem(i + 1));
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, clock: new FakeClock() });
    const r = await get(await newSession(app), '/brief');
    expectContract(app, r, 'BriefData');
    const items = r.json().data.items as { rank: number; fetchedAt: string }[];
    expect(items).toHaveLength(30);
    expect(items.map((t) => t.rank)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(new Set(items.map((t) => t.fetchedAt))).toEqual(new Set([AT]));
  });

  it('缓存命中 → dataMode=cache；上游失败有旧缓存 → stale=true + dataMode=cache', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = [hotItem(1)];
    const clock = new FakeClock();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, clock });
    const s = await newSession(app);
    expect((await get(s, '/brief')).json().meta.dataMode).toBe('live');
    expect((await get(s, '/brief')).json().meta.dataMode).toBe('cache');
    clock.advance(BRIEF_TTL_MS + 1);
    zhihu.hot = zhihuError('unavailable', 90001);
    const stale = await get(s, '/brief');
    expect(stale.json()).toMatchObject({ data: { stale: true, fetchedAt: AT }, meta: { dataMode: 'cache' } });
  });

  it('上游失败且无缓存 → 503 BRIEF_UNAVAILABLE；上游返回空 → 200 items=[]', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = zhihuError('timeout');
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu });
    const s = await newSession(app);
    const r = await get(s, '/brief');
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('BRIEF_UNAVAILABLE');
    zhihu.hot = [];
    const empty = await get(s, '/brief');
    expect(empty.statusCode).toBe(200);
    expect(empty.json().data).toMatchObject({ items: [], total: 0 });
  });

  it('并发请求只调用一次 hot_list，并扣减 hotList 额度', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = () => new Promise((r) => setTimeout(() => r([hotItem(1)]), 20));
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu });
    const s = await newSession(app);
    await Promise.all([get(s, '/brief'), get(s, '/brief?limit=1'), get(s, '/brief?limit=5')]);
    expect(zhihu.calls.hotList).toBe(1);
    expect(app.quota.used('hotList')).toBe(1);
  });
});

describe('队友 B：高赞题包（features/high-vote-game）', () => {
  it('只从 /question/{qid}/answer/{aid} 解析关系，ContentID 不当 answerId', () => {
    const out = extractSameQuestionAnswers({ title: 't', questionId: '1', source: 'hot' }, [ans('1', '111', 50, { contentId: '-999' }), ans('1', '222', 1, { contentId: '111' })]);
    expect(out.map((a) => a.answerId)).toEqual(['111', '222']);
  });

  it('两条回答同 questionId、不同 answerId；高赞 ≥ 20 且 ≥ 低赞 × 3', () => {
    const answers = extractSameQuestionAnswers({ title: 't', questionId: '1', source: 'hot' }, [ans('1', '1', 60), ans('1', '2', 20), ans('1', '3', 19), ans('2', '4', 1)]);
    const pairs = pairAnswers(answers, 3).map(([h, l]) => [h.answerId, l.answerId, h.questionId === l.questionId]);
    expect(pairs).toEqual([
      ['1', '2', true],
      ['1', '3', true],
    ]); // 60/20 恰好 3 倍合格；20/19 差距不够；其他问题的回答不配对
  });

  it('缺票数、无效 URL、不完整字段一律淘汰', () => {
    const out = extractSameQuestionAnswers({ title: 't', questionId: '1', source: 'hot' }, [
      ans('1', '1', null),
      ans('1', '2', 30, { url: 'https://evil.example/question/1/answer/2' }),
      ans('1', '3', 30, { contentText: '' }),
      ans('1', '4', 30, { url: 'https://www.zhihu.com/question/1' }),
      ans('1', '5', 30),
    ]);
    expect(out.map((a) => a.answerId)).toEqual(['5']);
  });

  it('没有合格题 → questions=[]；GET 不触发任何 ZhihuPort 调用', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [ans('1', '1', 10), ans('1', '2', 9)];
    const clock = new FakeClock();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, clock });
    const pack = await buildQuestionPack({ zhihu, quota: app.quota, now: () => clock.now(), hotTopics: async () => [{ title: 't', questionId: '1' }] }, { maxQuestions: 1, hotShare: 1, classics: [] });
    expect(pack.questions).toEqual([]);
    const calls = { ...zhihu.calls };
    const s = await newSession(app);
    for (let i = 0; i < 3; i++) expect((await get(s, '/game/high-vote/pack')).json().data.questions).toEqual([]);
    expect(zhihu.calls).toEqual(calls);
  });

  it('题包含 capturedAt 与 sourceRefs，可追溯到实际知乎响应', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [ans('42', '1', 300, { authorName: '答主甲', createTime: '2026-10-01T00:00:00Z' }), ans('42', '2', 3)];
    const clock = new FakeClock();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, clock });
    new PackStore(app.db, clock).save(
      await buildQuestionPack({ zhihu, quota: app.quota, now: () => clock.now(), hotTopics: async () => [{ title: 't', questionId: '42' }] }, { maxQuestions: 1, hotShare: 1 }),
    );
    const r = await get(await newSession(app), '/game/high-vote/pack');
    expectContract(app, r, 'GamePack');
    const q = r.json().data.questions[0];
    expect(r.json().data.capturedAt).toBe(AT);
    expect(q.capturedAt).toBe(AT);
    expect([...q.sourceRefs].sort()).toEqual(['https://www.zhihu.com/question/42/answer/1', 'https://www.zhihu.com/question/42/answer/2']);
    expect(q.options.find((o: { answerId: string }) => o.answerId === '1')).toMatchObject({ authorName: '答主甲', voteUpCount: 300, createTime: '2026-10-01T00:00:00Z' });
  });
});

describe('队友 C：随手问业务（features/quick-ask）', () => {
  it('mapSources：可信 URL、去 " - 知乎"、作者为空保持 null、赞同数缺失为 null、摘录截断', () => {
    const [c] = mapSources([searchItem({ title: '标题 - 知乎', authorName: null, voteUpCount: null, contentText: '长'.repeat(500) })], 'q', AT);
    expect(c).toMatchObject({ title: '标题', url: 'https://www.zhihu.com/question/100/answer/1001', authorName: null, voteUpCount: null, capturedAt: AT });
    expect(Array.from(c!.excerpt!).length).toBeLessThanOrEqual(120);
  });

  it('mapSources：按 URL 去重，顺序稳定，最多若干条', () => {
    const items = [1, 1, 2, 3, 4, 5].map((i) => searchItem({ title: `t${i}`, url: `https://www.zhihu.com/question/${i}?utm_source=${Math.random()}` }));
    expect(mapSources(items, 'q', AT).map((c) => c.title)).toEqual(['t1', 't2', 't3']);
    expect(mapSources(items, 'q', AT)).toEqual(mapSources(items, 'q', AT).map((c) => ({ ...c })));
  });

  it('仅回答 / 仅来源 / 直答降级时 answerStatus、sourceStatus 各自独立', async () => {
    const zhihu = new FakeZhihu();
    app = await makeApp({ KANSHAN_MODE: 'live', QUOTA_ZHIHU_DIRECT_PER_DEVICE: '2' }, { zhihu, model: new FakeModel() });
    const s = await newSession(app);
    const run = async (question: string) => {
      const { taskId } = (await app.inject({ method: 'POST', url: '/api/v1/ask', headers: s.auth, payload: { question, conversationId: null } })).json().data;
      return waitForTask(app, s, taskId, finished);
    };
    zhihu.searchResult = zhihuError('unavailable');
    expect(await run('只有回答的问题')).toMatchObject({ status: 'succeeded', answerStatus: 'completed', answerProvider: 'zhihu-direct', sourceStatus: 'failed' });
    zhihu.searchResult = [searchItem()];
    zhihu.chat = [zhihuError('unavailable')];
    const model = app.model as FakeModel;
    model.pieces = [new Error('down')];
    expect(await run('只有来源的问题')).toMatchObject({ status: 'succeeded', answerStatus: 'failed', answerProvider: null, sourceStatus: 'available' });
    model.pieces = ['降级回答'];
    expect(await run('直答额度用完的问题')).toMatchObject({ status: 'succeeded', answerStatus: 'completed', answerProvider: 'general-model', sourceStatus: 'available' });
  });

  it('不透传 reasoning_content 与模型提示词', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    zhihu.chat = [{ type: 'reasoning' }, { type: 'answer', text: '回答正文' }, { type: 'done' }];
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model: new FakeModel() });
    const s = await newSession(app);
    const { taskId } = (await app.inject({ method: 'POST', url: '/api/v1/ask', headers: s.auth, payload: { question: '一个普通问题', conversationId: null } })).json().data;
    const snap = await waitForTask(app, s, taskId, finished);
    const sse = await app.inject({ method: 'GET', url: `/api/v1/tasks/${taskId}/events`, headers: { ...s.auth, accept: 'text/event-stream' } });
    expect(snap.answer).toBe('回答正文');
    for (const text of [JSON.stringify(snap), sse.body]) {
      expect(text).not.toMatch(/reasoning|系统提示|你是“刘看山”/);
    }
  });
});
