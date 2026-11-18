/**
 * 奇旅（B2 景点讲解）：检索 → 模型挑选改写 → 逐句可溯源；检索不到如实说明，不生成无来源事实。
 */
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { makeApp, newSession, waitForTask, expectContract, type TestSession } from '../helpers.js';
import { FakeModel, FakeZhihu, searchItem } from '../fakes.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const narrate = (s: TestSession, body: unknown, scenario?: string) =>
  app!.inject({ method: 'POST', url: '/api/v1/qilv/narrate', headers: { ...s.auth, ...(scenario ? { 'x-kanshan-mock-scenario': scenario } : {}) }, payload: body as object });

/** 解析模型输出的台词 JSON（FakeModel.json 一次性返回）。 */
const modelLines = (lines: unknown[]) => JSON.stringify({ lines });

describe('景点讲解（B2）', () => {
  it('成功：按场景关键词检索，逐句 emit qilv.line，fact/story 均可按 url 回指来源卡', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [
      searchItem({ title: '［测试替身］红山猴山体验？ - 知乎', url: 'https://www.zhihu.com/question/1/answer/11', contentText: '［测试替身］猴山的猕猴会荡绳梯，饲养员把食物藏在各处。' }),
      searchItem({ title: '［测试替身］红山动物园怎么逛？ - 知乎', url: 'https://www.zhihu.com/question/2/answer/22', contentText: '［测试替身］不投喂是红山的规矩，动物保持自然行为。' }),
    ];
    const model = new FakeModel();
    model.json = modelLines([
      { text: '猴山的猕猴会自己荡绳梯找吃的。', kind: 'story', sourceIds: ['https://www.zhihu.com/question/1/answer/11'] },
      { text: '这里不投喂，让动物保持自然行为。', kind: 'fact', sourceIds: ['https://www.zhihu.com/question/2/answer/22'] },
      { text: '走吧，下一站去看大熊猫。', kind: 'link', sourceIds: [] },
    ]);
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);

    const res = await narrate(s, { sceneId: 'monkey' });
    expect(res.statusCode).toBe(202);
    expectContract(app, res, 'QilvTaskCreated');

    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    // 引擎在任务异步执行中检索：断言放在终态之后
    expect(zhihu.searchQueries[0]).toContain('红山');
    const lines = snap.qilvNarration.lines;
    expect(lines.map((l: { kind: string }) => l.kind)).toEqual(['story', 'fact', 'link']);
    const urls = new Set(snap.sources.map((c: { url: string }) => c.url));
    for (const l of lines) for (const id of l.sourceIds) expect(urls.has(id)).toBe(true);
    // 快照里的来源卡都经过净化（utm 追踪参数被去掉）
    expect(snap.sources.every((c: { url: string }) => !c.url.includes('utm_'))).toBe(true);
  });

  it('无检索结果：不编造事实，只给一句“暂无可验证资料”的串场提示', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [];
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model: new FakeModel() });
    const s = await newSession(app);
    const res = await narrate(s, { sceneId: 'qh-boat' });
    expect(res.statusCode).toBe(202);
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    expect(snap.qilvNarration.lines).toHaveLength(1);
    expect(snap.qilvNarration.lines[0].kind).toBe('link');
    expect(snap.qilvNarration.lines[0].text).toContain('暂无可验证资料');
    expect(snap.sources).toHaveLength(0);
    expect(snap.qilvNarration.lines[0].sourceIds).toHaveLength(0);
  });

  it('首次输出全部不合法时修复一次；修复后仍不合法的句子丢弃，保留合法句', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem({ url: 'https://www.zhihu.com/question/3/answer/33', contentText: '［测试替身］夜游秦淮的画舫值得坐。' })];
    const model = new FakeModel();
    let call = 0;
    (model as unknown as { chatJson: (o: unknown) => Promise<string> }).chatJson = async () => {
      call++;
      return call === 1
        ? // 首次：伪造来源 + 无来源 fact，全部不合法 → 触发修复
          modelLines([
            { text: '伪造来源句。', kind: 'story', sourceIds: ['https://evil.example.com/fake'] },
            { text: '无来源事实句。', kind: 'fact', sourceIds: [] },
          ])
        : // 修复后：一合法一仍伪造 → 伪造句丢弃
          modelLines([
            { text: '合法句：画舫值得坐。', kind: 'story', sourceIds: ['https://www.zhihu.com/question/3/answer/33'] },
            { text: '伪造来源句（修复后仍在）。', kind: 'story', sourceIds: ['https://evil.example.com/still-fake'] },
          ]);
    };
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const res = await narrate(s, { sceneId: 'qh-boat' });
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    expect(call).toBe(2); // 修复恰好一次
    expect(snap.qilvNarration.lines.map((l: { text: string }) => l.text)).toEqual(['合法句：画舫值得坐。']);
    expect(snap.sources.every((c: { url: string }) => c.url.startsWith('https://www.zhihu.com/'))).toBe(true);
  });

  it('模型不可用/超时：任务失败且可重试，不产出无来源内容', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    (model as unknown as { chatJson: (o: unknown) => Promise<string> }).chatJson = async () => {
      throw new Error('aborted as timeout');
    };
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const res = await narrate(s, { sceneId: 'panda' });
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'failed');
    expect(snap.error.retryable).toBe(true);
    expect(snap.qilvNarration).toBeNull();
  });

  it('未知场景 ID：400，不发起检索', async () => {
    const zhihu = new FakeZhihu();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model: new FakeModel() });
    const s = await newSession(app);
    const res = await narrate(s, { sceneId: 'not-a-scene' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    expect(zhihu.calls.search).toBe(0);
  });

  it('mock 场景 qilv-narrate-success：回放共享事件脚本', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const res = await narrate(s, { sceneId: 'monkey' }, 'qilv-narrate-success');
    expect(res.statusCode).toBe(202);
    expectContract(app, res, 'QilvTaskCreated');
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    expect(snap.qilvNarration.lines.length).toBeGreaterThanOrEqual(2);
    expect(snap.meta?.dataMode ?? snap.dataMode ?? true).toBeTruthy();
    expect(JSON.stringify(snap)).toContain('［示意］');
  });
});

/** ---------- B3 旅程规划 ---------- */
const plan = (s: TestSession, body: unknown) =>
  app!.inject({ method: 'POST', url: '/api/v1/qilv/journey/plan', headers: s.auth, payload: body as object });

const planJson = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({ distanceKm: 280, days: 3, waypoints: [{ name: '南京', lat: 32.06, lng: 118.79 }, { name: '湖州', lat: 30.89, lng: 120.09 }, { name: '杭州', lat: 30.27, lng: 120.16 }], routePoints: [[118.79, 32.06], [120.09, 30.89], [120.16, 30.27]], ...over });

describe('旅程规划（B3）', () => {
  it('正常：模型给出估算，途经点与展示路线完整，交通方式保留原文并归类', async () => {
    const model = new FakeModel();
    model.json = planJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu: new FakeZhihu(), model });
    const s = await newSession(app);
    const res = await plan(s, { origin: 'nanjing', destination: 'hangzhou', transport: '骑行' });
    expect(res.statusCode).toBe(200);
    expectContract(app, res, 'QilvJourneyPlanData');
    const d = res.json().data;
    expect(d.journeyId).toBeTruthy();
    expect(d.transport).toEqual({ raw: '骑行', category: 'ride' });
    expect(d.distanceKm).toBe(280);
    expect(d.daysApprox).toBe(3);
    expect(d.waypoints.map((w: { name: string }) => w.name)).toEqual(['南京', '湖州', '杭州']);
    expect(d.routeForDisplay.points[0]).toEqual([118.79, 32.06]);
    expect(d.routeForDisplay.points.at(-1)).toEqual([120.16, 30.27]);
    expect(d.disclaimer).toContain('非实时导航');
    expect(d.capturedAt).toBeTruthy();
  });

  it('同城：距离 < 50 公里、天数 ≥ 1', async () => {
    const model = new FakeModel();
    model.json = planJson({ distanceKm: 12, days: 1 });
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu: new FakeZhihu(), model });
    const s = await newSession(app);
    const res = await plan(s, { origin: 'nanjing', destination: 'nanjing', transport: '骑共享单车' });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.distanceKm).toBeLessThan(50);
    expect(d.daysApprox).toBeGreaterThanOrEqual(1);
    expect(d.transport.category).toBe('ride');
  });

  it('未知城市：404 QILV_UNKNOWN_CITY，不建旅程', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu: new FakeZhihu(), model: new FakeModel() });
    const s = await newSession(app);
    const res = await plan(s, { origin: 'nanjing', destination: 'guilin', transport: '骑行' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('QILV_UNKNOWN_CITY');
  });

  it('交通方式超 20 字：400', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu: new FakeZhihu(), model: new FakeModel() });
    const s = await newSession(app);
    const res = await plan(s, { origin: 'nanjing', destination: 'hangzhou', transport: '骑'.repeat(21) });
    expect(res.statusCode).toBe(400);
  });

  it('模型不可用：规则降级仍返回完整估算（宁杭直线约 200–400 公里）', async () => {
    const model = new FakeModel();
    (model as unknown as { chatJson: (o: unknown) => Promise<string> }).chatJson = async () => {
      throw new Error('model down');
    };
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu: new FakeZhihu(), model });
    const s = await newSession(app);
    const res = await plan(s, { origin: 'nanjing', destination: 'hangzhou', transport: '自驾' });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.distanceKm).toBeGreaterThanOrEqual(200);
    expect(d.distanceKm).toBeLessThanOrEqual(400);
    expect(d.daysApprox).toBeGreaterThanOrEqual(1);
    expect(d.routeForDisplay.points.length).toBeGreaterThanOrEqual(2);
    expect(d.waypoints.length).toBeGreaterThanOrEqual(2);
    expect(d.disclaimer).toContain('非实时导航');
  });

  it('mock 模式：返回［示意］规划并创建旅程（供 B4/B5 演示）', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const res = await plan(s, { origin: 'nanjing', destination: 'hangzhou', transport: '骑行' });
    expect(res.statusCode).toBe(200);
    expectContract(app, res, 'QilvJourneyPlanData');
    expect(res.json().meta.dataMode).toBe('mock');
    expect(res.json().data.waypoints[0].name).toContain('示意');
    expect(res.json().data.journeyId).toBeTruthy();
  });
});
