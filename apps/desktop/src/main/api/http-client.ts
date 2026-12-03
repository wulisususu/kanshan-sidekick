/**
 * 真实后端客户端（接口规范 V1.0）。
 * 只连接配置的后端，不直连知乎或模型 API。
 */
import { randomUUID } from 'node:crypto';
import type {
  ApiErrorBody,
  ApiResult,
  ApiSuccess,
  AskRequest,
  BriefData,
  CancelResult,
  DecisionDepth,
  DecisionPlan,
  DecisionRequest,
  FavoritesDiscoverData,
  FavoritesDiscoverRequest,
  GamePack,
  PlanRequest,
  SessionData,
  SessionRequest,
  TaskCreated,
  TaskEventEnvelope,
  TaskSnapshot,
  UsageData,
  ZhihuAccountData,
  ZhihuBindStart,
  ZhihuFavItemsData,
  ZhihuFavlistsData,
} from '../../shared/api/types';
import { SseParser } from '../../shared/task/sse';
import { isLegacyAskAnswer } from '../../shared/text/legacy-ask-answer';
import type { ApiClient, EventStreamHandlers, StreamEnd } from './client';
import { networkError } from './client';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
const invalidDataMode: ApiErrorBody = { code: 'UPSTREAM_UNAVAILABLE', message: '当前服务无法提供实时或缓存数据', retryable: true };
const isLiveDataMode = (mode: unknown) => mode === 'live' || mode === 'cache';

export interface HttpClientOptions {
  baseUrl: string;
  fetch: FetchLike;
  sessionRequest: () => SessionRequest;
  /** 上次运行保存的会话 token（加密存储读出）：首次领取会话时用它续期，继承重启前任务的归属。 */
  initialToken?: string | null;
  /** 会话 token 变化时通知（领到新 token / 续期被拒后清空），由主进程加密保存；token 不经 IPC。 */
  onToken?: (token: string | null) => void;
}

export class HttpApiClient implements ApiClient {
  readonly mode = 'http' as const;
  private session: SessionData | null = null;
  /** 最近一次领到的会话 token：续期时交给服务端以继承任务归属（规范 API-01 V1.0.1）。 */
  private lastToken: string | null = null;
  private pendingSession: Promise<ApiResult<SessionData>> | null = null;

  constructor(private readonly opts: HttpClientOptions) {
    this.lastToken = opts.initialToken ?? null;
  }

  /** 体验码变化后调用：下次请求重新领取会话（带旧 token 续期，归属不变）。 */
  resetSession(): void {
    this.session = null;
  }

  private url(path: string): string {
    return `${this.opts.baseUrl.replace(/\/+$/, '')}/api/v1${path}`;
  }

  async ensureSession(): Promise<ApiResult<SessionData>> {
    if (this.session && Date.parse(this.session.expiresAt) - Date.now() > 60_000) {
      return { ok: true, data: this.session, meta: { requestId: 'cached', dataMode: 'live', servedAt: new Date().toISOString() } };
    }
    if (!this.pendingSession) {
      this.pendingSession = this.requestSession().finally(() => {
        this.pendingSession = null;
      });
    }
    const r = await this.pendingSession;
    if (r.ok) {
      this.session = r.data;
      if (this.lastToken !== r.data.sessionToken) {
        this.lastToken = r.data.sessionToken;
        this.opts.onToken?.(r.data.sessionToken);
      }
    }
    return r;
  }

  /**
   * 领取会话：有上一个 token 时先尝试续期（继承任务归属，响应丢失可安全重试）。
   * 服务端明确拒绝续期（401 renewal_rejected）时丢弃旧 token，不带 Authorization 重新领取；
   * 旧任务随后查询会得到 404，按“结果未知”处理。
   */
  private async requestSession(): Promise<ApiResult<SessionData>> {
    const previous = this.lastToken;
    const r = await this.raw<SessionData>('POST', '/sessions', this.opts.sessionRequest(), false, false, previous);
    if (!r.ok && previous && r.error.code === 'AUTH_REQUIRED') {
      this.lastToken = null;
      this.opts.onToken?.(null);
      return this.raw<SessionData>('POST', '/sessions', this.opts.sessionRequest(), false);
    }
    return r;
  }

  private async raw<T>(method: string, path: string, body: unknown, auth: boolean, idempotent = false, bearer: string | null = null, idempotencyKey?: string): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { Accept: 'application/json', 'X-Request-Id': randomUUID() };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    // 幂等键：默认每次随机；调用方可传“同一逻辑请求”的键（网络失败后重试复用，服务端去重）
    if (idempotent) headers['Idempotency-Key'] = idempotencyKey ?? randomUUID();
    if (auth && this.session) headers.Authorization = `Bearer ${this.session.sessionToken}`;
    else if (bearer) headers.Authorization = `Bearer ${bearer}`;
    let res: Response;
    try {
      res = await this.opts.fetch(this.url(path), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      return { ok: false, error: networkError(), status: null };
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (json && typeof json === 'object' && 'meta' in json && (json.meta as { dataMode?: unknown } | null)?.dataMode === 'mock') {
      return { ok: false, error: invalidDataMode, status: res.status };
    }
    if (res.ok && json && typeof json === 'object' && 'data' in json) {
      const ok = json as ApiSuccess<T>;
      if (!isLiveDataMode(ok.meta?.dataMode)) return { ok: false, error: invalidDataMode, status: res.status };
      return { ok: true, data: ok.data, meta: ok.meta };
    }
    const errBody = (json && typeof json === 'object' && 'error' in json ? (json as { error: ApiErrorBody }).error : null) ?? {
      code: 'INTERNAL_ERROR',
      message: `服务返回了无法识别的响应（${res.status}）`,
      retryable: res.status >= 500,
    };
    const retryAfter = res.headers.get('Retry-After');
    return { ok: false, error: { ...errBody, retryAfterSec: retryAfter ? Number(retryAfter) || null : null }, status: res.status };
  }

  /** 需要授权的请求：401 时重新领取匿名会话并重试一次。 */
  private async call<T>(method: string, path: string, body?: unknown, idempotent = false, idempotencyKey?: string): Promise<ApiResult<T>> {
    const s = await this.ensureSession();
    if (!s.ok) return s as ApiResult<T>;
    const r = await this.raw<T>(method, path, body, true, idempotent, null, idempotencyKey);
    // 体验码被停用：丢掉当前会话，等用户填写新的体验码；不在这里反复重新领取
    if (!r.ok && r.error.code === 'ACCESS_CODE_REQUIRED') this.session = null;
    if (!r.ok && r.error.code === 'AUTH_REQUIRED') {
      this.session = null;
      const again = await this.ensureSession();
      if (!again.ok) return again as ApiResult<T>;
      return this.raw<T>(method, path, body, true, idempotent, null, idempotencyKey);
    }
    return r;
  }

  usage = () => this.call<UsageData>('GET', '/usage');
  brief = (limit: number) => this.call<BriefData>('GET', `/brief?limit=${Math.min(30, Math.max(1, limit))}`);
  pack = (limit: number) => this.call<GamePack>('GET', `/game/high-vote/pack?limit=${Math.min(50, Math.max(1, limit))}`);
  ask = (req: AskRequest, idempotencyKey?: string) => this.call<TaskCreated>('POST', '/ask', req, true, idempotencyKey);
  plan = (req: PlanRequest) => this.call<DecisionPlan>('POST', '/decision/plan', req);
  decide = (req: DecisionRequest, idempotencyKey?: string) => this.call<TaskCreated>('POST', '/decision', req, true, idempotencyKey);
  deepen = (taskId: string, depth: DecisionDepth) => this.call<TaskCreated>('POST', `/decision/${encodeURIComponent(taskId)}/deepen`, { depth }, true);
  getTask = async (taskId: string): Promise<ApiResult<TaskSnapshot>> => {
    const result = await this.call<TaskSnapshot>('GET', `/tasks/${encodeURIComponent(taskId)}`);
    if (result.ok && result.data.kind === 'ask' && isLegacyAskAnswer(result.data.answer)) {
      return { ok: false, error: invalidDataMode, status: null };
    }
    return result;
  };
  cancel = (taskId: string) => this.call<CancelResult>('POST', `/tasks/${encodeURIComponent(taskId)}/cancel`, {});
  zhihuAccount = () => this.call<ZhihuAccountData>('GET', '/zhihu/account');
  zhihuBind = () => this.call<ZhihuBindStart>('POST', '/zhihu/account/bind', {});
  zhihuConfirm = (attemptId: string, accept: boolean) => this.call<ZhihuAccountData>('POST', '/zhihu/account/confirm', { attemptId, accept });
  zhihuUnbind = () => this.call<ZhihuAccountData>('DELETE', '/zhihu/account');
  zhihuFavlists = () => this.call<ZhihuFavlistsData>('GET', '/zhihu/favlists?limit=50');
  zhihuFavlistItems = (favlistId: string, offset: string | null) =>
    this.call<ZhihuFavItemsData>('GET', `/zhihu/favlists/${encodeURIComponent(favlistId)}/items?limit=20${offset ? `&offset=${encodeURIComponent(offset)}` : ''}`);
  zhihuRecent = () => this.call<ZhihuFavItemsData>('GET', '/zhihu/collections/recent?limit=30');
  favoritesDiscover = (req: FavoritesDiscoverRequest) => this.call<FavoritesDiscoverData>('POST', '/favorites/discover', req);

  async streamEvents(taskId: string, lastEventId: string | null, signal: AbortSignal, handlers: EventStreamHandlers): Promise<StreamEnd> {
    const s = await this.ensureSession();
    if (!s.ok) return { kind: 'error', error: s.error, status: s.status };
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      Authorization: `Bearer ${s.data.sessionToken}`,
      'Cache-Control': 'no-cache',
    };
    if (lastEventId) headers['Last-Event-ID'] = lastEventId;
    let res: Response;
    try {
      res = await this.opts.fetch(this.url(`/tasks/${encodeURIComponent(taskId)}/events`), { headers, signal });
    } catch {
      return signal.aborted ? { kind: 'aborted' } : { kind: 'error', error: networkError('事件流连接失败'), status: null };
    }
    if (res.headers.get('X-Data-Mode')?.trim().toLowerCase() === 'mock') {
      void res.body?.cancel().catch(() => undefined);
      return { kind: 'error', error: invalidDataMode, status: res.status };
    }
    if (!res.ok || !res.body) {
      let error: ApiErrorBody = { code: 'INTERNAL_ERROR', message: `事件流返回 ${res.status}`, retryable: res.status >= 500 };
      try {
        const j = (await res.json()) as { error?: ApiErrorBody; meta?: { dataMode?: unknown } };
        if (j.meta?.dataMode === 'mock') error = invalidDataMode;
        else if (j.error) error = j.error;
      } catch {
        /* 非 JSON 错误体 */
      }
      if (res.status === 401) this.session = null;
      return { kind: 'error', error, status: res.status };
    }
    handlers.onOpen?.();
    let invalidStream = false;
    let startedAnswer = false;
    const parser = new SseParser({
      onFrame: (frame) => {
        if (invalidStream) return;
        handlers.onActivity();
        try {
          const env = JSON.parse(frame.data) as TaskEventEnvelope & { dataMode?: unknown; meta?: { dataMode?: unknown } };
          if (env?.dataMode === 'mock' || env?.meta?.dataMode === 'mock') {
            invalidStream = true;
            return;
          }
          if (env?.type === 'ask.answer.delta' && !startedAnswer) {
            const text = (env.data as { text?: unknown } | null)?.text;
            if (isLegacyAskAnswer(text)) {
              invalidStream = true;
              return;
            }
            startedAnswer = typeof text === 'string' && text.trim().length > 0;
          }
          if (env && typeof env.type === 'string') handlers.onEvent({ ...env, eventId: env.eventId ?? frame.id ?? '' });
        } catch {
          /* 忽略无法解析的帧，不渲染原始内容 */
        }
      },
      onComment: () => handlers.onActivity(),
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        handlers.onActivity();
        parser.push(decoder.decode(value, { stream: true }));
        if (invalidStream) {
          void reader.cancel().catch(() => undefined);
          break;
        }
      }
      parser.end();
      return invalidStream ? { kind: 'error', error: invalidDataMode, status: res.status } : { kind: 'ended' };
    } catch {
      return signal.aborted ? { kind: 'aborted' } : { kind: 'error', error: networkError('事件流中断'), status: null };
    }
  }
}
