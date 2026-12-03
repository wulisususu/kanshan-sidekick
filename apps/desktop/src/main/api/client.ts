import type {
  ApiErrorBody,
  ApiResult,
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
  TaskCreated,
  TaskEventEnvelope,
  TaskSnapshot,
  UsageData,
  ZhihuAccountData,
  ZhihuBindStart,
  ZhihuFavItemsData,
  ZhihuFavlistsData,
} from '../../shared/api/types';
import type { ApiMode } from '../../shared/ipc';

export interface EventStreamHandlers {
  onEvent(env: TaskEventEnvelope): void;
  /** 注释帧（keep-alive）或任何原始数据到达。 */
  onActivity(): void;
  onOpen?(): void;
}

export type StreamEnd = { kind: 'ended' } | { kind: 'aborted' } | { kind: 'error'; error: ApiErrorBody; status: number | null };

/** 主进程内的 API 客户端。会话 token 只在主进程，渲染进程拿不到（接口规范 0.7）。 */
export interface ApiClient {
  readonly mode: ApiMode;
  ensureSession(): Promise<ApiResult<SessionData>>;
  usage(): Promise<ApiResult<UsageData>>;
  brief(limit: number): Promise<ApiResult<BriefData>>;
  pack(limit: number): Promise<ApiResult<GamePack>>;
  /** idempotencyKey 可选：同一逻辑请求（网络失败后重试）复用同一个键，服务端按同一操作去重。 */
  ask(req: AskRequest, idempotencyKey?: string): Promise<ApiResult<TaskCreated>>;
  plan(req: PlanRequest): Promise<ApiResult<DecisionPlan>>;
  decide(req: DecisionRequest, idempotencyKey?: string): Promise<ApiResult<TaskCreated>>;
  deepen(taskId: string, depth: DecisionDepth): Promise<ApiResult<TaskCreated>>;
  getTask(taskId: string): Promise<ApiResult<TaskSnapshot>>;
  cancel(taskId: string): Promise<ApiResult<CancelResult>>;
  streamEvents(taskId: string, lastEventId: string | null, signal: AbortSignal, handlers: EventStreamHandlers): Promise<StreamEnd>;
  zhihuAccount(): Promise<ApiResult<ZhihuAccountData>>;
  zhihuBind(): Promise<ApiResult<ZhihuBindStart>>;
  zhihuConfirm(attemptId: string, accept: boolean): Promise<ApiResult<ZhihuAccountData>>;
  zhihuUnbind(): Promise<ApiResult<ZhihuAccountData>>;
  zhihuFavlists(): Promise<ApiResult<ZhihuFavlistsData>>;
  zhihuFavlistItems(favlistId: string, offset: string | null): Promise<ApiResult<ZhihuFavItemsData>>;
  zhihuRecent(): Promise<ApiResult<ZhihuFavItemsData>>;
  /** V1.4 收藏相似发现（主动陪伴）：只发收藏标题 / 摘要 / 链接，不带任何知乎凭证。 */
  favoritesDiscover(req: FavoritesDiscoverRequest): Promise<ApiResult<FavoritesDiscoverData>>;
}

export const networkError = (message = '网络连接失败'): ApiErrorBody => ({ code: 'NETWORK_ERROR', message, retryable: true });
