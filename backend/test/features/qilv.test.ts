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
