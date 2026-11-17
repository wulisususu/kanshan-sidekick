/**
 * 可控测试替身：假的知乎适配器与通用模型。数据全部是测试编造的“［测试替身］”内容，
 * 只在测试中注入，绝不出现在 live 服务里，也不代表真实知乎返回。
 */
import { UpstreamError } from '../src/core/errors.js';
import type { ModelMessage, ModelPort } from '../src/core/model/port.js';
import type { ZhihuChatChunk, ZhihuChatMessage, ZhihuDirectModel, ZhihuHotListItem, ZhihuPort, ZhihuQuestionAnswer, ZhihuQuotaInfo, ZhihuSearchItem } from '../src/core/zhihu/port.js';

export function searchItem(over: Partial<ZhihuSearchItem> = {}): ZhihuSearchItem {
  return {
    title: '［测试替身］示例问题？ - 知乎',
    contentType: 'Answer',
    contentText: '［测试替身］这是一段足够长的回答摘录，用来覆盖摘录长度的校验规则，包含<em>高亮</em>标签和若干说明文字。',
    url: 'https://www.zhihu.com/question/100/answer/1001?utm_medium=openapi_platform&utm_source=test',
    contentId: '-8555710273153623940',
    voteUpCount: 10,
    commentCount: 2,
    authorName: '测试答主',
    authorHeadline: null,
    authorBadgeText: null,
    authorityLevel: '2',
    commentInfoList: [],
    createTime: '2026-11-01T00:00:00Z',
    editTime: '2026-11-02T00:00:00Z',
    ...over,
  };
}

export function hotItem(i: number, over: Partial<ZhihuHotListItem> = {}): ZhihuHotListItem {
  return {
    title: `［测试替身］热榜问题 ${i}`,
    url: `https://www.zhihu.com/question/${9000 + i}?utm_medium=openapi_platform&utm_source=test`,
    thumbnailUrl: `https://pic1.zhimg.com/v2-test-${i}.jpg`,
    summary: `［测试替身］摘要 ${i}`,
    ...over,
  };
}

type Maybe<T> = T | Error | (() => T | Promise<T>);

async function resolve<T>(v: Maybe<T>): Promise<T> {
  if (v instanceof Error) throw v;
  if (typeof v === 'function') return (v as () => T | Promise<T>)();
  return v;
}

export class FakeZhihu implements ZhihuPort {
  calls = { hotList: 0, search: 0, questionAnswers: 0, directChat: 0, quota: 0 };
  searchQueries: string[] = [];
  directMessages: ZhihuChatMessage[][] = [];
  hot: Maybe<ZhihuHotListItem[]> = [];
  searchResult: Maybe<ZhihuSearchItem[]> | ((query: string, signal?: AbortSignal) => ZhihuSearchItem[] | Promise<ZhihuSearchItem[]>) = [];
  /** 每次 search 收到的 signal（验证取消是否传到底层请求）。 */
  searchSignals: (AbortSignal | undefined)[] = [];
  /** 直答片段；Error 元素表示在该位置抛错。 */
  chat: (ZhihuChatChunk | Error)[] = [{ type: 'answer', text: '［测试替身］直答回答。' }, { type: 'done' }];
  chatDelayMs = 0;
  quotaInfo: Record<string, ZhihuQuotaInfo | Error> = {};

  async hotList(): Promise<ZhihuHotListItem[]> {
    this.calls.hotList++;
    return resolve(this.hot);
  }

  async search(opts: { query: string; count: number }, signal?: AbortSignal): Promise<ZhihuSearchItem[]> {
    this.calls.search++;
    this.searchQueries.push(opts.query);
    this.searchSignals.push(signal);
    const r = this.searchResult;
    if (typeof r === 'function') return (r as (q: string, s?: AbortSignal) => ZhihuSearchItem[] | Promise<ZhihuSearchItem[]>)(opts.query, signal);
    return resolve(r);
  }

  async questionAnswers(): Promise<ZhihuQuestionAnswer[]> {
    this.calls.questionAnswers++;
    return [];
  }

  async *directChat(opts: { model: ZhihuDirectModel; messages: ZhihuChatMessage[] }, signal?: AbortSignal): AsyncIterable<ZhihuChatChunk> {
    this.calls.directChat++;
    this.directMessages.push(opts.messages);
    for (const c of this.chat) {
      if (this.chatDelayMs) await new Promise((r) => setTimeout(r, this.chatDelayMs));
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      if (c instanceof Error) throw c;
      yield c;
    }
  }

  async quota(apiId: string): Promise<ZhihuQuotaInfo> {
    this.calls.quota++;
    const r = this.quotaInfo[apiId];
    if (!r) throw new UpstreamError('zhihu', 'bad_request', 10001, 'unknown api');
    if (r instanceof Error) throw r;
    return r;
  }
}

export class FakeModel implements ModelPort {
  calls = 0;
  lastMessages: ModelMessage[] = [];
  pieces: (string | Error)[] = ['［测试替身］', '通用模型', '基于来源的回答。'];
  json = '{}';

  async chatJson(opts: { messages: ModelMessage[] }): Promise<string> {
    this.calls++;
    this.lastMessages = opts.messages;
    return this.json;
  }

  async *streamText(opts: { messages: ModelMessage[] }): AsyncIterable<string> {
    this.calls++;
    this.lastMessages = opts.messages;
    for (const p of this.pieces) {
      if (p instanceof Error) throw p;
      yield p;
    }
  }
}

export const zhihuError = (kind: ConstructorParameters<typeof UpstreamError>[1], code: number | null = null) => new UpstreamError('zhihu', kind, code, `zhihu ${kind}`);

/** 构造一个 fetch 替身：按 URL 路径返回响应，并记录请求。 */
export function fakeFetch(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const requests: { url: URL; init: RequestInit }[] = [];
  const fn = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    requests.push({ url, init });
    return handler(url, init);
  };
  return { fn, requests };
}

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function sse(lines: string[], status = 200): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const l of lines) controller.enqueue(enc.encode(l));
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } });
}

/**
 * 发完 lines 后连接不关闭（模拟上游收尾慢或连接悬挂）。与真实 fetch 一样，请求 signal 中止时流以 AbortError 结束。
 */
export function hangingSse(lines: string[], signal: AbortSignal | null | undefined): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const l of lines) controller.enqueue(enc.encode(l));
      signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')), { once: true });
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
