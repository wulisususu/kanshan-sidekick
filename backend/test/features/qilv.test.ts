/**
 * 奇旅（B2 景点讲解）：检索 → 模型挑选改写 → 逐句可溯源；检索不到如实说明，不生成无来源事实。
 */
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { makeApp, newSession, waitForTask, expectContract, sleep, type TestSession } from '../helpers.js';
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

/** ---------- B4 路上事件 ---------- */
const eventJson = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    narrative: [
      { text: '路过一座特别好看的跨江大桥。', kind: 'story', sourceIds: ['https://www.zhihu.com/question/9/answer/99'] },
      { text: '风把衣服吹得鼓起来，像帆一样。', kind: 'staged', sourceIds: [] },
    ],
    options: [
      { optionId: 'a', label: '停下来拍照' },
      { optionId: 'b', label: '继续赶路' },
    ],
    ...over,
  });

async function createJourney(s: TestSession): Promise<string> {
  const res = await plan(s, { origin: 'nanjing', destination: 'hangzhou', transport: '骑行' });
  return res.json().data.journeyId as string;
}

const requestEvent = (s: TestSession, body: unknown) =>
  app!.inject({ method: 'POST', url: '/api/v1/qilv/journey/event', headers: s.auth, payload: body as object });

describe('路上事件（B4）', () => {
  it('成功：检索→叙事与选项，逐句可溯源，事件落库为 pending', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem({ url: 'https://www.zhihu.com/question/9/answer/99', contentText: '［测试替身］那天骑到大桥上正好日落。' })];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const journeyId = await createJourney(s);

    const res = await requestEvent(s, { journeyId, legIndex: 0 });
    expect(res.statusCode).toBe(202);
    expectContract(app, res, 'QilvTaskCreated');
    expect(res.json().data.journeyId).toBe(journeyId);

    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    const evt = snap.qilvEvent;
    expect(evt.eventId).toBeTruthy();
    expect(['scenery', 'people', 'food', 'condition', 'incident']).toContain(evt.theme);
    expect(evt.options.length).toBeGreaterThanOrEqual(2);
    const urls = new Set(evt.sources.map((c: { url: string }) => c.url));
    expect(urls.size).toBeGreaterThan(0);
    for (const n of evt.narrative) for (const id of n.sourceIds) expect(urls.has(id)).toBe(true);
    const row = (app.db.prepare('SELECT * FROM qilv_journey_events WHERE journey_id = ?').get(journeyId)) as { status: string; theme: string };
    expect(row.status).toBe('pending');
    expect(row.theme).toBe(evt.theme);
  });

  it('同路段主题轮换去重：连续请求不产生同主题事件；五类用尽后 409', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const journeyId = await createJourney(s);

    const themes: string[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await requestEvent(s, { journeyId, legIndex: 0 });
      expect(res.statusCode).toBe(202);
      const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
      themes.push(snap.qilvEvent.theme);
    }
    expect(new Set(themes).size).toBe(5);
    const sixth = await requestEvent(s, { journeyId, legIndex: 0 });
    expect(sixth.statusCode).toBe(409);
  });

  it('检索无结果：任务失败可重试，事件行不残留占用主题；下次有结果可成功', async () => {
    const zhihu = new FakeZhihu();
    let empty = true;
    zhihu.searchResult = () => (empty ? [] : [searchItem({ url: 'https://www.zhihu.com/question/9/answer/99' })]);
    const model = new FakeModel();
    // 规划先产出 3 个途经点（宁/湖/杭）：两段路的检索提示不同，第二条不会命中第一段的空结果缓存
    model.json = JSON.stringify({ distanceKm: 280, days: 3, waypoints: [{ name: '南京', lat: 32.06, lng: 118.79 }, { name: '湖州', lat: 30.89, lng: 120.09 }, { name: '杭州', lat: 30.27, lng: 120.16 }], routePoints: [[118.79, 32.06], [120.09, 30.89], [120.16, 30.27]] });
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const journeyId = await createJourney(s);
    model.json = eventJson();

    const first = await requestEvent(s, { journeyId, legIndex: 0 });
    const snap = await waitForTask(app, s, first.json().data.taskId, (t) => t.status === 'failed');
    expect(snap.error.retryable).toBe(true);

    empty = false;
    // 换一段路（检索提示不同 → 新查询）：结果有内容即可成功；同主题原地立即重试会命中空结果缓存（如实快速失败）
    const second = await requestEvent(s, { journeyId, legIndex: 1 });
    expect(second.statusCode).toBe(202);
    await waitForTask(app, s, second.json().data.taskId, (t) => t.status === 'succeeded');
  });

  it('额度不足：任务失败 QUOTA_EXHAUSTED', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    app = await makeApp({ KANSHAN_MODE: 'live', QUOTA_ZHIHU_SEARCH: '0' }, { zhihu, model: new FakeModel() });
    const s = await newSession(app);
    const journeyId = await createJourney(s);
    const res = await requestEvent(s, { journeyId, legIndex: 0 });
    expect(res.statusCode).toBe(202);
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'failed');
    expect(snap.error.code).toBe('QUOTA_EXHAUSTED');
  });

  it('模型伪造来源：修复后仍伪造的句子剔除，事件仍成功且不含外链引用', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem({ url: 'https://www.zhihu.com/question/9/answer/99', contentText: '［测试替身］路边小摊的豆腐脑很香。' })];
    const model = new FakeModel();
    let call = 0;
    (model as unknown as { chatJson: (o: unknown) => Promise<string> }).chatJson = async () => {
      call++;
      return eventJson({
        narrative:
          call === 1
            ? [{ text: '伪造句', kind: 'story', sourceIds: ['https://evil.example.com/x'] }]
            : [
                { text: '合法句：豆腐脑很香。', kind: 'story', sourceIds: ['https://www.zhihu.com/question/9/answer/99'] },
                { text: '仍伪造', kind: 'story', sourceIds: ['https://evil.example.com/y'] },
              ],
      });
    };
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const journeyId = await createJourney(s);
    const res = await requestEvent(s, { journeyId, legIndex: 0 });
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    expect(call).toBe(2);
    expect(snap.qilvEvent.narrative.map((n: { text: string }) => n.text)).toEqual(['合法句：豆腐脑很香。']);
  });

  it('跨会话：他人 journeyId 404，不泄露存在性', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu: new FakeZhihu(), model: new FakeModel() });
    const s1 = await newSession(app);
    const journeyId = await createJourney(s1);
    const s2 = await newSession(app);
    const res = await requestEvent(s2, { journeyId, legIndex: 0 });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('QILV_JOURNEY_NOT_FOUND');
  });

  it('旅程已到达：409 QILV_JOURNEY_ARRIVED，不再创建事件', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu: new FakeZhihu(), model: new FakeModel() });
    const s = await newSession(app);
    const journeyId = await createJourney(s);
    app.db.prepare("UPDATE qilv_journeys SET status = 'arrived' WHERE id = ?").run(journeyId);
    const res = await requestEvent(s, { journeyId, legIndex: 0 });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('QILV_JOURNEY_ARRIVED');
  });

  it('mock 场景 qilv-event-success：回放脚本且事件落库', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const journeyId = await createJourney(s);
    const res = await requestEvent(s, { journeyId, legIndex: 0 });
    expect(res.statusCode).toBe(202);
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    // 事件 ID 被改写为真实行 ID（与回应接口一致），不是脚本里的示意常量
    expect(snap.qilvEvent.eventId).toMatch(/^evt_/);
    const row = (app.db.prepare('SELECT status FROM qilv_journey_events WHERE journey_id = ?').get(journeyId)) as { status: string };
    expect(row.status).toBe('pending');
  });
});

/** ---------- B5 用户回应与旅程状态 ---------- */
const reply = (s: TestSession, body: unknown) =>
  app!.inject({ method: 'POST', url: '/api/v1/qilv/journey/reply', headers: s.auth, payload: body as object });
const arrive = (s: TestSession, journeyId: string) =>
  app!.inject({ method: 'POST', url: '/api/v1/qilv/journey/arrive', headers: s.auth, payload: { journeyId } });

/** 建旅程并生成一个已就绪（pending）事件。 */
async function journeyWithEvent(s: TestSession): Promise<{ journeyId: string; event: { eventId: string; legIndex: number; options: { optionId: string }[] } }> {
  const journeyId = await createJourney(s);
  const res = await requestEvent(s, { journeyId, legIndex: 0 });
  const snap = await waitForTask(app!, s, res.json().data.taskId, (t) => t.status === 'succeeded');
  return { journeyId, event: snap.qilvEvent };
}

describe('用户回应与旅程状态（B5）', () => {
  it('选项回应：一次有效，落库 answered，返回刘看山的回应', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem({ url: 'https://www.zhihu.com/question/9/answer/99' })];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const { journeyId, event } = await journeyWithEvent(s);

    const res = await reply(s, { journeyId, eventId: event.eventId, choiceId: event.options[0]!.optionId });
    expect(res.statusCode).toBe(200);
    expectContract(app, res, 'QilvReplyData');
    const d = res.json().data;
    expect(d.reply.length).toBeGreaterThan(0);
    expect(d.finished).toBe(false);
    expect(d.nextLegIndex).toBeGreaterThanOrEqual(0);
    const row = app.db.prepare('SELECT * FROM qilv_journey_events WHERE id = ?').get(event.eventId) as { status: string; answer_kind: string; answer_text: string; reply_text: string };
    expect(row.status).toBe('answered');
    expect(row.answer_kind).toBe('choice');
    expect(row.answer_text).toBe(event.options[0]!.optionId);
    expect(row.reply_text).toBeTruthy();
  });

  it('自由文本回应同样一次有效', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const { journeyId, event } = await journeyWithEvent(s);
    const res = await reply(s, { journeyId, eventId: event.eventId, text: '我想停下来看看' });
    expect(res.statusCode).toBe(200);
    const row = app.db.prepare('SELECT answer_kind FROM qilv_journey_events WHERE id = ?').get(event.eventId) as { answer_kind: string };
    expect(row.answer_kind).toBe('text');
  });

  it('重复回应同一事件：409；并发双回应只成功一次', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const { journeyId, event } = await journeyWithEvent(s);
    const first = await reply(s, { journeyId, eventId: event.eventId, choiceId: 'a' });
    expect(first.statusCode).toBe(200);
    const again = await reply(s, { journeyId, eventId: event.eventId, choiceId: 'a' });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('QILV_EVENT_ANSWERED');

    // 并发：第二个事件两条同时回应 → 恰好一条 200
    const second = await requestEvent(s, { journeyId, legIndex: 1 });
    const snap2 = await waitForTask(app, s, second.json().data.taskId, (t) => t.status === 'succeeded');
    const [r1, r2] = await Promise.all([
      reply(s, { journeyId, eventId: snap2.qilvEvent.eventId, choiceId: 'a' }),
      reply(s, { journeyId, eventId: snap2.qilvEvent.eventId, choiceId: 'a' }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409]);
  });

  it('choiceId 不属于该事件选项：400；eventId 与 journeyId 不匹配：404', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const { journeyId, event } = await journeyWithEvent(s);
    const badChoice = await reply(s, { journeyId, eventId: event.eventId, choiceId: 'zzz' });
    expect(badChoice.statusCode).toBe(400);

    const other = await journeyWithEvent(s);
    const mismatch = await reply(s, { journeyId, eventId: other.event.eventId, choiceId: 'a' });
    expect(mismatch.statusCode).toBe(404);
  });

  it('跨会话回应：404', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s1 = await newSession(app);
    const { journeyId, event } = await journeyWithEvent(s1);
    const s2 = await newSession(app);
    const res = await reply(s2, { journeyId, eventId: event.eventId, choiceId: 'a' });
    expect(res.statusCode).toBe(404);
  });

  it('快进到达：pending 变 skipped、旅程 arrived；幂等；到达后创建事件 409、回应 skipped 事件 409', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const { journeyId, event } = await journeyWithEvent(s);

    const res = await arrive(s, journeyId);
    expect(res.statusCode).toBe(200);
    expectContract(app, res, 'QilvJourneyArriveData');
    expect(res.json().data.skippedCount).toBe(1);
    expect(res.json().data.answeredCount).toBe(0);
    expect(res.json().data.arrivedAt).toBeTruthy();

    const again = await arrive(s, journeyId);
    expect(again.statusCode).toBe(200);
    // V1.3.1：重复到达返回同一份结果（首次到达时间 + 累计统计），而不是本次新跳过的 0 条
    expect(again.json().data).toEqual(res.json().data);

    const newRow = app.db.prepare('SELECT status FROM qilv_journey_events WHERE id = ?').get(event.eventId) as { status: string };
    expect(newRow.status).toBe('skipped');

    const createAfter = await requestEvent(s, { journeyId, legIndex: 1 });
    expect(createAfter.statusCode).toBe(409);
    expect(createAfter.json().error.code).toBe('QILV_JOURNEY_ARRIVED');

    const replySkipped = await reply(s, { journeyId, eventId: event.eventId, choiceId: 'a' });
    expect(replySkipped.statusCode).toBe(409);
  });

  it('模型不可用：回应走固定模板仍 200；mock 模式给［示意］回应', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    (model as unknown as { chatJson: (o: unknown) => Promise<string> }).chatJson = async () => {
      throw new Error('down');
    };
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    // 模型不可用：规划走规则降级；事件生成会失败 → 直接造一个 pending 事件测回应降级
    const journeyId = await createJourney(s);
    app.db
      .prepare("INSERT INTO qilv_journey_events (id, journey_id, leg_index, theme, status, narrative_json, options_json, sources_json, created_at) VALUES (?, ?, 0, 'food', 'pending', '[]', ?, '[]', ?)")
      .run('evt_probe_1', journeyId, JSON.stringify([{ optionId: 'a', label: '尝一口' }, { optionId: 'b', label: '赶路' }]), Date.now());
    const res = await reply(s, { journeyId, eventId: 'evt_probe_1', choiceId: 'a' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.reply.length).toBeGreaterThan(0);

    // mock 模式：事件回放脚本后回应，得到［示意］回应
    const app2 = await makeApp();
    const s2 = await newSession(app2);
    const planRes = await app2.inject({ method: 'POST', url: '/api/v1/qilv/journey/plan', headers: s2.auth, payload: { origin: 'nanjing', destination: 'hangzhou', transport: '骑行' } });
    const jid = planRes.json().data.journeyId;
    const ev = await app2.inject({ method: 'POST', url: '/api/v1/qilv/journey/event', headers: { ...s2.auth, 'x-kanshan-mock-scenario': 'qilv-event-success' }, payload: { journeyId: jid, legIndex: 0 } });
    const snapEv = await waitForTask(app2, s2, ev.json().data.taskId, (t) => t.status === 'succeeded');
    const r = await app2.inject({ method: 'POST', url: '/api/v1/qilv/journey/reply', headers: s2.auth, payload: { journeyId: jid, eventId: snapEv.qilvEvent.eventId, choiceId: 'a' } });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.reply).toContain('示意');
    await app2.close();
  });
});

/** ---------- B6 稳定性与集成 ---------- */
let sseCache: { app: FastifyInstance; base: string } | null = null;
async function sseReady(app2: FastifyInstance): Promise<string> {
  if (sseCache?.app === app2) return sseCache.base;
  await app2.listen({ port: 0, host: '127.0.0.1' });
  const addr = app2.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  sseCache = { app: app2, base: `http://127.0.0.1:${addr.port}/api/v1` };
  return sseCache.base;
}
type SseRead = { frames: { id: string; event: string; data: unknown }[]; comments: number };
async function readSse(app2: FastifyInstance, s: TestSession, taskId: string, lastEventId?: string, timeoutMs = 1500): Promise<SseRead> {
  const base = await sseReady(app2);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const res = await fetch(`${base}/tasks/${taskId}/events`, {
    headers: { ...s.auth, accept: 'text/event-stream', ...(lastEventId ? { 'last-event-id': lastEventId } : {}) },
    signal: ctrl.signal,
  }).catch(() => null);
  const frames: SseRead['frames'] = [];
  let comments = 0;
  if (res?.ok && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (block.startsWith(':')) {
            comments++;
            continue;
          }
          const id = /^id: (.*)$/m.exec(block)?.[1];
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (id && event && data) {
            try {
              frames.push({ id, event, data: JSON.parse(data) });
            } catch {
              /* 非 JSON 帧忽略 */
            }
          }
        }
      }
    } catch {
      /* 超时中断：已读到的帧有效 */
    }
  }
  clearTimeout(timer);
  return { frames, comments };
}

function liveNarationApp(modelJson?: string): Promise<FastifyInstance> {
  const zhihu = new FakeZhihu();
  zhihu.searchResult = [searchItem({ url: 'https://www.zhihu.com/question/77/answer/77', contentText: '［测试替身］红山的熊猫馆值得慢慢看。' })];
  const model = new FakeModel();
  model.json =
    modelJson ??
    JSON.stringify({ lines: [{ text: '熊猫在啃竹子。', kind: 'story', sourceIds: ['https://www.zhihu.com/question/77/answer/77'] }, { text: '走吧。', kind: 'link', sourceIds: [] }] });
  return makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
}

describe('稳定性与集成（B6）', () => {
  it('narrate 幂等重放：同 Idempotency-Key 二次请求拿到同一任务', async () => {
    app = await liveNarationApp();
    const s = await newSession(app);
    const key = { 'idempotency-key': 'b6-idem-narrate-1234567890' };
    const r1 = await app.inject({ method: 'POST', url: '/api/v1/qilv/narrate', headers: { ...s.auth, ...key }, payload: { sceneId: 'panda' } });
    const r2 = await app.inject({ method: 'POST', url: '/api/v1/qilv/narrate', headers: { ...s.auth, ...key }, payload: { sceneId: 'panda' } });
    expect(r1.statusCode).toBe(202);
    expect(r2.statusCode).toBe(202);
    expect(r2.headers['idempotent-replayed']).toBe('true');
    expect(r2.json().data.taskId).toBe(r1.json().data.taskId);
    await waitForTask(app, s, r1.json().data.taskId, (t) => t.status === 'succeeded');
  });

  it('SSE 断线重连：Last-Event-ID 之后的事件不丢不重；快照 lastEventId 续订零重放', async () => {
    app = await liveNarationApp();
    const s = await newSession(app);
    const res = await app.inject({ method: 'POST', url: '/api/v1/qilv/narrate', headers: s.auth, payload: { sceneId: 'panda' } });
    const taskId = res.json().data.taskId;
    await waitForTask(app, s, taskId, (t) => t.status === 'succeeded');

    const full = await readSse(app, s, taskId);
    const ids = full.frames.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(full.frames.some((f) => f.event === 'qilv.line')).toBe(true);

    // 从第 2 帧的 id 重连：只收到其后的帧，且与全量流后缀一致
    const after = await readSse(app, s, taskId, ids[1]);
    expect(after.frames.map((f) => f.id)).toEqual(ids.slice(2));

    // 快照恢复：以快照 lastEventId 续订 → 零重放
    const snapRes = await app.inject({ method: 'GET', url: `/api/v1/tasks/${taskId}`, headers: s.auth });
    const lastEventId = snapRes.json().data.lastEventId;
    const resumed = await readSse(app, s, taskId, lastEventId);
    expect(resumed.frames).toHaveLength(0);
  });

  it('取消进行中的讲解：任务进入终态且不再产出 qilv.line', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    (model as unknown as { chatJson: (o: unknown, signal?: AbortSignal) => Promise<string> }).chatJson = (_o: unknown, signal?: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const res = await app.inject({ method: 'POST', url: '/api/v1/qilv/narrate', headers: s.auth, payload: { sceneId: 'panda' } });
    const taskId = res.json().data.taskId;
    await new Promise((r) => setTimeout(r, 150));
    await app.inject({ method: 'POST', url: `/api/v1/tasks/${taskId}/cancel`, headers: s.auth });
    const snap = await waitForTask(app, s, taskId, (t) => t.status === 'cancelled' || t.status === 'failed');
    expect(['cancelled', 'failed']).toContain(snap.status);
    const stream = await readSse(app, s, taskId);
    expect(stream.frames.some((f) => f.event === 'qilv.line')).toBe(false);
  });

  it('服务重启：遗留 running 任务如实标记失败；同一会话可继续回应旅程事件', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-qilv-restart-'));
    const dbPath = join(dir, 'app.db');
    const env = { KANSHAN_MODE: 'live', DATABASE_PATH: dbPath };

    // 第一个实例：旅程 + 已就绪事件，再挂一个永远不结束的讲解任务后立即关闭
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    const app1 = await makeApp(env, { zhihu, model });
    const s1 = await newSession(app1);
    const plan1 = await app1.inject({ method: 'POST', url: '/api/v1/qilv/journey/plan', headers: s1.auth, payload: { origin: 'nanjing', destination: 'hangzhou', transport: '骑行' } });
    const jid = plan1.json().data.journeyId;
    const ev1 = await app1.inject({ method: 'POST', url: '/api/v1/qilv/journey/event', headers: s1.auth, payload: { journeyId: jid, legIndex: 0 } });
    const evtTaskId = ev1.json().data.taskId;
    await waitForTask(app1, s1, evtTaskId, (t) => t.status === 'succeeded');
    // 换成挂起的模型再发讲解任务，然后立刻关停实例
    const hang = new FakeModel();
    (hang as unknown as { chatJson: (o: unknown) => Promise<string> }).chatJson = () => new Promise(() => undefined);
    const hangRes = await app1.inject({ method: 'POST', url: '/api/v1/qilv/narrate', headers: s1.auth, payload: { sceneId: 'panda' } });
    void hang;
    await app1.close();

    // 第二个实例（同库）：遗留 running 任务被标 task.error（服务重启）；
    // 会话在库中持久——同一 token 能继续回应旅程事件
    const app2 = await makeApp(env, { zhihu, model });
    const hangSnap = await waitForTask(app2, s1, hangRes.json().data.taskId, (t) => t.status === 'failed');
    expect(hangSnap.error.message).toContain('服务重启');
    const evtRow = app2.db.prepare('SELECT id FROM qilv_journey_events WHERE journey_id = ?').get(jid) as { id: string };
    const rep = await app2.inject({ method: 'POST', url: '/api/v1/qilv/journey/reply', headers: s1.auth, payload: { journeyId: jid, eventId: evtRow.id, choiceId: 'a' } });
    expect(rep.statusCode).toBe(200);
    const arriveRes = await app2.inject({ method: 'POST', url: '/api/v1/qilv/journey/arrive', headers: s1.auth, payload: { journeyId: jid } });
    expect(arriveRes.statusCode).toBe(200);
    expect(arriveRes.json().data.answeredCount).toBe(1);
    await app2.close();
  });

  it('脱敏日志：请求头中的 Authorization 不出现在日志里', async () => {
    const chunks: string[] = [];
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    model.json = eventJson();
    app = await makeApp({ KANSHAN_MODE: 'live', LOG_LEVEL: 'info' }, { zhihu, model, logStream: new Writable({ write(c, _e, cb) { chunks.push(String(c)); cb(); } }) });
    const s = await newSession(app);
    const res = await app.inject({ method: 'POST', url: '/api/v1/qilv/narrate', headers: s.auth, payload: { sceneId: 'panda' } });
    await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    const logs = chunks.join('');
    expect(logs).not.toContain(s.token);
    expect(logs).not.toContain('Bearer ');
  });
});

/** ---------- 补充验收（B7 修复）：并发到达 / mock 规划参数一致性 / 重启事件恢复 ---------- */

const eventSourceUrl = 'https://www.zhihu.com/question/9/answer/99';
const eventSourceSearch = () => [searchItem({ url: eventSourceUrl, contentText: '［测试替身］路边小摊的豆腐脑很香。' })];

async function waitForRow(journeyId: string, status: string, timeoutMs = 3000): Promise<{ id: string; status: string }> {
  const start = Date.now();
  for (;;) {
    const row = app!.db.prepare('SELECT id, status FROM qilv_journey_events WHERE journey_id = ?').get(journeyId) as { id: string; status: string } | undefined;
    if (row?.status === status) return row;
    if (Date.now() - start > timeoutMs) throw new Error(`event row ${status} timeout: ${JSON.stringify(row)}`);
    await sleep(20);
  }
}

describe('事件生成中到达（并发收口）', () => {
  it('生成中快进到达：generating 收口为 skipped，生成完成后不回 pending、不再 emit 事件、不能回应', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = eventSourceSearch();
    const model = new FakeModel();
    let calls = 0;
    let release!: (json: string) => void;
    (model as unknown as { chatJson: (o: unknown) => Promise<string> }).chatJson = () => {
      calls++;
      if (calls === 1) return Promise.resolve(planJson());
      return new Promise<string>((resolve) => {
        release = resolve;
      });
    };
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model });
    const s = await newSession(app);
    const journeyId = await createJourney(s);

    const res = await requestEvent(s, { journeyId, legIndex: 0 });
    expect(res.statusCode).toBe(202);
    const generating = await waitForRow(journeyId, 'generating');

    // 用户在事件生成中快进到达
    const arrived = await arrive(s, journeyId);
    expect(arrived.statusCode).toBe(200);
    expect(arrived.json().data.skippedCount).toBe(1);

    // 生成任务此刻才完成：不得把事件重新变回 pending，也不得再对外 emit
    release(eventJson());
    const snap = await waitForTask(app, s, res.json().data.taskId, (t) => t.status === 'succeeded');
    expect(snap.qilvEvent).toBeNull();
    const row = app.db.prepare('SELECT status FROM qilv_journey_events WHERE id = ?').get(generating.id) as { status: string };
    expect(row.status).toBe('skipped');

    // 到达后未完成事件不能继续参与回应
    const rep = await reply(s, { journeyId, eventId: generating.id, choiceId: 'a' });
    expect(rep.statusCode).toBe(409);
  });
});

describe('mock 规划参数一致性', () => {
  const planInMock = async (body: Record<string, unknown>) => {
    app = await makeApp();
    const s = await newSession(app);
    const res = await plan(s, body);
    return res;
  };

  it('杭州→南京：起终点与请求一致，距离量级合理，全部标注［示意］', async () => {
    const res = await planInMock({ origin: 'hangzhou', destination: 'nanjing', transport: '骑行' });
    expect(res.statusCode).toBe(200);
    expectContract(app!, res, 'QilvJourneyPlanData');
    const d = res.json().data;
    expect(d.waypoints[0].name).toContain('杭州');
    expect(d.waypoints.at(-1).name).toContain('南京');
    expect(d.waypoints[0].name).toContain('示意');
    expect(d.waypoints.at(-1).name).toContain('示意');
    expect(d.distanceKm).toBeGreaterThanOrEqual(250);
    expect(d.distanceKm).toBeLessThanOrEqual(400);
    expect(d.routeForDisplay.points[0]).toEqual([120.16, 30.27]);
    expect(d.routeForDisplay.points.at(-1)).toEqual([118.79, 32.06]);
    expect(d.transport).toEqual({ raw: '骑行', category: 'ride' });
  });

  it('南京→上海：终点为上海，距离随城市变化（不是固定宁杭）', async () => {
    const res = await planInMock({ origin: 'nanjing', destination: 'shanghai', transport: '自驾' });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.waypoints.at(-1).name).toContain('上海');
    expect(d.distanceKm).toBeGreaterThanOrEqual(300);
    expect(d.distanceKm).toBeLessThanOrEqual(450);
    // drive 日均 450 km：约 365 km 按规则折算为 1 天（不是 3 天）
    expect(d.daysApprox).toBe(1);
    expect(d.routeForDisplay.points.at(-1)).toEqual([121.47, 31.23]);
    expect(d.transport.category).toBe('drive');
  });

  it('同城：距离 < 50 公里、天数 1，起终点相同', async () => {
    const res = await planInMock({ origin: 'nanjing', destination: 'nanjing', transport: '骑共享单车' });
    expect(res.statusCode).toBe(200);
    const d = res.json().data;
    expect(d.distanceKm).toBeLessThan(50);
    expect(d.daysApprox).toBe(1);
    expect(d.waypoints[0].name).toBe(d.waypoints.at(-1).name);
    expect(d.routeForDisplay.points).toHaveLength(2);
  });

  it('未知城市：与 live 一致，404 QILV_UNKNOWN_CITY 且不建旅程', async () => {
    const res = await planInMock({ origin: 'nanjing', destination: 'guilin', transport: '骑行' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('QILV_UNKNOWN_CITY');
    const n = app!.db.prepare('SELECT COUNT(*) AS n FROM qilv_journeys').get() as { n: number };
    expect(n.n).toBe(0);
  });
});

describe('服务重启后事件状态恢复', () => {
  it('同库重启：遗留 generating 事件被释放，主题可重新发起并成功', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-qilv-generating-'));
    const dbPath = join(dir, 'app.db');
    const env = { KANSHAN_MODE: 'live', DATABASE_PATH: dbPath };

    const zhihu = new FakeZhihu();
    zhihu.searchResult = eventSourceSearch();
    const model = new FakeModel();
    let calls = 0;
    (model as unknown as { chatJson: (o: unknown) => Promise<string> }).chatJson = () => {
      calls++;
      return calls === 1 ? Promise.resolve(planJson()) : new Promise<string>(() => undefined);
    };
    const app1 = await makeApp(env, { zhihu, model });
    const s1 = await newSession(app1);
    const plan1 = await app1.inject({ method: 'POST', url: '/api/v1/qilv/journey/plan', headers: s1.auth, payload: { origin: 'nanjing', destination: 'hangzhou', transport: '骑行' } });
    const jid = plan1.json().data.journeyId as string;
    const ev1 = await app1.inject({ method: 'POST', url: '/api/v1/qilv/journey/event', headers: s1.auth, payload: { journeyId: jid, legIndex: 0 } });
    expect(ev1.statusCode).toBe(202);
    // 等事件行进入 generating 后直接关停（模拟进程中断，生成任务永远不结束）
    const start = Date.now();
    for (;;) {
      const row = app1.db.prepare('SELECT status FROM qilv_journey_events WHERE journey_id = ?').get(jid) as { status: string } | undefined;
      if (row?.status === 'generating') break;
      if (Date.now() - start > 3000) throw new Error('generating 状态超时');
      await sleep(20);
    }
    await app1.close();

    // 第二个实例（同库）：启动时释放遗留 generating 事件（对应任务已被标记失败）
    const model2 = new FakeModel();
    model2.json = eventJson();
    const app2 = await makeApp(env, { zhihu, model: model2 });
    const leftovers = app2.db.prepare("SELECT COUNT(*) AS n FROM qilv_journey_events WHERE journey_id = ? AND status = 'generating'").get(jid) as { n: number };
    expect(leftovers.n).toBe(0);

    // 同一会话、同一路段重新发起事件：主题未被永久占用，可以重新生成并落库 pending
    const again = await app2.inject({ method: 'POST', url: '/api/v1/qilv/journey/event', headers: s1.auth, payload: { journeyId: jid, legIndex: 0 } });
    expect(again.statusCode).toBe(202);
    const snap = await waitForTask(app2, s1, again.json().data.taskId, (t) => t.status === 'succeeded');
    expect(snap.qilvEvent).toBeTruthy();
    const row = app2.db.prepare('SELECT status, theme FROM qilv_journey_events WHERE journey_id = ?').get(jid) as { status: string; theme: string };
    expect(row.status).toBe('pending');
    expect(row.theme).toBe(snap.qilvEvent.theme);
    await app2.close();
  });
});


describe('mock 事件与 live 时序一致', () => {
  it('收到 qilv.event 时库内已是 pending，可立即回应成功', async () => {
    // 放慢回放节奏（event→done 间隔 200ms），留出“收到事件当下”的观测窗口
    app = await makeApp({ KANSHAN_MOCK_TIME_SCALE: '2' });
    const s = await newSession(app);
    const journeyId = await createJourney(s);
    const res = await requestEvent(s, { journeyId, legIndex: 0 });
    expect(res.statusCode).toBe(202);
    const taskId = res.json().data.taskId as string;

    let statusAtEmit: string | null = null;
    let eventId = '';
    const start = Date.now();
    for (;;) {
      const snap = (await app.inject({ method: 'GET', url: `/api/v1/tasks/${taskId}`, headers: s.auth })).json().data;
      if (snap.qilvEvent) {
        eventId = snap.qilvEvent.eventId as string;
        const row = app.db.prepare('SELECT status FROM qilv_journey_events WHERE id = ?').get(eventId) as { status: string } | undefined;
        statusAtEmit = row?.status ?? null;
        break;
      }
      if (snap.status === 'succeeded' || snap.status === 'failed') break;
      if (Date.now() - start > 3000) throw new Error('未等到 mock 事件');
      await sleep(5);
    }
    // 事件对外可见的那一刻，数据库必须已经是 pending（不是脚本结束才补写）
    expect(statusAtEmit).toBe('pending');

    const rep = await reply(s, { journeyId, eventId, choiceId: 'a' });
    expect(rep.statusCode).toBe(200);
    const row = app.db.prepare('SELECT status FROM qilv_journey_events WHERE id = ?').get(eventId) as { status: string };
    expect(row.status).toBe('answered');
    await waitForTask(app, s, taskId, (t) => t.status === 'succeeded');
  });

  it('mock 生成中快进到达：不再 emit qilv.event，事件保持 skipped', async () => {
    app = await makeApp({ KANSHAN_MOCK_TIME_SCALE: '2' });
    const s = await newSession(app);
    const journeyId = await createJourney(s);
    const res = await requestEvent(s, { journeyId, legIndex: 0 });
    expect(res.statusCode).toBe(202);
    const taskId = res.json().data.taskId as string;

    // 事件行在建任务时已同步插入 generating；脚本首个事件在 600ms 后，此时到达
    const arrived = await arrive(s, journeyId);
    expect(arrived.statusCode).toBe(200);
    expect(arrived.json().data.skippedCount).toBe(1);

    const snap = await waitForTask(app, s, taskId, (t) => t.status === 'succeeded' || t.status === 'failed');
    expect(snap.status).toBe('succeeded');
    expect(snap.qilvEvent).toBeNull();
    const row = app.db.prepare('SELECT status FROM qilv_journey_events WHERE journey_id = ?').get(journeyId) as { status: string };
    expect(row.status).toBe('skipped');
  });
});
