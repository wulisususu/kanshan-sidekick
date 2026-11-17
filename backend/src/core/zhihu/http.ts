/**
 * 知乎开放平台 HTTP 适配器（队长维护，接口见 port.ts）。依据 zhihu/references/http-api.md 与 M0 实测：
 * - 鉴权：Authorization: Bearer <Access Secret> + X-Request-Timestamp（秒）；密钥只在发请求时取出，不进日志、异常消息；
 * - 外层 { Code, Message, Data }：Code≠0 → UpstreamError（10001 参数 / 20001 鉴权 / 30001 频率或额度 / 90001 内部）；
 * - 只做“解析”，不做“加工”：空字符串 → null、秒级时间戳 → ISO 8601、缺失数值 → null；
 *   标题后缀、URL 清洗、ContentID 不当 answerId 等业务规则由各模块 mapper 处理（不在这里补造任何字段）；
 * - 不缓存、不扣额度：调用方先 QuotaManager.consume()，再经 TtlCache 调用；
 * - 直答 POST 不自动重试（V1.2 §5.4），中途错误帧（finish_reason=error）翻译成 UpstreamError。
 */
import type { Secret } from '../config.js';
import { UpstreamError, zhihuErrorKind } from '../errors.js';
import { assertUpstreamBase, httpStatusKind, SSE_DONE, sseData, upstreamFetch, type FetchLike } from '../upstream.js';
import type {
  ZhihuChatChunk,
  ZhihuChatMessage,
  ZhihuCommentInfo,
  ZhihuDirectModel,
  ZhihuHotListItem,
  ZhihuPort,
  ZhihuQuestionAnswer,
  ZhihuQuotaInfo,
  ZhihuSearchItem,
} from './port.js';

export interface HttpZhihuOptions {
  baseUrl: string;
  accessSecret: Secret;
  fetch?: FetchLike;
  /** 普通 JSON 接口超时（默认 10 秒；热榜实测约 0.65 秒）。 */
  timeoutMs?: number;
  /** 直答整段流的超时（默认 60 秒；快速档实测约 6 秒完成）。 */
  chatTimeoutMs?: number;
  now?: () => number;
}

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 非空字符串，否则 null（上游用 "" 表示缺失，不能当成真实值）。 */
export function optStr(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t : null;
}

/** 非负整数，否则 null（缺失不能写成 0）。 */
export function optCount(v: unknown): number | null {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return v;
  if (typeof v === 'string' && /^\d{1,12}$/.test(v)) return Number(v);
  return null;
}

/** 秒级（或毫秒级）Unix 时间戳 → ISO 8601；0、负数、非数字 → null。 */
export function optTime(v: unknown): string | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{9,13}$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n < 1e12 ? n * 1000 : n;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseHotItem(raw: unknown): ZhihuHotListItem | null {
  if (!isObj(raw)) return null;
  const title = optStr(raw.Title);
  const url = optStr(raw.Url);
  if (!title || !url) return null;
  return { title, url, thumbnailUrl: optStr(raw.ThumbnailUrl), summary: optStr(raw.Summary) };
}

function parseComments(raw: unknown): ZhihuCommentInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: ZhihuCommentInfo[] = [];
  for (const c of raw) {
    if (!isObj(c)) continue;
    const content = optStr(c.Content);
    if (!content) continue;
    out.push({ authorName: optStr(c.AuthorName), content, likeCount: optCount(c.LikeCount) });
  }
  return out;
}

export function parseSearchItem(raw: unknown): ZhihuSearchItem | null {
  if (!isObj(raw)) return null;
  const title = optStr(raw.Title);
  const url = optStr(raw.Url);
  if (!title || !url) return null;
  return {
    title,
    contentType: optStr(raw.ContentType),
    contentText: optStr(raw.ContentText),
    url,
    contentId: optStr(raw.ContentID),
    voteUpCount: optCount(raw.VoteUpCount),
    commentCount: optCount(raw.CommentCount),
    // M0 实测：匿名作者整批返回空字符串（文档写“知乎用户”），统一保持 null。
    authorName: optStr(raw.AuthorName),
    // 实测返回、文档未列：Headline（作者一句话介绍）、CreateTime。
    authorHeadline: optStr(raw.Headline),
    authorBadgeText: optStr(raw.AuthorBadgeText),
    authorityLevel: optStr(raw.AuthorityLevel),
    commentInfoList: parseComments(raw.CommentInfoList),
    createTime: optTime(raw.CreateTime),
    editTime: optTime(raw.EditTime),
  };
}

export function parseQuestionAnswer(raw: unknown): ZhihuQuestionAnswer | null {
  if (!isObj(raw)) return null;
  const url = optStr(raw.Url);
  if (!url) return null;
  return { contentType: optStr(raw.ContentType), contentToken: optStr(raw.ContentToken), url, summary: optStr(raw.Summary) };
}

/** 直答流的一条 data 负载 → 片段。只取 content；reasoning_content 只告诉调用方“正在思考”，不带原文。 */
/**
 * 解析直答 SSE 的一帧。chunks 只含正文 / 推理标记；finish 表示这一帧是否带结束原因：
 * stop = 正常结束；incomplete = length（被截断）、content_filter 等非正常结束；null = 没有结束原因。
 * 同一帧可能同时带正文和结束原因，调用方必须先产出 chunks 再处理 finish（否则会丢掉最后一段正文）。
 */
export function parseChatFrame(payload: string): { chunks: ZhihuChatChunk[]; finish: 'stop' | 'incomplete' | null } {
  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    throw new UpstreamError('zhihu', 'invalid_response', null, '直答流数据无法解析');
  }
  if (!isObj(json)) return { chunks: [], finish: null };
  const choice = Array.isArray(json.choices) ? json.choices[0] : undefined;
  if (isObj(json.error) || (isObj(choice) && choice.finish_reason === 'error')) {
    throw new UpstreamError('zhihu', 'unavailable', null, '直答流中途出错');
  }
  if (!isObj(choice)) return { chunks: [], finish: null };
  const chunks: ZhihuChatChunk[] = [];
  const delta = isObj(choice.delta) ? choice.delta : {};
  if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) chunks.push({ type: 'reasoning' });
  if (typeof delta.content === 'string' && delta.content) chunks.push({ type: 'answer', text: delta.content });
  const reason = choice.finish_reason;
  const finish = typeof reason === 'string' && reason ? (reason === 'stop' ? 'stop' : 'incomplete') : null;
  return { chunks, finish };
}

export class HttpZhihuAdapter implements ZhihuPort {
  private readonly base: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly chatTimeoutMs: number;
  private readonly now: () => number;

  constructor(private readonly opts: HttpZhihuOptions) {
    this.base = assertUpstreamBase(opts.baseUrl, 'ZHIHU_API_BASE');
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.chatTimeoutMs = opts.chatTimeoutMs ?? 60_000;
    this.now = opts.now ?? Date.now;
  }

  private headers(json: boolean): Record<string, string> {
    const h: Record<string, string> = {
      Authorization: `Bearer ${this.opts.accessSecret.reveal()}`,
      'X-Request-Timestamp': String(Math.floor(this.now() / 1000)),
      Accept: json ? 'application/json' : 'text/event-stream',
    };
    h['Content-Type'] = 'application/json';
    return h;
  }

  /** GET JSON 接口：返回外层 Data。 */
  private async getData(path: string, query: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
    const url = `${this.base}${path}?${new URLSearchParams(query).toString()}`;
    const { res, done, timedOut } = await upstreamFetch('zhihu', this.fetchImpl, url, { method: 'GET', headers: this.headers(true) }, { signal, timeoutMs: this.timeoutMs });
    try {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        if (signal?.aborted) throw signal.reason;
        if (timedOut()) throw new UpstreamError('zhihu', 'timeout', null, '知乎请求超时');
        throw new UpstreamError('zhihu', res.ok ? 'invalid_response' : httpStatusKind(res.status), res.ok ? null : res.status, '知乎响应无法解析');
      }
      const code = isObj(body) ? body.Code : undefined;
      if (typeof code === 'number' && code !== 0) throw new UpstreamError('zhihu', zhihuErrorKind(code), code, `知乎接口返回错误码 ${code}`);
      if (!res.ok) throw new UpstreamError('zhihu', httpStatusKind(res.status), res.status, `知乎接口 HTTP ${res.status}`);
      if (!isObj(body) || code !== 0) throw new UpstreamError('zhihu', 'invalid_response', null, '知乎响应缺少 Code');
      return body.Data;
    } finally {
      done();
    }
  }

  async hotList(opts: { limit: number }, signal?: AbortSignal): Promise<ZhihuHotListItem[]> {
    const limit = Math.min(30, Math.max(1, Math.floor(opts.limit)));
    const data = await this.getData('/api/v1/content/hot_list', { Limit: String(limit) }, signal);
    if (!isObj(data) || !Array.isArray(data.Items)) throw new UpstreamError('zhihu', 'invalid_response', null, '热榜响应缺少 Items');
    return data.Items.map(parseHotItem).filter((x): x is ZhihuHotListItem => x !== null);
  }

  async search(opts: { query: string; count: number }, signal?: AbortSignal): Promise<ZhihuSearchItem[]> {
    const query = opts.query.trim();
    if (!query) throw new UpstreamError('zhihu', 'bad_request', null, '搜索词不能为空');
    const count = Math.min(10, Math.max(1, Math.floor(opts.count)));
    const data = await this.getData('/api/v1/content/zhihu_search', { Query: query, Count: String(count) }, signal);
    if (!isObj(data)) throw new UpstreamError('zhihu', 'invalid_response', null, '搜索响应缺少 Data');
    // 无结果时 Items 可能缺失或为 null（带 EmptyReason），按空列表处理，不是错误。
    if (data.Items == null) return [];
    if (!Array.isArray(data.Items)) throw new UpstreamError('zhihu', 'invalid_response', null, '搜索响应 Items 不是数组');
    return data.Items.map(parseSearchItem).filter((x): x is ZhihuSearchItem => x !== null);
  }

  async questionAnswers(opts: { questionUrl: string; limit: number }, signal?: AbortSignal): Promise<ZhihuQuestionAnswer[]> {
    const limit = Math.min(50, Math.max(1, Math.floor(opts.limit)));
    const data = await this.getData('/api/v1/content/question_answers', { QuestionUrl: opts.questionUrl, Offset: '0', Limit: String(limit) }, signal);
    if (!isObj(data)) throw new UpstreamError('zhihu', 'invalid_response', null, '回答摘要响应缺少 Data');
    if (data.Items == null) return [];
    if (!Array.isArray(data.Items)) throw new UpstreamError('zhihu', 'invalid_response', null, '回答摘要 Items 不是数组');
    return data.Items.map(parseQuestionAnswer).filter((x): x is ZhihuQuestionAnswer => x !== null);
  }

  async *directChat(opts: { model: ZhihuDirectModel; messages: ZhihuChatMessage[] }, signal?: AbortSignal): AsyncIterable<ZhihuChatChunk> {
    const { res, done, timedOut, signal: merged } = await upstreamFetch(
      'zhihu',
      this.fetchImpl,
      `${this.base}/v1/chat/completions`,
      { method: 'POST', headers: this.headers(false), body: JSON.stringify({ model: opts.model, messages: opts.messages, stream: true }) },
      { signal, timeoutMs: this.chatTimeoutMs },
    );
    try {
      if (!res.ok || !res.body) {
        await res.body?.cancel().catch(() => undefined);
        throw new UpstreamError('zhihu', httpStatusKind(res.status), res.status, `直答 HTTP ${res.status}`);
      }
      // 正常结束 = 收到 finish_reason=stop 或 [DONE]，收到后立即停止读取（上游可能不马上关连接，
      // 继续等会被误判为超时）。连接直接断开时不能补一个“完成”（会把半句话当成完整回答）。
      let finished = false;
      try {
        for await (const payload of sseData(res.body)) {
          if (payload === SSE_DONE) {
            finished = true;
            break;
          }
          const frame = parseChatFrame(payload);
          // 先产出本帧正文，再处理结束原因：length 帧里的最后一段文字也要保留给用户。
          for (const chunk of frame.chunks) yield chunk;
          if (frame.finish === 'incomplete') throw new UpstreamError('zhihu', 'invalid_response', null, '直答没有正常结束');
          if (frame.finish === 'stop') {
            finished = true;
            break;
          }
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err instanceof UpstreamError) throw err;
        if (timedOut() || merged.aborted) throw new UpstreamError('zhihu', 'timeout', null, '直答超时');
        throw new UpstreamError('zhihu', 'unavailable', null, '直答流中断');
      }
      if (signal?.aborted) return;
      if (!finished) throw new UpstreamError('zhihu', 'unavailable', null, '直答流提前结束');
      yield { type: 'done' };
    } finally {
      done();
    }
  }

  async quota(apiId: string, signal?: AbortSignal): Promise<ZhihuQuotaInfo> {
    const data = await this.getData('/api/v1/quota', { APIIDs: apiId }, signal);
    const items = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.Items) ? data.Items : [];
    const row = items.find((x): x is Json => isObj(x) && x.APIID === apiId);
    if (!row) throw new UpstreamError('zhihu', 'invalid_response', null, '额度响应缺少对应 APIID');
    return { apiId, totalQuota: optCount(row.TotalQuota), totalUsed: optCount(row.TotalUsed), remainingQuota: optCount(row.RemainingQuota) };
  }
}
