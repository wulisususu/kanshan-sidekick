/**
 * 队友 B：高赞题包（规范 API-05 / V1.2 §4.6.1、§7.4）+ 队长的每日调度（src/jobs/pack-refresh.ts）。
 * 假的 ZhihuPort，不访问网络。覆盖：URL 解析同题关系、ContentID 不当 answerId、≥20 且 ≥3 倍、
 * 缺字段淘汰、摘录过短与重复、经典问题标题精确匹配、额度纪律、持久化、GET 只读快照。
 * 每日调度（队长）的测试在 test/core/jobs-and-raw.test.ts。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { coreMigrations, openDatabase, runMigrations } from '../../src/core/db.js';
import { AppError } from '../../src/core/errors.js';
import { QuotaManager } from '../../src/core/quota.js';
import { testConfig } from '../helpers.js';
import {
  buildQuestionPack,
  extractSameQuestionAnswers,
  normalizeTitle,
  pairAnswers,
  passesVoteRule,
  selectTopics,
  type BuildReport,
} from '../../src/features/high-vote-game/builder.js';
import { highVoteMigrations } from '../../src/features/high-vote-game/migrations.js';
import { CLASSIC_TOPICS } from '../../src/features/high-vote-game/classics.js';
import { PackStore } from '../../src/features/high-vote-game/store.js';
import { FakeZhihu, searchItem, zhihuError } from '../fakes.js';
import { FakeClock, expectContract, makeApp, newSession } from '../helpers.js';
import type { ZhihuSearchItem } from '../../src/core/zhihu/port.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const LONG = '［测试替身］这是一条足够长的回答摘录，用于通过摘录长度校验，内容只用于测试。';

function answer(qid: string, aid: string, votes: number | null, over: Partial<ZhihuSearchItem> = {}): ZhihuSearchItem {
  return searchItem({
    title: `［测试替身］问题 ${qid}？ - 知乎`,
    url: `https://www.zhihu.com/question/${qid}/answer/${aid}?utm_medium=openapi_platform&utm_source=test`,
    contentId: `-${aid}999`,
    voteUpCount: votes,
    contentText: `${LONG}（回答 ${aid}）`,
    ...over,
  });
}

function deps(zhihu: FakeZhihu, env: Record<string, string> = {}) {
  const db = openDatabase(':memory:');
  runMigrations(db, [...coreMigrations, ...highVoteMigrations]);
  const clock = new FakeClock();
  const quota = new QuotaManager(db, clock, testConfig(env).quota);
  return { db, clock, quota, zhihu, now: () => clock.now(), random: () => 0.9 };
}

describe('题包规则（队友 B）', () => {
  it('passesVoteRule：较高赞 ≥ 20 且 ≥ 较低赞 × 3（边界含等号）', () => {
    expect(passesVoteRule(20, 0)).toBe(true);
    expect(passesVoteRule(19, 0)).toBe(false);
    expect(passesVoteRule(60, 20)).toBe(true);
    expect(passesVoteRule(59, 20)).toBe(false);
    expect(passesVoteRule(7, 21)).toBe(true); // 参数顺序无关
    expect(passesVoteRule(1848, 34)).toBe(true);
    expect(passesVoteRule(23, 2)).toBe(true);
    expect(passesVoteRule(27, 17)).toBe(false); // M0 实测“李彦宏”一题不合格
  });

  it('只从 /question/{qid}/answer/{aid} 解析关系：ContentID 不当 answerId；文章、无问题段的 /answer/ 链接淘汰', () => {
    const report = { rejected: {} } as BuildReport;
    Object.assign(report, { candidatePairs: 0, rejected: { untrustedUrl: 0, notAnswer: 0, otherQuestion: 0, missingVotes: 0, shortExcerpt: 0, duplicate: 0, voteGap: 0 } });
    const out = extractSameQuestionAnswers(
      { title: '［测试替身］问题 100？', questionId: '100', source: 'hot' },
      [
        answer('100', '1001', 50),
        answer('100', '1002', 5, { contentId: '1001' }), // ContentID 撞上别的回答 ID 也不影响
        searchItem({ url: 'https://zhuanlan.zhihu.com/p/555', contentType: 'Article', voteUpCount: 999 }),
        searchItem({ url: 'https://www.zhihu.com/answer/777', voteUpCount: 999 }),
      ],
      report,
    );
    expect(out.map((a) => a.answerId)).toEqual(['1001', '1002']);
    expect(out[0]!.url).toBe('https://www.zhihu.com/question/100/answer/1001');
    expect(report.rejected.notAnswer).toBe(2);
  });

  it('同题判定：热榜按问题 ID；其他问题的回答淘汰', () => {
    const out = extractSameQuestionAnswers({ title: '随便', questionId: '100', source: 'hot' }, [answer('100', '1', 50), answer('200', '2', 5000)]);
    expect(out.map((a) => a.questionId)).toEqual(['100']);
  });

  it('经典问题按标题精确匹配（只忽略“ - 知乎”、空白和句末标点），再取回答最多的问题 ID', () => {
    expect(normalizeTitle('如何 高效学习？ - 知乎')).toBe(normalizeTitle('如何高效学习'));
    const t = '如何高效学习？';
    const out = extractSameQuestionAnswers({ title: t, questionId: null, source: 'classic' }, [
      answer('300', '1', 100, { title: '如何高效学习? - 知乎' }),
      answer('300', '2', 10, { title: '如何高效学习 - 知乎' }),
      answer('301', '3', 999, { title: '如何高效学习？ - 知乎' }), // 同名不同题，回答少的一组淘汰
      answer('302', '4', 999, { title: '如何高效学习英语？ - 知乎' }), // 标题不一致
    ]);
    expect(out.map((a) => [a.questionId, a.answerId])).toEqual([
      ['300', '1'],
      ['300', '2'],
    ]);
  });

  it('缺赞同数、不可信 URL、摘录过短、重复回答一律淘汰；摘录去标签并截断', () => {
    const report = {
      candidatePairs: 0,
      rejected: { untrustedUrl: 0, notAnswer: 0, otherQuestion: 0, missingVotes: 0, shortExcerpt: 0, duplicate: 0, voteGap: 0 },
    } as unknown as BuildReport;
    const out = extractSameQuestionAnswers(
      { title: 'x', questionId: '100', source: 'hot' },
      [
        answer('100', '1', null),
        answer('100', '2', 30, { url: 'http://www.zhihu.com/question/100/answer/2' }),
        answer('100', '3', 30, { url: 'javascript:alert(1)' }),
        answer('100', '4', 30, { contentText: '太短' }),
        answer('100', '5', 30, { contentText: null }),
        answer('100', '6', 90, { contentText: `<em>高亮</em>${LONG}${'很长'.repeat(300)}` }),
        answer('100', '6', 90),
        answer('100', '7', 10, { contentText: `<em>高亮</em>${LONG}${'很长'.repeat(300)}` }),
      ],
      report,
    );
    expect(out.map((a) => a.answerId)).toEqual(['6']);
    expect(out[0]!.excerpt.startsWith('高亮［测试替身］')).toBe(true);
    expect(Array.from(out[0]!.excerpt).length).toBeLessThanOrEqual(280);
    expect(out[0]!.excerpt.endsWith('…')).toBe(true);
    expect(report.rejected).toMatchObject({ missingVotes: 1, untrustedUrl: 2, shortExcerpt: 2, duplicate: 2 });
  });

  it('pairAnswers：M0 实测 5 个问题 15 组配对 → 10 组合格（1848/34/0 → 3、23/2/1 → 2、27/17/8 → 1、52/9/1 → 2、65/19/2 → 2）', () => {
    const mk = (votes: number[]) => extractSameQuestionAnswers({ title: 'x', questionId: '1', source: 'hot' }, votes.map((v, i) => answer('1', String(i + 1), v)));
    expect(pairAnswers(mk([1848, 34, 0]), 3).map(([h, l]) => [h.voteUpCount, l.voteUpCount])).toEqual([
      [1848, 34],
      [1848, 0],
      [34, 0],
    ]);
    expect(pairAnswers(mk([23, 2, 1]), 3)).toHaveLength(2);
    expect(pairAnswers(mk([27, 17, 8]), 3).map(([h, l]) => [h.voteUpCount, l.voteUpCount])).toEqual([[27, 8]]);
    const samples = [[1848, 34, 0], [23, 2, 1], [27, 17, 8], [52, 9, 1], [65, 19, 2]];
    expect(samples.map((v) => pairAnswers(mk(v), 3).length)).toEqual([3, 2, 1, 2, 2]);
    expect(samples.reduce((n, v) => n + pairAnswers(mk(v), 3).length, 0)).toBe(10);
    expect(pairAnswers(mk([1848, 34, 0]), 2)).toHaveLength(2);
  });
});

describe('buildQuestionPack（队友 B）', () => {
  it('产出合格 GameQuestion：同 questionId、不同 answerId，correctOptionId 指向高赞，含 capturedAt / sourceRefs / createTime', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = (q) => (q === '［测试替身］热榜问题' ? [answer('100', '1001', 1848, { authorName: null, authorHeadline: '医学博士' }), answer('100', '1002', 34), answer('200', '2001', 9999)] : []);
    const d = deps(zhihu);
    const pack = await buildQuestionPack({ ...d, hotTopics: async () => [{ title: '［测试替身］热榜问题', questionId: '100' }] }, { maxQuestions: 1, hotShare: 1, maxPairsPerQuestion: 1 });
    expect(pack.questions).toHaveLength(1);
    const q = pack.questions[0]!;
    expect(q).toMatchObject({ gameType: 'high-vote', questionId: '100', stem: '［测试替身］问题 100？', qualityStatus: 'valid', capturedAt: '2026-11-14T06:00:00Z' });
    expect(q.options.map((o) => o.answerId).sort()).toEqual(['1001', '1002']);
    const correct = q.options.find((o) => o.optionId === q.correctOptionId)!;
    expect(correct.voteUpCount).toBe(1848);
    expect(correct).toMatchObject({ authorName: null, authorHeadline: '医学博士', createTime: '2026-11-01T00:00:00Z', sourceUrl: 'https://www.zhihu.com/question/100/answer/1001' });
    expect(q.sourceRefs).toEqual(q.options.map((o) => o.sourceUrl));
    expect(pack).toMatchObject({ generatedAt: '2026-11-14T06:00:00Z', capturedAt: '2026-11-14T06:00:00Z' });
    expect(pack.packId).toMatch(/^pack_20261114_[0-9a-f]{8}$/);
    // 用 OpenAPI 校验题包结构
    app = await makeApp();
    expect(app.contract.validate('GamePack', pack)).toEqual({ ok: true });
  });

  it('A/B 顺序随机：random < 0.5 时高赞在 A，否则在 B', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [answer('100', '1', 100), answer('100', '2', 1)];
    const topics = async () => [{ title: 't', questionId: '100' }];
    const hiFirst = await buildQuestionPack({ ...deps(zhihu), random: () => 0.1, hotTopics: topics }, { maxQuestions: 1, hotShare: 1 });
    const hiSecond = await buildQuestionPack({ ...deps(zhihu), random: () => 0.9, hotTopics: topics }, { maxQuestions: 1, hotShare: 1 });
    expect(hiFirst.questions[0]!.correctOptionId).toBe('A');
    expect(hiSecond.questions[0]!.correctOptionId).toBe('B');
  });

  it('每题 1 次搜索并扣 zhihuSearch 额度；题目在问题之间交错排列', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = (q) => {
      const qid = q === 'A' ? '1' : '2';
      return [answer(qid, `${qid}1`, 900), answer(qid, `${qid}2`, 30), answer(qid, `${qid}3`, 1)];
    };
    const d = deps(zhihu);
    const report: BuildReport[] = [];
    const pack = await buildQuestionPack(
      { ...d, hotTopics: async () => [{ title: 'A', questionId: '1' }, { title: 'B', questionId: '2' }] },
      { maxQuestions: 2, hotShare: 1, classics: [], onReport: (r) => report.push(r) },
    );
    expect(zhihu.calls.search).toBe(2);
    expect(d.quota.used('zhihuSearch')).toBe(2);
    expect(pack.questions.map((q) => q.questionId)).toEqual(['1', '2', '1', '2']);
    expect(report[0]).toMatchObject({ topics: 2, searched: 2, matchedQuestions: 2, answers: 6, validPairs: 4, stoppedEarly: null });
  });

  it('没有合格题 → questions=[]（不是错误）', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [answer('1', '1', 27), answer('1', '2', 17), answer('1', '3', 10)];
    const pack = await buildQuestionPack({ ...deps(zhihu), hotTopics: async () => [{ title: 't', questionId: '1' }] }, { maxQuestions: 1, hotShare: 1 });
    expect(pack.questions).toEqual([]);
  });

  it('额度纪律：本地额度耗尽或上游 30001 / 20001 立即停止，不再请求；单题普通错误跳过该题', async () => {
    const z1 = new FakeZhihu();
    z1.searchResult = zhihuError('rate_limit', 30001);
    const r1: BuildReport[] = [];
    await buildQuestionPack({ ...deps(z1) }, { maxQuestions: 10, onReport: (r) => r1.push(r) });
    expect(z1.calls.search).toBe(1);
    expect(r1[0]!.stoppedEarly).toBe('rate_limit');

    const z2 = new FakeZhihu();
    let n = 0;
    z2.searchResult = () => {
      n++;
      if (n === 1) throw zhihuError('unavailable', 90001);
      return [answer('5', '1', 100), answer('5', '2', 1)];
    };
    const r2: BuildReport[] = [];
    const pack = await buildQuestionPack({ ...deps(z2), hotTopics: async () => [{ title: 'x', questionId: '9' }, { title: 'y', questionId: '5' }] }, { maxQuestions: 2, hotShare: 1, classics: [], onReport: (r) => r2.push(r) });
    expect(r2[0]).toMatchObject({ failedSearches: 1, searched: 1 });
    expect(pack.questions).toHaveLength(1);

    const z3 = new FakeZhihu();
    const d3 = deps(z3, { QUOTA_ZHIHU_SEARCH: '5', QUOTA_RESERVE_MIN: '5' });
    const r3: BuildReport[] = [];
    await buildQuestionPack({ ...d3 }, { maxQuestions: 10, onReport: (r) => r3.push(r) });
    expect(z3.calls.search).toBe(0);
    expect(r3[0]!.stoppedEarly).toBe('quota');
  });

  it('经典问题清单是真实问题 ID（联调发现猜测标题 4/4 匹配不上）；默认选题按 ID 精确匹配', async () => {
    expect(CLASSIC_TOPICS.length).toBeGreaterThan(0);
    expect(CLASSIC_TOPICS.every((t) => /^\d+$/.test(t.questionId) && t.title.length > 0)).toBe(true);
    const topics = await selectTopics({ ...deps(new FakeZhihu()) }, { maxQuestions: 3 });
    expect(topics.every((t) => t.source === 'classic' && t.questionId !== null)).toBe(true);
    // 搜索结果里同题回答按 ID 认定，标题措辞不同也不影响；其他问题的回答（即使标题更像）淘汰
    const out = extractSameQuestionAnswers(topics[0]!, [answer(topics[0]!.questionId!, '1', 100, { title: '措辞不同的标题 - 知乎' }), answer('999', '2', 500, { title: `${topics[0]!.title} - 知乎` })]);
    expect(out.map((a) => a.answerId)).toEqual(['1']);
  });

  it('选题：热榜最多占一半、只取有问题 ID 的；与经典问题去重；热榜不可用时只用经典问题', async () => {
    const d = deps(new FakeZhihu());
    const topics = await selectTopics(
      { ...d, hotTopics: async () => [{ title: '文章', questionId: null }, { title: 'h1', questionId: '1' }, { title: 'h2', questionId: '2' }, { title: 'h3', questionId: '3' }] },
      { maxQuestions: 4, classics: ['c1', 'c2', 'c1？'] },
    );
    expect(topics.map((t) => t.title)).toEqual(['h1', 'h2', 'c1', 'c2']);
    const fallback = await selectTopics({ ...d, hotTopics: async () => Promise.reject(new AppError('BRIEF_UNAVAILABLE')) }, { maxQuestions: 2, classics: ['c1', 'c2', 'c3'] });
    expect(fallback.map((t) => t.source)).toEqual(['classic', 'classic']);
  });
});

describe('GET /game/high-vote/pack live（只读快照）', () => {
  it('生成并保存后可读取：dataMode=cache，含 generatedAt / capturedAt；GET 不触发任何 ZhihuPort 调用', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [answer('100', '1', 500), answer('100', '2', 20), answer('100', '3', 1)];
    const clock = new FakeClock();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, clock });
    const pack = await buildQuestionPack({ zhihu, quota: app.quota, now: () => clock.now(), hotTopics: async () => [{ title: 't', questionId: '100' }] }, { maxQuestions: 1, hotShare: 1, maxPairsPerQuestion: 3 });
    new PackStore(app.db, clock).save(pack);
    const before = { ...zhihu.calls };
    const s = await newSession(app);
    const r = await app.inject({ method: 'GET', url: '/api/v1/game/high-vote/pack?limit=2', headers: s.auth });
    expectContract(app, r, 'GamePack');
    expect(r.json().meta.dataMode).toBe('cache');
    expect(r.json().data).toMatchObject({ packId: pack.packId, generatedAt: pack.generatedAt, capturedAt: pack.capturedAt });
    expect(r.json().data.questions).toHaveLength(2);
    expect(zhihu.calls).toEqual(before);
  });

  it('没有题包 → 200 + packId=null、questions=[]，也不请求上游', async () => {
    const zhihu = new FakeZhihu();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu });
    const s = await newSession(app);
    const r = await app.inject({ method: 'GET', url: '/api/v1/game/high-vote/pack', headers: s.auth });
    expect(r.json().data).toEqual({ packId: null, generatedAt: null, capturedAt: null, questions: [] });
    expect(zhihu.calls.search).toBe(0);
  });
});
