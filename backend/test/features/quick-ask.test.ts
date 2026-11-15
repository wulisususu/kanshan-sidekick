/**
 * 队友 C：随手问业务（规范 API-06）——请求校验、追问归属与上下文、来源卡映射。
 * 引擎是真实的 LiveQuickAskEngine，知乎与模型是测试替身，不访问网络。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { GENERAL_MODEL_SYSTEM_PROMPT, LiveQuickAskEngine } from '../../src/core/ask/engine.js';
import { ConversationStore, HISTORY_TURNS } from '../../src/features/quick-ask/conversations.js';
import { mapSources, SOURCE_EXCERPT_MAX } from '../../src/features/quick-ask/sources.js';
import { normalizeQuestion } from '../../src/features/quick-ask/validate.js';
import { FakeModel, FakeZhihu, searchItem } from '../fakes.js';
import { FakeClock, expectContract, makeApp, newSession, waitForTask, type TestSession } from '../helpers.js';

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

const AT = '2026-11-14T06:00:00Z';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const finished = (t: Record<string, any>) => ['succeeded', 'failed', 'cancelled'].includes(t.status);

describe('mapSources（队友 C）', () => {
  it('可信 URL 去 utm、标题去“ - 知乎”、作者为空保持 null、赞同数缺失为 null、摘录去标签并截断', () => {
    const cards = mapSources(
      [
        searchItem({
          title: '<em>RAG</em> 和微调怎么选？ - 知乎',
          url: 'https://www.zhihu.com/question/1/answer/2?utm_medium=openapi_platform&utm_source=abc',
          authorName: null,
          voteUpCount: null,
          contentText: `<em>RAG</em> 适合知识经常变化的场景。${'很长的正文'.repeat(60)}`,
        }),
      ],
      'q',
      AT,
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ title: 'RAG 和微调怎么选？', url: 'https://www.zhihu.com/question/1/answer/2', authorName: null, voteUpCount: null, capturedAt: AT });
    expect(cards[0]!.excerpt!.startsWith('RAG 适合')).toBe(true);
    expect(Array.from(cards[0]!.excerpt!).length).toBeLessThanOrEqual(SOURCE_EXCERPT_MAX);
    expect(cards[0]!.excerpt!.endsWith('…')).toBe(true);
  });

  it('不可信链接丢弃；按清洗后的 URL 去重；保持搜索顺序；最多 3 条；空摘录为 null；0 赞保留为 0', () => {
    const cards = mapSources(
      [
        searchItem({ title: '恶意', url: 'javascript:alert(1)' }),
        searchItem({ title: '非知乎', url: 'https://example.com/question/1' }),
        searchItem({ title: '一', url: 'https://www.zhihu.com/question/1?utm_source=a', voteUpCount: 0, contentText: '   ' }),
        searchItem({ title: '一（重复）', url: 'https://www.zhihu.com/question/1?utm_source=b' }),
        searchItem({ title: '二', url: 'https://zhuanlan.zhihu.com/p/2' }),
        searchItem({ title: ' - 知乎', url: 'https://www.zhihu.com/question/9' }),
        searchItem({ title: '三', url: 'https://www.zhihu.com/question/3/answer/3' }),
        searchItem({ title: '四', url: 'https://www.zhihu.com/question/4' }),
      ],
      'q',
      AT,
    );
    expect(cards.map((c) => c.title)).toEqual(['一', '二', '三']);
    expect(cards[0]).toMatchObject({ voteUpCount: 0, excerpt: null });
  });

  it('空输入 → 空数组（引擎据此报 sourceStatus=empty）', () => {
    expect(mapSources([], 'q', AT)).toEqual([]);
  });

  it('结果符合 SourceCard 契约', async () => {
    app = await makeApp();
    for (const c of mapSources([searchItem(), searchItem({ url: 'https://zhuanlan.zhihu.com/p/1', authorName: null, voteUpCount: null, contentText: null })], 'q', AT)) {
      expect(app.contract.validate('SourceCard', c)).toEqual({ ok: true });
    }
  });
});

describe('请求校验（队友 C）', () => {
  it('去首尾空白后按码点计 4–2000；emoji 按 1 个字计', () => {
    expect(normalizeQuestion('  四个字啊  ')).toBe('四个字啊');
    expect(normalizeQuestion('😀😀😀😀')).toBe('😀😀😀😀');
    expect(() => normalizeQuestion('    ')).toThrow(/不能为空/);
    expect(() => normalizeQuestion('三个字')).toThrow(/至少/);
    expect(normalizeQuestion('字'.repeat(2000))).toHaveLength(2000);
    expect(() => normalizeQuestion('字'.repeat(2001))).toThrow(/最多/);
  });

  it('live：空、过短、过长、非法 sourceContext、多余字段 → 400 VALIDATION_ERROR，且不创建任务、不扣额度', async () => {
    const zhihu = new FakeZhihu();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu });
    const s = await newSession(app);
    const bad: unknown[] = [
      { question: '   ', conversationId: null },
      { question: '短', conversationId: null },
      { question: '字'.repeat(2001), conversationId: null },
      { question: '正常的问题', conversationId: null, sourceContext: 'browser' },
      { question: '正常的问题', conversationId: null, extra: 1 },
      { conversationId: null },
    ];
    for (const payload of bad) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/ask', headers: s.auth, payload: payload as object });
      expect(r.statusCode, JSON.stringify(payload)).toBe(400);
      expectContract(app, r);
      expect(r.json().error.code).toBe('VALIDATION_ERROR');
    }
    expect(zhihu.calls.search + zhihu.calls.directChat).toBe(0);
  });
});

describe('追问归属与上下文（队友 C）', () => {
  async function setup() {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    const model = new FakeModel();
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model, clock: new FakeClock() });
    return { zhihu, model, s: await newSession(app) };
  }
  const ask = (s: TestSession, question: string, conversationId: string | null) => app.inject({ method: 'POST', url: '/api/v1/ask', headers: s.auth, payload: { question, conversationId } });

  it('追问把同一会话已完成的问答按顺序带给直答；新会话不带上下文', async () => {
    const { zhihu, s } = await setup();
    zhihu.chat = [{ type: 'answer', text: '第一轮的回答内容。' }, { type: 'done' }];
    const first = (await ask(s, 'RAG 是什么？', null)).json().data;
    expectContract(app, { statusCode: 202, json: () => ({ data: first, meta: { requestId: 'r', dataMode: 'live', servedAt: AT } }) }, 'AskTaskCreated');
    await waitForTask(app, s, first.taskId, finished);
    zhihu.chat = [{ type: 'answer', text: '第二轮的回答内容。' }, { type: 'done' }];
    const second = (await ask(s, '那微调呢？？', first.conversationId)).json().data;
    expect(second.conversationId).toBe(first.conversationId);
    expect(second.taskId).not.toBe(first.taskId);
    await waitForTask(app, s, second.taskId, finished);
    expect(zhihu.directMessages[1]).toEqual([
      { role: 'user', content: 'RAG 是什么？' },
      { role: 'assistant', content: '第一轮的回答内容。' },
      { role: 'user', content: '那微调呢？？' },
    ]);
    await waitForTask(app, s, (await ask(s, '另起一个话题', null)).json().data.taskId, finished);
    expect(zhihu.directMessages[2]).toEqual([{ role: 'user', content: '另起一个话题' }]);
  });

  it('追问的来源搜索带上上一轮问题（单独搜“那……呢”会得到无关来源，联调实测）；新会话只搜当前问题', async () => {
    const { zhihu, s } = await setup();
    const first = (await ask(s, 'RAG 和微调有什么区别？', null)).json().data;
    await waitForTask(app, s, first.taskId, finished);
    await waitForTask(app, s, (await ask(s, '那什么时候应该两者结合？', first.conversationId)).json().data.taskId, finished);
    expect(zhihu.searchQueries).toEqual(['RAG 和微调有什么区别？', 'RAG 和微调有什么区别？ 那什么时候应该两者结合？']);
    expect(LiveQuickAskEngine.sourceQuery('当前问题', [])).toBe('当前问题');
  });

  it('较长的追问：优先完整保留当前问题（含末尾限定条件），剩余空间才给上一轮问题；总长不超过 100 字', async () => {
    const prev = '上一轮问题'.repeat(12); // 60 字
    const current = `${'当前问题的前半段描述'.repeat(7)}，限定条件：只看 2026 年以后的经验`; // 约 90 字
    const q = LiveQuickAskEngine.sourceQuery(current, [{ question: prev, answer: 'a' }]);
    expect(q.endsWith(current)).toBe(true);
    expect(Array.from(q).length).toBeLessThanOrEqual(100);
    expect(q.startsWith('上一轮问题')).toBe(true);
    // 剩余空间不足 8 字时不带上下文
    const almostFull = '长'.repeat(95);
    expect(LiveQuickAskEngine.sourceQuery(almostFull, [{ question: prev, answer: 'a' }])).toBe(almostFull);
    // 短追问：上一轮问题完整带上
    expect(LiveQuickAskEngine.sourceQuery('那第二种呢？', [{ question: '甲和乙哪个好？', answer: 'a' }])).toBe('甲和乙哪个好？ 那第二种呢？');

    // 端到端：直答收到完整问题，知乎搜索也收到末尾的限定条件
    const { zhihu, s } = await setup();
    const first = (await ask(s, prev, null)).json().data;
    await waitForTask(app, s, first.taskId, finished);
    await waitForTask(app, s, (await ask(s, current, first.conversationId)).json().data.taskId, finished);
    expect(zhihu.directMessages.at(-1)!.at(-1)!.content).toBe(current);
    expect(zhihu.searchQueries.at(-1)!.endsWith('只看 2026 年以后的经验')).toBe(true);
  });

  it('失败或只有来源的回答不进入追问上下文', async () => {
    const { zhihu, model, s } = await setup();
    zhihu.chat = [new Error('boom')];
    model.pieces = [new Error('model down')];
    const first = (await ask(s, '会失败的问题', null)).json().data;
    const snap = await waitForTask(app, s, first.taskId, finished);
    expect(snap).toMatchObject({ status: 'succeeded', answerStatus: 'failed', sourceStatus: 'available' });
    zhihu.chat = [{ type: 'answer', text: '回答。' }, { type: 'done' }];
    const follow = (await ask(s, '继续追问一下', first.conversationId)).json().data;
    await waitForTask(app, s, follow.taskId, finished);
    expect(zhihu.directMessages.at(-1)).toEqual([{ role: 'user', content: '继续追问一下' }]);
  });

  it('别人的 conversationId 与不存在一样 → 400（不按 deviceId 判断归属）', async () => {
    const { s } = await setup();
    const conv = (await ask(s, '我的问题', null)).json().data.conversationId;
    const other = await newSession(app, { deviceId: s.deviceId }); // 同一 deviceId、不同归属
    const r = await ask(other, '偷看别人的会话', conv);
    expect(r.statusCode).toBe(400);
    expect(r.json().error.details).toContainEqual({ field: 'conversationId', reason: 'not_found' });
    expect((await ask(s, '不存在的会话', 'conv_nope')).statusCode).toBe(400);
  });

  it('ConversationStore：只取最近几轮、回答截断；过期清理', async () => {
    const { s } = await setup();
    const clock = app.clock as FakeClock;
    const store = new ConversationStore(app.db, clock);
    const conv = store.resolve(null, 'own_x', 'live');
    for (let i = 0; i < HISTORY_TURNS + 2; i++) {
      clock.advance(1000);
      store.recordTurn({ conversationId: conv, taskId: `t${i}`, question: `问${i}`, answer: '答'.repeat(2000), provider: 'zhihu-direct' });
    }
    const h = store.history(conv);
    expect(h.map((t) => t.question)).toEqual(['问2', '问3', '问4', '问5']);
    expect(Array.from(h[0]!.answer).length).toBeLessThanOrEqual(1200);
    clock.advance(25 * 3600_000);
    expect(store.purge()).toBe(HISTORY_TURNS + 2);
    expect(store.history(conv)).toEqual([]);
    void s;
  });

  it('不透传推理与提示词：快照、事件里没有 reasoning 原文和系统提示词', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem()];
    app = await makeApp({ KANSHAN_MODE: 'live', QUOTA_ZHIHU_DIRECT_PER_DEVICE: '0' }, { zhihu, model: new FakeModel() });
    const s = await newSession(app);
    const { taskId } = (await ask(s, '走降级路径的问题', null)).json().data;
    const snap = await waitForTask(app, s, taskId, finished);
    expect(snap.answerProvider).toBe('general-model');
    const all = JSON.stringify(snap) + JSON.stringify(app.tasks.eventsAfter(taskId, 0));
    expect(all).not.toContain(GENERAL_MODEL_SYSTEM_PROMPT.slice(0, 20));
    expect(all).not.toContain('reasoning');
  });
});
