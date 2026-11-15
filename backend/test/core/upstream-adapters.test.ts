/**
 * 公共能力：知乎 HTTP 适配器与 DeepSeek 适配器（fetch 替身，不访问网络）。
 * 覆盖：鉴权头、字段解析（空字符串 → null、秒级时间戳 → ISO、ContentID 不当 answerId）、
 * 错误码映射、超时、直答 SSE（keep-alive、reasoning 不带原文、中途错误帧）、quota、密钥不进异常消息。
 */
import { describe, expect, it } from 'vitest';
import { Secret } from '../../src/core/config.js';
import { UpstreamError } from '../../src/core/errors.js';
import { DeepSeekModel } from '../../src/core/model/deepseek.js';
import { sseData } from '../../src/core/upstream.js';
import { HttpZhihuAdapter, optTime, parseChatFrame } from '../../src/core/zhihu/http.js';
import { fakeFetch, json, sse } from '../fakes.js';

const SECRET = 'zhihu-test-secret-should-never-leak-0001';
const NOW = Date.parse('2026-11-14T06:00:00Z');

function adapter(handler: Parameters<typeof fakeFetch>[0], extra: Partial<ConstructorParameters<typeof HttpZhihuAdapter>[0]> = {}) {
  const f = fakeFetch(handler);
  const a = new HttpZhihuAdapter({ baseUrl: 'https://developer.zhihu.com', accessSecret: new Secret(SECRET), fetch: f.fn, now: () => NOW, ...extra });
  return { a, requests: f.requests };
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

async function rejection(p: Promise<unknown>): Promise<UpstreamError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(UpstreamError);
    expect(String((err as Error).message)).not.toContain(SECRET);
    return err as UpstreamError;
  }
  throw new Error('expected rejection');
}

describe('HttpZhihuAdapter', () => {
  it('热榜：Bearer + 秒级时间戳；Limit 截到 30；空字符串的摘要/缩略图 → null', async () => {
    const { a, requests } = adapter(() =>
      json({
        Code: 0,
        Message: 'success',
        Data: {
          Total: 3,
          Items: [
            { Title: '问题一', Url: 'https://www.zhihu.com/question/1?utm_source=x', ThumbnailUrl: '', Summary: '' },
            { Title: '问题二', Url: 'https://www.zhihu.com/question/2', ThumbnailUrl: 'https://pic1.zhimg.com/a.jpg', Summary: '摘要' },
            { Title: '', Url: 'https://www.zhihu.com/question/3' },
          ],
        },
      }),
    );
    const items = await a.hotList({ limit: 99 });
    expect(requests[0]!.url.pathname).toBe('/api/v1/content/hot_list');
    expect(requests[0]!.url.searchParams.get('Limit')).toBe('30');
    const h = requests[0]!.init.headers as Record<string, string>;
    expect(h.Authorization).toBe(`Bearer ${SECRET}`);
    expect(h['X-Request-Timestamp']).toBe(String(NOW / 1000));
    expect(items).toEqual([
      { title: '问题一', url: 'https://www.zhihu.com/question/1?utm_source=x', thumbnailUrl: null, summary: null },
      { title: '问题二', url: 'https://www.zhihu.com/question/2', thumbnailUrl: 'https://pic1.zhimg.com/a.jpg', summary: '摘要' },
    ]);
  });

  it('搜索：实测字段 Headline / CreateTime；匿名作者空串 → null；ContentID 原样保留但与 URL 无关；缺失计数 → null', async () => {
    const { a, requests } = adapter(() =>
      json({
        Code: 0,
        Data: {
          HasMore: false,
          Items: [
            {
              Title: '为什么？ - 知乎',
              Headline: '医学博士',
              ContentType: 'Answer',
              ContentID: '-227129940838385418',
              ContentText: '摘录<em>高亮</em>',
              Url: 'https://www.zhihu.com/question/316552162/answer/2100000000000000001?utm_medium=openapi_platform',
              CommentCount: 2,
              VoteUpCount: 34,
              AuthorName: '',
              AuthorBadgeText: '',
              EditTime: 1794228932,
              CreateTime: 1794228932,
              CommentInfoList: [{ Content: '评论一' }, { Content: '' }],
              AuthorityLevel: '4',
            },
            { Title: '没有计数', Url: 'https://zhuanlan.zhihu.com/p/1', ContentType: 'Article' },
          ],
        },
      }),
    );
    const items = await a.search({ query: '  布洛芬  ', count: 50 });
    expect(requests[0]!.url.searchParams.get('Query')).toBe('布洛芬');
    expect(requests[0]!.url.searchParams.get('Count')).toBe('10');
    expect(items[0]).toMatchObject({
      title: '为什么？ - 知乎',
      authorName: null,
      authorHeadline: '医学博士',
      authorBadgeText: null,
      contentId: '-227129940838385418',
      voteUpCount: 34,
      commentCount: 2,
      createTime: '2026-11-09T12:55:32Z',
      commentInfoList: [{ authorName: null, content: '评论一', likeCount: null }],
    });
    expect(items[1]).toMatchObject({ voteUpCount: null, commentCount: null, createTime: null, contentText: null });
  });

  it('搜索无结果：Items 缺失 / null → 空数组（不是错误）', async () => {
    const { a } = adapter(() => json({ Code: 0, Data: { HasMore: false, Items: null, EmptyReason: 'no result' } }));
    expect(await a.search({ query: '无结果', count: 10 })).toEqual([]);
  });

  it('错误码：30001 → rate_limit、20001 → auth、10001 → bad_request、HTTP 500 → unavailable、非 JSON → invalid_response', async () => {
    const cases: [Response, string, unknown][] = [
      [json({ Code: 30001, Message: 'rate limit exceeded' }, 200), 'rate_limit', 30001],
      [json({ Code: 20001, Message: 'auth failed' }, 401), 'auth', 20001],
      [json({ Code: 10001, Message: 'bad' }), 'bad_request', 10001],
      [new Response('oops', { status: 500 }), 'unavailable', 500],
      [new Response('<html>', { status: 200 }), 'invalid_response', null],
    ];
    for (const [res, kind, code] of cases) {
      const { a } = adapter(() => res);
      const e = await rejection(a.hotList({ limit: 30 }));
      expect(e.kind).toBe(kind);
      expect(e.upstreamCode).toBe(code);
    }
  });

  it('超时 → timeout；网络错误 → unavailable；调用方取消原样抛出', async () => {
    const hang = adapter((_u, init) => new Promise<Response>((_r, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))), { timeoutMs: 20 });
    expect((await rejection(hang.a.search({ query: 'x', count: 1 }))).kind).toBe('timeout');
    const down = adapter(() => Promise.reject(new TypeError('fetch failed')));
    expect((await rejection(down.a.search({ query: 'x', count: 1 }))).kind).toBe('unavailable');
    const ac = new AbortController();
    const p = hang.a.search({ query: 'x', count: 1 }, ac.signal);
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('直答：跳过 keep-alive；reasoning 只产出标记、不带原文；[DONE] 结束；请求体只有 model/messages/stream', async () => {
    const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    const { a, requests } = adapter(() =>
      sse([': keep-alive\n\n', chunk({ role: 'assistant', reasoning_content: '思考原文绝不外传' }), chunk({ content: '第一块' }), ': keep-alive\n\n', chunk({ content: '第二块' }), chunk({}, 'stop'), 'data: [DONE]\n\n']),
    );
    const out = await collect(a.directChat({ model: 'zhida-fast-1p5', messages: [{ role: 'user', content: '问题' }] }));
    expect(out).toEqual([{ type: 'reasoning' }, { type: 'answer', text: '第一块' }, { type: 'answer', text: '第二块' }, { type: 'done' }]);
    expect(JSON.stringify(out)).not.toContain('思考原文');
    expect(requests[0]!.url.pathname).toBe('/v1/chat/completions');
    expect(JSON.parse(String(requests[0]!.init.body))).toEqual({ model: 'zhida-fast-1p5', messages: [{ role: 'user', content: '问题' }], stream: true });
  });

  it('直答：中途错误帧 → UpstreamError；HTTP 429 → rate_limit；分包到达的行也能正确拼接', async () => {
    const errFrame = `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'error' }], error: { message: 'Internal server error' } })}\n\n`;
    const broken = adapter(() => sse([`data: {"choices":[{"delta":{"content":"半句"}}]}\n\n`, errFrame, 'data: [DONE]\n\n']));
    const got: unknown[] = [];
    await expect(
      (async () => {
        for await (const c of broken.a.directChat({ model: 'zhida-fast-1p5', messages: [] })) got.push(c);
      })(),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    expect(got).toEqual([{ type: 'answer', text: '半句' }]);

    const limited = adapter(() => new Response('{}', { status: 429 }));
    await expect(collect(limited.a.directChat({ model: 'zhida-fast-1p5', messages: [] }))).rejects.toMatchObject({ kind: 'rate_limit' });

    const split = adapter(() => sse(['da', 'ta: {"choices":[{"delta":{"content":"拼"}}]}\r', '\n\r\n', 'data: [DONE]\n\n']));
    expect(await collect(split.a.directChat({ model: 'zhida-fast-1p5', messages: [] }))).toEqual([{ type: 'answer', text: '拼' }, { type: 'done' }]);
  });

  it('直答：只有收到 finish_reason=stop 或 [DONE] 才算完成；半句话后直接断开 → 报错（不补“完成”），length 截断 → 报错', async () => {
    const piece = (content: string, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: finish }] })}\n\n`;
    const cut = adapter(() => sse([piece('写到一半')]));
    const got: unknown[] = [];
    await expect(
      (async () => {
        for await (const c of cut.a.directChat({ model: 'zhida-fast-1p5', messages: [] })) got.push(c);
      })(),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    expect(got).toEqual([{ type: 'answer', text: '写到一半' }]);

    const truncated = adapter(() => sse([piece('被截断', 'length'), 'data: [DONE]\n\n']));
    await expect(collect(truncated.a.directChat({ model: 'zhida-fast-1p5', messages: [] }))).rejects.toMatchObject({ kind: 'invalid_response' });

    const doneOnly = adapter(() => sse([piece('完整'), 'data: [DONE]\n\n']));
    expect(await collect(doneOnly.a.directChat({ model: 'zhida-fast-1p5', messages: [] }))).toEqual([{ type: 'answer', text: '完整' }, { type: 'done' }]);
    const stopOnly = adapter(() => sse([piece('完整'), piece('', 'stop')]));
    expect(await collect(stopOnly.a.directChat({ model: 'zhida-fast-1p5', messages: [] }))).toEqual([{ type: 'answer', text: '完整' }, { type: 'done' }]);
  });

  it('quota：解析 TotalUsed；缺少对应 APIID → invalid_response', async () => {
    const { a, requests } = adapter(() => json({ Code: 0, Data: [{ APIID: 'hot_list', APIName: '热榜', TotalQuota: 100, TotalUsed: 3, RemainingQuota: 97 }] }));
    expect(await a.quota('hot_list')).toEqual({ apiId: 'hot_list', totalQuota: 100, totalUsed: 3, remainingQuota: 97 });
    expect(requests[0]!.url.searchParams.get('APIIDs')).toBe('hot_list');
    expect((await rejection(a.quota('zhida_openai'))).kind).toBe('invalid_response');
  });

  it('只允许 https（回环地址可用 http 便于测试替身）', () => {
    const mk = (baseUrl: string) => new HttpZhihuAdapter({ baseUrl, accessSecret: new Secret(SECRET) });
    expect(() => mk('http://developer.zhihu.com')).toThrow(/https/);
    expect(() => mk('https://user:pw@developer.zhihu.com')).toThrow();
    expect(() => mk('http://127.0.0.1:9999')).not.toThrow();
  });

  it('工具函数：optTime 兼容秒 / 毫秒，0 与非法值为 null；parseChatFrame 对坏 JSON 报 invalid_response', () => {
    expect(optTime(1794228932)).toBe('2026-11-09T12:55:32Z');
    expect(optTime(1794228932000)).toBe('2026-11-09T12:55:32Z');
    expect(optTime(0)).toBeNull();
    expect(optTime('abc')).toBeNull();
    expect(() => parseChatFrame('{oops')).toThrow(UpstreamError);
  });

  it('sseData：多行 data 拼接、注释和 event 行跳过', async () => {
    const res = sse(['event: x\nid: 1\ndata: a\ndata: b\n\n: ping\n\ndata: c\n\n']);
    expect(await collect(sseData(res.body!))).toEqual(['a\nb', 'c']);
  });
});

describe('DeepSeekModel', () => {
  const KEY = 'sk-deepseek-test-should-never-leak';
  const mk = (handler: Parameters<typeof fakeFetch>[0]) => {
    const f = fakeFetch(handler);
    return { m: new DeepSeekModel({ baseUrl: 'https://api.deepseek.com', apiKey: new Secret(KEY), model: 'deepseek-flash', fetch: f.fn }), requests: f.requests };
  };

  it('streamText 只产出正文，丢弃 reasoning_content；请求带 stream=true 与模型名', async () => {
    const { m, requests } = mk(() =>
      sse([
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '推理原文' } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: '答' } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: '案' } }] })}\n\n`,
        'data: [DONE]\n\n',
      ]),
    );
    expect(await collect(m.streamText({ messages: [{ role: 'user', content: 'q' }] }))).toEqual(['答', '案']);
    const body = JSON.parse(String(requests[0]!.init.body));
    expect(body).toMatchObject({ model: 'deepseek-flash', stream: true });
    expect((requests[0]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
  });

  it('streamText：半句话后连接直接断开 → 先产出已有正文再报 unavailable；只有 stop 或 [DONE] 才算正常结束；length 截断报错', async () => {
    const piece = (content: string, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }] })}\n\n`;
    const cut = mk(() => sse([piece('半句')]));
    const got: string[] = [];
    await expect(
      (async () => {
        for await (const p of cut.m.streamText({ messages: [] })) got.push(p);
      })(),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    expect(got).toEqual(['半句']);
    expect(await collect(mk(() => sse([piece('完整', 'stop')])).m.streamText({ messages: [] }))).toEqual(['完整']);
    expect(await collect(mk(() => sse([piece('完整'), 'data: [DONE]\n\n'])).m.streamText({ messages: [] }))).toEqual(['完整']);
    await expect(collect(mk(() => sse([piece('太长', 'length')])).m.streamText({ messages: [] }))).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('chatJson 使用 response_format=json_object；401 → auth、402 余额不足 → rate_limit、空内容 → invalid_response', async () => {
    const ok = mk(() => json({ choices: [{ message: { content: '{"summary":"x"}' } }] }));
    expect(await ok.m.chatJson({ messages: [] })).toBe('{"summary":"x"}');
    expect(JSON.parse(String(ok.requests[0]!.init.body)).response_format).toEqual({ type: 'json_object' });
    for (const [status, kind] of [
      [401, 'auth'],
      [402, 'rate_limit'],
      [503, 'unavailable'],
    ] as const) {
      const e = mk(() => new Response('{}', { status }));
      await expect(e.m.chatJson({ messages: [] })).rejects.toMatchObject({ kind });
    }
    const empty = mk(() => json({ choices: [{ message: { content: '' } }] }));
    await expect(empty.m.chatJson({ messages: [] })).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('chatJson：finish_reason=length / content_filter 的半截 JSON 报 invalid_response，stop 正常返回', async () => {
    const reply = (finish: string) => mk(() => json({ choices: [{ message: { content: '{"summary":"半截' }, finish_reason: finish }] }));
    await expect(reply('length').m.chatJson({ messages: [] })).rejects.toMatchObject({ kind: 'invalid_response' });
    await expect(reply('content_filter').m.chatJson({ messages: [] })).rejects.toMatchObject({ kind: 'invalid_response' });
    expect(await reply('stop').m.chatJson({ messages: [] })).toBe('{"summary":"半截');
  });
});
