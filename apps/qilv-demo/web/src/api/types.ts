/**
 * qilv 后端契约类型。
 *
 * 依据：ai/qilv/backend 分支 contracts/openapi.yaml，基准提交 9592496。
 * 字段名与 schema 逐项对齐，**不要在这里自造字段**——前端自定义的临时
 * 结构已在 R2 修订中作废。
 */

// ───────── 枚举 ─────────
/** fact=官方口径 story=网友经历 link=串场 staged=情境演绎（无来源，必须明示） */
export type QilvLineKind = 'fact' | 'story' | 'link' | 'staged';
export type QilvEventTheme = 'scenery' | 'people' | 'food' | 'condition' | 'incident';
export type TransportCategory = 'ride' | 'drive' | 'rail' | 'bus' | 'walk' | 'fly' | 'other';

// ───────── 公共结构 ─────────
export type SourceCard = {
  title: string;
  url: string;
  authorName: string | null;
  voteUpCount: number | null;
  excerpt: string | null;
  capturedAt: string | null;
};

export type QilvNarrativeItem = {
  text: string;
  kind: QilvLineKind;
  sourceIds: string[];
};

// ───────── 请求体 ─────────
export type QilvNarrateRequest = {sceneId: string};

export type QilvJourneyPlanRequest = {
  origin: string;
  destination: string;
  waypoints?: string[];
  /** 交通方式自由文本（≤20 字原文保留，服务端语义归类） */
  transport: string;
};

export type QilvJourneyEventRequest = {
  journeyId: string;
  legIndex: number;
  /** 本路段已发生过的事件，用于去重 */
  excludeEventIds?: string[];
};

export type QilvJourneyReplyRequest = {
  journeyId: string;
  eventId: string;
  choiceId?: string;
  text?: string;
};

export type QilvJourneyArriveRequest = {journeyId: string};

// ───────── 响应体（{data, meta} 信封中的 data） ─────────
export type QilvTaskCreated = {
  taskId: string;
  status: 'submitting';
  kind: 'qilv';
  createdAt: string;
  /** 路上事件任务关联的旅程；讲解任务为 null */
  journeyId: string | null;
};

export type QilvWaypoint = {name: string; lat: number; lng: number};

export type QilvJourneyPlanData = {
  journeyId: string;
  /** 没有可信估算时为 null —— 此时前端不得展示任何里程 */
  distanceKm: number | null;
  /** 同上，为 null 时不展示天数 */
  daysApprox: number | null;
  waypoints: QilvWaypoint[];
  transport: {raw: string; category: TransportCategory};
  /** 展示用折线 [经度, 纬度]，≥2 点，仅用于画线 */
  routeForDisplay: {points: [number, number][]};
  capturedAt: string;
  disclaimer: string;
};

export type QilvReplyData = {
  reply: string;
  nextLegIndex: number;
  finished: boolean;
};

export type QilvJourneyArriveData = {
  arrivedAt: string;
  answeredCount: number;
  skippedCount: number;
};

export type QilvEventData = {
  eventId: string;
  theme: QilvEventTheme;
  narrative: QilvNarrativeItem[];
  options: {optionId: string; label: string}[];
  sources: SourceCard[];
};

// ───────── SSE 事件 ─────────
export type QilvLineEvent = {
  index: number;
  text: string;
  kind: QilvLineKind;
  sourceIds: string[];
};
/** 覆盖式推送完整来源列表 */
export type QilvSourcesEvent = {sources: SourceCard[]};
export type QilvEventOccurredEvent = QilvEventData;

export type QilvStreamEvent =
  | {type: 'qilv.line'; data: QilvLineEvent}
  | {type: 'qilv.sources'; data: QilvSourcesEvent}
  | {type: 'qilv.event'; data: QilvEventOccurredEvent}
  | {type: 'task.status'; data: {status: string}}
  | {type: 'search.progress'; data: Record<string, unknown>}
  | {type: 'task.done'; data: {status: string}};

// ───────── 任务快照（契约 TaskSnapshot 中奇旅用到的字段） ─────────
export type TaskError = {code: string; message: string; retryable: boolean};
export type TerminalStatus = 'succeeded' | 'failed' | 'cancelled';
export type TaskSnapshot = {
  taskId: string;
  status: 'submitting' | 'running' | TerminalStatus | string;
  qilvNarration?: {lines: QilvLineEvent[]} | null;
  qilvEvent?: QilvEventData | null;
  sources?: SourceCard[];
  error?: TaskError | null;
  /** 快照包含到的事件（taskId:seq）；用它续订 SSE 避免重复追加 */
  lastEventId?: string | null;
};

/** SSE 帧：id 用于断线续传的 Last-Event-ID */
export type SseFrame = {id?: string; event?: string; data: string};

// ───────── 错误 ─────────
export type QilvErrorCode =
  | 'AUTH_REQUIRED'
  | 'ACCESS_CODE_REQUIRED'
  | 'NETWORK_ERROR'
  | 'STREAM_INTERRUPTED'
  | 'TASK_NOT_FOUND'
  | 'QILV_JOURNEY_NOT_FOUND'
  | 'QILV_EVENT_ANSWERED'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'EVENT_CURSOR_EXPIRED'
  | 'QILV_JOURNEY_ARRIVED'
  | 'QILV_UNKNOWN_CITY'
  | 'FEATURE_DISABLED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export class QilvApiError extends Error {
  readonly code: QilvErrorCode | string;
  readonly status: number;
  readonly retryable: boolean;
  /** session：申请 / 续期匿名会话时失败；request：业务请求失败 */
  readonly scope: 'session' | 'request';
  /** 服务端返回了契约错误体（{error:{code}}）。false 表示没拿到后端的业务响应（网络错误、代理错误页等） */
  readonly fromServer: boolean;

  constructor(
    code: QilvErrorCode | string,
    status: number,
    message?: string,
    opts: {scope?: 'session' | 'request'; fromServer?: boolean; retryable?: boolean} = {},
  ) {
    super(message ?? code);
    this.name = 'QilvApiError';
    this.code = code;
    this.status = status;
    this.scope = opts.scope ?? 'request';
    this.fromServer = opts.fromServer ?? false;
    // 401 / 额度不足 / 已到达 都不该重试；5xx 与网络抖动可以。服务端显式给出 retryable 时以服务端为准。
    this.retryable = opts.retryable ?? (status >= 500 || status === 0);
  }
}

/** 错误体解析：服务端契约错误 → 带 code 的 QilvApiError；其余（代理错误页、非 JSON）→ HTTP_<status> */
export async function errorFromResponse(res: Response, scope: 'session' | 'request' = 'request'): Promise<QilvApiError> {
  type ErrorBody = {error?: {code?: unknown; message?: unknown; retryable?: unknown}};
  const body = (await res.json().catch(() => null)) as ErrorBody | null;
  const e = body?.error;
  if (e && typeof e.code === 'string') {
    return new QilvApiError(e.code, res.status, typeof e.message === 'string' ? e.message : undefined, {
      scope,
      fromServer: true,
      retryable: typeof e.retryable === 'boolean' ? e.retryable : undefined,
    });
  }
  return new QilvApiError(`HTTP_${res.status}`, res.status, undefined, {scope});
}

/** fetch 本身失败（断网、连接被拒、跨域被拦）→ NETWORK_ERROR */
export const networkError = (err: unknown, scope: 'session' | 'request' = 'request'): QilvApiError =>
  err instanceof QilvApiError ? err : new QilvApiError('NETWORK_ERROR', 0, '连不上看山服务', {scope});

/** estimate 守卫（D6）：两个估算字段都为 null 时，界面不得出现任何数字 */
export const showEstimate = (plan: Pick<QilvJourneyPlanData, 'distanceKm' | 'daysApprox'>): boolean =>
  plan.distanceKm !== null || plan.daysApprox !== null;

/** staged = 情境演绎，必须明示且不展示来源角标 */
export const isStaged = (item: {kind: QilvLineKind}): boolean => item.kind === 'staged';
