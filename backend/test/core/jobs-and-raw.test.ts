/**
 * 公共能力：quota 校准任务、高赞题包每日调度、后台任务的启动条件，以及（仅本地）用 spike/raw 中的真实响应做解析契约测试。
 * spike/raw 不入库（.gitignore），没有时整组跳过；有时验证适配器与题包规则在真实字段上成立。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { coreMigrations, openDatabase, runMigrations } from '../../src/core/db.js';
import { QuotaManager } from '../../src/core/quota.js';
import { parseChatFrame, parseHotItem, parseSearchItem } from '../../src/core/zhihu/http.js';
import type { ZhihuChatChunk, ZhihuSearchItem } from '../../src/core/zhihu/port.js';
import { mapHotList } from '../../src/features/daily-brief/mapper.js';
import { extractSameQuestionAnswers, pairAnswers } from '../../src/features/high-vote-game/builder.js';
import { mapSources } from '../../src/features/quick-ask/sources.js';
import { calibrateQuota } from '../../src/jobs/quota-calibration.js';
import { PackRefreshJob } from '../../src/jobs/pack-refresh.js';
import { highVoteMigrations } from '../../src/features/high-vote-game/migrations.js';
import { PackStore, type StoredPack } from '../../src/features/high-vote-game/store.js';
import { FakeZhihu, zhihuError } from '../fakes.js';
import { FakeClock, makeApp, testConfig } from '../helpers.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('quota 校准任务', () => {
  it('用官方 TotalUsed 校准（只调高）；鉴权失败停止本轮', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db, coreMigrations);
    const quota = new QuotaManager(db, new FakeClock(), testConfig().quota);
    quota.consume({ resource: 'zhihuSearch', amount: 10 });
    const zhihu = new FakeZhihu();
    zhihu.quotaInfo = {
      zhihu_search: { apiId: 'zhihu_search', totalQuota: 5000, totalUsed: 3, remainingQuota: 4997 },
      hot_list: { apiId: 'hot_list', totalQuota: 100, totalUsed: 7, remainingQuota: 93 },
      question_discovery: zhihuError('auth', 20001),
      zhida_openai: { apiId: 'zhida_openai', totalQuota: 100, totalUsed: 50, remainingQuota: 50 },
    };
    const r = await calibrateQuota(zhihu, quota);
    expect(r).toEqual({ calibrated: ['zhihu_search', 'hot_list'], failed: ['question_discovery'] });
    expect(quota.used('zhihuSearch')).toBe(10); // 官方显示有延迟，不调低
    expect(quota.used('hotList')).toBe(7);
    expect(quota.used('zhihuDirect')).toBe(0); // 鉴权失败后不再继续
  });

  it('测试环境默认不启动后台任务；mock 模式从不调用真实适配器', async () => {
    expect(testConfig().jobs.enabled).toBe(false);
    expect(testConfig({ NODE_ENV: 'development' }).jobs).toMatchObject({ enabled: true, packRefreshHours: 24, packMaxQuestions: 40, quotaCalibrationMinutes: 30 });
    const zhihu = new FakeZhihu();
    app = await makeApp({ KANSHAN_MODE: 'live', BACKGROUND_JOBS: 'true', HIGH_VOTE_REFRESH_HOURS: '0' }, { zhihu });
    await new Promise((r) => setTimeout(r, 30));
    expect(zhihu.calls.quota).toBe(4); // 启动时校准一次（4 个额度组），题包刷新已关闭
    expect(zhihu.calls.search).toBe(0);
  });

  it('上游地址只允许 https（回环地址除外）', () => {
    expect(() => testConfig({ ZHIHU_API_BASE: 'http://developer.zhihu.com' })).toThrow(/ZHIHU_API_BASE/);
    expect(testConfig({ ZHIHU_API_BASE: 'http://127.0.0.1:18080' }).zhihu.baseUrl).toBe('http://127.0.0.1:18080');
  });
});


function jobDeps() {
  const db = openDatabase(':memory:');
  runMigrations(db, [...coreMigrations, ...highVoteMigrations]);
  const clock = new FakeClock();
  return { db, clock };
}

describe('题包每日调度（队长：jobs/pack-refresh）', () => {
  const pack = (id: string, at: string, n = 1): StoredPack => ({
    packId: id,
    generatedAt: at,
    capturedAt: at,
    questions: Array.from({ length: n }, (_, i) => ({
      id: `q${i}`,
      gameType: 'high-vote',
      questionId: '1',
      stem: 's',
      options: [
        { optionId: 'A', answerId: '1', authorName: null, authorHeadline: null, excerpt: 'e', sourceUrl: 'https://www.zhihu.com/question/1/answer/1', voteUpCount: 100, createTime: null },
        { optionId: 'B', answerId: '2', authorName: null, authorHeadline: null, excerpt: 'e', sourceUrl: 'https://www.zhihu.com/question/1/answer/2', voteUpCount: 1, createTime: null },
      ],
      correctOptionId: 'A',
      sourceRefs: [],
      qualityStatus: 'valid',
      capturedAt: at,
    })),
  });

  it('没有题包时到期；生成后 24 小时内不再生成；新题包为空时保留旧题包', async () => {
    const d = jobDeps();
    const store = new PackStore(d.db, d.clock);
    let next: StoredPack = pack('p1', '2026-11-14T06:00:00Z');
    let builds = 0;
    const job = new PackRefreshJob({ store, clock: d.clock, intervalMs: 24 * 3600_000, build: async () => (builds++, next) });
    expect(job.due()).toBe(true);
    expect(await job.runOnce()).toMatchObject({ status: 'saved', packId: 'p1' });
    expect(await job.runOnce()).toEqual({ status: 'skipped', reason: 'not-due' });
    d.clock.advance(24 * 3600_000);
    next = pack('p2', '2026-11-15T06:00:00Z', 0);
    expect(await job.runOnce()).toEqual({ status: 'kept-previous', questions: 0 });
    expect(store.latest()!.packId).toBe('p1');
    expect(builds).toBe(2);
  });

  it('同一时间只运行一次；生成失败不影响旧题包；只保留最近 N 个', async () => {
    const d = jobDeps();
    const store = new PackStore(d.db, d.clock);
    let resolveBuild!: (p: StoredPack) => void;
    const job = new PackRefreshJob({ store, clock: d.clock, intervalMs: 1, keepPacks: 2, build: () => new Promise((r) => (resolveBuild = r)) });
    const first = job.runOnce(true);
    expect(await job.runOnce(true)).toEqual({ status: 'skipped', reason: 'running' });
    resolveBuild(pack('p1', '2026-11-14T06:00:00Z'));
    expect((await first).status).toBe('saved');

    const failing = new PackRefreshJob({ store, clock: d.clock, intervalMs: 1, build: async () => Promise.reject(new Error('上游内容不应进日志')) });
    expect(await failing.runOnce(true)).toEqual({ status: 'failed' });
    expect(store.latest()!.packId).toBe('p1');

    for (const id of ['p2', 'p3', 'p4']) {
      d.clock.advance(1000);
      const j = new PackRefreshJob({ store, clock: d.clock, intervalMs: 1, keepPacks: 2, build: async () => pack(id, '2026-11-14T07:00:00Z') });
      await j.runOnce(true);
    }
    expect((d.db.prepare('SELECT pack_id FROM game_packs ORDER BY created_at').all() as { pack_id: string }[]).map((r) => r.pack_id)).toEqual(['p3', 'p4']);
  });
});

const RAW = resolve(import.meta.dirname, '../../../spike/raw');
const hasRaw = existsSync(resolve(RAW, 'hot.json'));

describe.skipIf(!hasRaw)('（仅本地）spike/raw 真实响应解析', () => {
  const load = (f: string) => JSON.parse(readFileSync(resolve(RAW, f), 'utf8')) as { Data: { Items: unknown[] } };

  it('热榜：30 条、URL 去 utm、questionId 全部解析成功；空摘要为 null（M0：7/30）', () => {
    const items = load('hot.json').Data.Items.map(parseHotItem).filter((x) => x !== null);
    const topics = mapHotList(items, '2026-11-13T17:00:00Z');
    expect(topics).toHaveLength(30);
    expect(topics.every((t) => t.questionId && !t.url.includes('utm_'))).toBe(true);
    expect(topics.filter((t) => t.summary === null).length).toBeGreaterThanOrEqual(5);
  });

  it('搜索 → 题包：5 个问题共得到 10 组合格配对（与 M0 报告一致），ContentID 从不等于 answerId', () => {
    const tsv = readFileSync(resolve(RAW, 'spikeA_questions.tsv'), 'utf8').trim().split('\n');
    let pairs = 0;
    for (const line of tsv) {
      const [idx, url, title] = line.split('\t');
      const qid = /question\/(\d+)/.exec(url!)![1]!;
      const items = load(`search_${idx}.json`).Data.Items.map(parseSearchItem).filter((x): x is ZhihuSearchItem => x !== null);
      expect(items.every((i) => i.createTime !== null)).toBe(true);
      const answers = extractSameQuestionAnswers({ title: title!, questionId: qid, source: 'hot' }, items);
      expect(answers.length).toBeLessThanOrEqual(3);
      for (const a of answers) expect(items.some((i) => i.contentId === a.answerId)).toBe(false);
      pairs += pairAnswers(answers, 3).length;
      const cards = mapSources(items, title!, '2026-11-13T17:00:00Z');
      expect(cards.length).toBeGreaterThan(0);
      expect(cards.every((c) => !c.title.endsWith('知乎') && !c.url.includes('utm_'))).toBe(true);
    }
    expect(pairs).toBe(10);
  });

  it('真实直答 SSE 回放：经 HttpZhihuAdapter 完整走完（真实流都有 stop / [DONE]，新的提前断流判定不会误判）', async () => {
    const { HttpZhihuAdapter } = await import('../../src/core/zhihu/http.js');
    const { Secret } = await import('../../src/core/config.js');
    const { fakeFetch, sse } = await import('../fakes.js');
    const { readdirSync } = await import('node:fs');
    const files = [
      ...['zhida-fast-1p5', 'zhida-thinking-1p5', 'zhida-agent'].map((m) => resolve(RAW, `zhida_${m}.sse`)),
      ...(existsSync(resolve(RAW, 'relay')) ? readdirSync(resolve(RAW, 'relay')).filter((f) => f.endsWith('.sse')).map((f) => resolve(RAW, 'relay', f)) : []),
    ];
    for (const file of files) {
      const body = readFileSync(file, 'utf8').split('\n').map((l) => l.replace(/^[\d.]+\t/, '')).join('\n');
      const a = new HttpZhihuAdapter({ baseUrl: 'https://developer.zhihu.com', accessSecret: new Secret('placeholder-for-replay'), fetch: fakeFetch(() => sse([body])).fn });
      const chunks: ZhihuChatChunk[] = [];
      for await (const c of a.directChat({ model: 'zhida-fast-1p5', messages: [{ role: 'user', content: 'q' }] })) chunks.push(c);
      expect(chunks.at(-1), file).toEqual({ type: 'done' });
      expect(chunks.filter((c) => c.type === 'done')).toHaveLength(1);
    }
  });

  it('直答三档 SSE：能解析出正文；思考档的 reasoning 只产出标记，不含原文', () => {
    for (const model of ['zhida-fast-1p5', 'zhida-thinking-1p5', 'zhida-agent']) {
      const lines = readFileSync(resolve(RAW, `zhida_${model}.sse`), 'utf8').split('\n');
      const chunks: ZhihuChatChunk[] = [];
      for (const line of lines) {
        const payload = line.replace(/^[\d.]+\t/, '');
        if (!payload.startsWith('data: ') || payload.includes('[DONE]')) continue;
        chunks.push(...parseChatFrame(payload.slice(6)).chunks);
      }
      const text = chunks.map((c) => (c.type === 'answer' ? c.text : '')).join('');
      expect(text.length, model).toBeGreaterThan(500);
      if (model === 'zhida-thinking-1p5') expect(chunks.some((c) => c.type === 'reasoning')).toBe(true);
      expect(JSON.stringify(chunks.filter((c) => c.type === 'reasoning'))).toBe(JSON.stringify(chunks.filter((c) => c.type === 'reasoning').map(() => ({ type: 'reasoning' }))));
    }
  });
});
