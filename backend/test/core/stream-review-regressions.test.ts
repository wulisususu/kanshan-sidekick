/**
 * 独立复核发现的三个边界问题的回归测试（fetch 替身，不访问网络）：
 * 1. 收到 finish_reason=stop 后上游不关连接 → 不应等到超时（DeepSeek、知乎直答）；
 * 2. 知乎直答同一帧带正文 + finish_reason=length → 正文保留，回答标记为未完成；
 * 3. 降级回答的依据必须是生成来源卡的那一条结果：同 URL 的重复条目不能混进来；没有摘录的卡不能让编号错位。
 * 每条用例在修复前的代码上都会失败。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Secret } from '../../src/core/config.js';
import { UpstreamError } from '../../src/core/errors.js';
import { DeepSeekModel } from '../../src/core/model/deepseek.js';
import { HttpZhihuAdapter } from '../../src/core/zhihu/http.js';
import type { ZhihuChatChunk } from '../../src/core/zhihu/port.js';
import { FakeZhihu, fakeFetch, hangingSse, searchItem, sse } from '../fakes.js';
import { FakeClock, makeApp, newSession, waitForTask, type TestSession } from '../helpers.js';

const frame = (content: string, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: finish }] })}\n\n`;
const TIMEOUT_MS = 300;

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

function deepseek(handler: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(handler);
  return { model: new DeepSeekModel({ baseUrl: 'https://api.deepseek.com', apiKey: new Secret('sk-test-placeholder-value'), model: 'deepseek-flash', fetch: f.fn, timeoutMs: TIMEOUT_MS }), requests: f.requests };
}

function zhihuHttp(handler: Parameters<typeof fakeFetch>[0]) {
  const f = fakeFetch(handler);
  return new HttpZhihuAdapter({ baseUrl: 'https://developer.zhihu.com', accessSecret: new Secret('test-secret-placeholder'), fetch: f.fn, chatTimeoutMs: TIMEOUT_MS });
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const finished = (s: Record<string, any>) => s.status === 'succeeded' || s.status === 'failed';

async function ask(s: TestSession, question: string) {
  const r = await app!.inject({ method: 'POST', url: '/api/v1/ask', headers: s.auth, payload: { question, conversationId: null } });
  expect(r.statusCode, r.body).toBe(202);
  return r.json().data as { taskId: string; conversationId: string };
}

const turns = (conversationId: string) => app!.db.prepare('SELECT COUNT(*) AS n FROM conversation_turns WHERE conversation_id = ?').get(conversationId);

describe('复核 1：收到 stop 后立即结束，不等上游关连接', () => {
  it('DeepSeek：stop 帧之后连接悬挂 → 正常返回全文，不报超时', async () => {
    const { model } = deepseek((_u, init) => hangingSse([frame('［测试替身］完整'), frame('回答', 'stop')], init.signal));
    const started = Date.now();
    expect(await collect(model.streamText({ messages: [{ role: 'user', content: 'q' }] }))).toEqual(['［测试替身］完整', '回答']);
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS);
  });

  it('知乎直答：stop 帧之后连接悬挂 → 产出正文和 done，不报超时', async () => {
    const a = zhihuHttp((_u, init) => hangingSse([frame('［测试替身］直答'), frame('', 'stop')], init.signal));
    const started = Date.now();
    expect(await collect(a.directChat({ model: 'zhida-fast-1p5', messages: [] }))).toEqual([{ type: 'answer', text: '［测试替身］直答' }, { type: 'done' }]);
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS);
  });

  it('没有 stop 也没有 [DONE] 的悬挂连接仍按超时处理（不会被误当成完成）', async () => {
    const a = zhihuHttp((_u, init) => hangingSse([frame('写到一半')], init.signal));
    await expect(collect(a.directChat({ model: 'zhida-fast-1p5', messages: [] }))).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('端到端：DeepSeek 降级回答 stop 后连接悬挂 → 任务 completed 并写入追问上下文', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem({ title: '来源 - 知乎', url: 'https://www.zhihu.com/question/1/answer/2', contentText: '［测试替身］来源正文' })];
    const { model } = deepseek((_u, init) => hangingSse([frame('［测试替身］降级回答。'), frame('', 'stop')], init.signal));
    app = await makeApp({ KANSHAN_MODE: 'live', QUOTA_ZHIHU_DIRECT_PER_DEVICE: '0' }, { zhihu, model, clock: new FakeClock() });
    const s = await newSession(app);
    const { taskId, conversationId } = await ask(s, '上游收尾很慢的问题');
    expect(await waitForTask(app, s, taskId, finished)).toMatchObject({ answerProvider: 'general-model', answerStatus: 'completed', answer: '［测试替身］降级回答。' });
    expect(turns(conversationId)).toEqual({ n: 1 });
  });
});

describe('复核 2：知乎直答同一帧带正文和 finish_reason=length', () => {
  it('适配器：先产出这一帧的正文，再报 invalid_response', async () => {
    const a = zhihuHttp(() => sse([frame('前半段，'), frame('最后一段', 'length'), 'data: [DONE]\n\n']));
    const got: ZhihuChatChunk[] = [];
    const err = await (async () => {
      try {
        for await (const c of a.directChat({ model: 'zhida-fast-1p5', messages: [] })) got.push(c);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(UpstreamError);
    expect(err).toMatchObject({ kind: 'invalid_response' });
    expect(got).toEqual([{ type: 'answer', text: '前半段，' }, { type: 'answer', text: '最后一段' }]);
  });

  it('端到端：快照保留全部已收到文字，answerStatus=failed，不写入追问上下文，也不换模型重答', async () => {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = [searchItem({ title: '来源 - 知乎', url: 'https://www.zhihu.com/question/1/answer/2', contentText: '［测试替身］来源正文' })];
    const http = zhihuHttp(() => sse([frame('［测试替身］唯一一帧就被截断的回答')].map((f) => f.replace('"finish_reason":null', '"finish_reason":"length"'))));
    zhihu.directChat = http.directChat.bind(http);
    const { model, requests } = deepseek(() => sse([frame('不应调用', 'stop')]));
    app = await makeApp({ KANSHAN_MODE: 'live' }, { zhihu, model, clock: new FakeClock() });
    const s = await newSession(app);
    const { taskId, conversationId } = await ask(s, '会被截断的问题');
    const snap = await waitForTask(app, s, taskId, finished);
    expect(snap).toMatchObject({ status: 'succeeded', answerProvider: 'zhihu-direct', answerStatus: 'failed', answer: '［测试替身］唯一一帧就被截断的回答' });
    expect(turns(conversationId)).toEqual({ n: 0 });
    expect(requests).toHaveLength(0);
  });
});

describe('复核 3：降级回答的依据与展示的来源卡一一对应', () => {
  async function fallbackPrompt(items: ReturnType<typeof searchItem>[]) {
    const zhihu = new FakeZhihu();
    zhihu.searchResult = items;
    const { model, requests } = deepseek(() => sse([frame('［测试替身］回答'), frame('', 'stop')]));
    app = await makeApp({ KANSHAN_MODE: 'live', QUOTA_ZHIHU_DIRECT_PER_DEVICE: '0' }, { zhihu, model, clock: new FakeClock() });
    const s = await newSession(app);
    const snap = await waitForTask(app, s, (await ask(s, '降级回答的依据是什么？')).taskId, finished);
    const prompt = requests.length ? (JSON.parse(String(requests[0]!.init.body)).messages.at(-1).content as string) : null;
    return { snap, prompt };
  }

  it('同 URL 的第一条被来源卡过滤掉（标题为空）时，模型只看到生成卡片的那一条', async () => {
    const url = 'https://www.zhihu.com/question/7/answer/70';
    const { snap, prompt } = await fallbackPrompt([
      searchItem({ title: '  ', url: `${url}?utm_source=a`, contentText: '［测试替身］被过滤条目的内容' }),
      searchItem({ title: '展示的标题 - 知乎', url, contentText: '［测试替身］展示条目的内容' }),
    ]);
    expect(snap.sources.map((c: { title: string }) => c.title)).toEqual(['展示的标题']);
    expect(prompt).toContain('[来源1] 标题：展示的标题\n摘录：［测试替身］展示条目的内容');
    expect(prompt).not.toContain('被过滤条目');
  });

  it('没有摘录的卡保留编号：[来源N] 始终是第 N 张卡', async () => {
    const { snap, prompt } = await fallbackPrompt([
      searchItem({ title: '第一张 - 知乎', url: 'https://www.zhihu.com/question/1/answer/10', contentText: null }),
      searchItem({ title: '第二张 - 知乎', url: 'https://www.zhihu.com/question/2/answer/20', contentText: '［测试替身］第二张的正文' }),
      searchItem({ title: '第三张 - 知乎', url: 'https://www.zhihu.com/question/3/answer/30', contentText: '［测试替身］第三张的正文' }),
    ]);
    expect(snap.sources.map((c: { title: string }) => c.title)).toEqual(['第一张', '第二张', '第三张']);
    expect(prompt).toContain('[来源1] 标题：第一张\n摘录：（这条来源没有可用摘录');
    expect(prompt).toContain('[来源2] 标题：第二张\n摘录：［测试替身］第二张的正文');
    expect(prompt).toContain('[来源3] 标题：第三张\n摘录：［测试替身］第三张的正文');
  });

  it('所有来源卡都没有正文时不降级（只有标题不足以作答），回答 failed、来源照常展示', async () => {
    const { snap, prompt } = await fallbackPrompt([searchItem({ title: '只有标题 - 知乎', url: 'https://www.zhihu.com/question/1/answer/10', contentText: null })]);
    expect(prompt).toBeNull();
    expect(snap).toMatchObject({ status: 'succeeded', sourceStatus: 'available', answerStatus: 'failed' });
  });
});
