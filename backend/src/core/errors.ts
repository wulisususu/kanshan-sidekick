/**
 * 统一错误：接口规范 2.2 的错误码表是唯一来源。
 * 业务代码只抛 AppError（或其工厂函数），由 error handler 统一包装成 { error, meta }。
 */
import type { components } from '../contracts/openapi.generated.js';

export type ApiErrorCode = components['schemas']['ApiErrorCode'];
export type ErrorDetail = { field: string; reason: string };

interface CodeSpec {
  status: number;
  retryable: boolean;
  message: string;
}

export const ERROR_CODES: Record<ApiErrorCode, CodeSpec> = {
  VALIDATION_ERROR: { status: 400, retryable: false, message: '请求参数不合法' },
  AUTH_REQUIRED: { status: 401, retryable: false, message: '会话已失效，请重新连接' },
  FEATURE_DISABLED: { status: 403, retryable: false, message: '该功能暂未开放' },
  TASK_NOT_FOUND: { status: 404, retryable: false, message: '查询不到这个任务' },
  EVIDENCE_UNAVAILABLE: { status: 409, retryable: false, message: '原来的证据不可复用，需要重新搜索' },
  EVENT_CURSOR_EXPIRED: { status: 409, retryable: false, message: '事件游标已过期，请改为查询任务快照' },
  QUOTA_EXHAUSTED: { status: 429, retryable: false, message: '今天的额度已用完' },
  RATE_LIMITED: { status: 429, retryable: true, message: '请求太频繁，请稍后再试' },
  UPSTREAM_UNAVAILABLE: { status: 503, retryable: true, message: '上游服务暂时不可用' },
  BRIEF_UNAVAILABLE: { status: 503, retryable: true, message: '热榜暂时拿不到，也没有缓存' },
  INTERNAL_ERROR: { status: 500, retryable: false, message: '服务内部错误' },
  ZHIHU_NOT_BOUND: { status: 409, retryable: false, message: '还没有绑定知乎账号' },
  ZHIHU_AUTH_EXPIRED: { status: 409, retryable: false, message: '知乎授权已过期，请重新授权' },
  ACCESS_CODE_REQUIRED: { status: 403, retryable: false, message: '需要有效的体验码' },
  QILV_UNKNOWN_CITY: { status: 404, retryable: false, message: '看山还没去过这个地方，先选已开放的城市' },
  QILV_JOURNEY_NOT_FOUND: { status: 404, retryable: false, message: '查询不到这段旅程' },
  QILV_EVENT_ANSWERED: { status: 409, retryable: false, message: '这个路上事件已经回应过了' },
  QILV_JOURNEY_ARRIVED: { status: 409, retryable: false, message: '这段旅程已经到达，不能再生成新的路上事件' },
};

export interface AppErrorOptions {
  message?: string;
  retryable?: boolean;
  details?: ErrorDetail[];
  retryAfterSec?: number;
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly retryable: boolean;
  readonly details: ErrorDetail[] | undefined;
  readonly retryAfterSec: number | undefined;
  /** Fastify / 插件识别的状态码字段（Fastify 会写入它，所以必须是普通可写属性）。 */
  statusCode: number;

  constructor(code: ApiErrorCode, opts: AppErrorOptions = {}) {
    const spec = ERROR_CODES[code];
    super(opts.message ?? spec.message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = spec.status;
    this.statusCode = spec.status;
    this.retryable = opts.retryable ?? spec.retryable;
    this.details = opts.details;
    this.retryAfterSec = opts.retryAfterSec;
  }

  toBody(): components['schemas']['ApiError'] {
    const body: components['schemas']['ApiError'] = { code: this.code, message: this.message, retryable: this.retryable };
    if (this.details?.length) body.details = this.details;
    return body;
  }
}

export const validationError = (field: string, reason: string, message?: string) =>
  new AppError('VALIDATION_ERROR', { message: message ?? '请求参数不合法', details: [{ field, reason }] });

export const taskNotFound = () => new AppError('TASK_NOT_FOUND');

export const featureDisabled = (message?: string) => new AppError('FEATURE_DISABLED', message ? { message } : {});

/** 尚未接入真实上游的能力：明确告诉调用方，而不是返回伪造数据。 */
export const notConnected = (what: string) =>
  new AppError('UPSTREAM_UNAVAILABLE', { message: `${what}尚未接入真实数据源`, retryable: false });

/**
 * 上游（知乎 / 模型）错误。适配器把上游错误码翻译成这个类型，再由业务决定降级；
 * 不直接把上游原始信息透传给客户端。
 */
export type UpstreamName = 'zhihu' | 'deepseek';
export type UpstreamKind = 'auth' | 'rate_limit' | 'bad_request' | 'unavailable' | 'timeout' | 'not_configured' | 'invalid_response';

export class UpstreamError extends Error {
  constructor(
    readonly upstream: UpstreamName,
    readonly kind: UpstreamKind,
    readonly upstreamCode: string | number | null = null,
    message?: string,
  ) {
    super(message ?? `${upstream} ${kind}`);
    this.name = 'UpstreamError';
  }

  toAppError(): AppError {
    if (this.kind === 'rate_limit') return new AppError('QUOTA_EXHAUSTED', { message: '上游额度或频率受限，请稍后再试' });
    return new AppError('UPSTREAM_UNAVAILABLE', { retryable: this.kind === 'unavailable' || this.kind === 'timeout' });
  }
}

/** 知乎开放平台错误码（http-api.md）：10001 参数、20001 鉴权、30001 频率/额度、90001 内部。 */
export function zhihuErrorKind(code: number): UpstreamKind {
  switch (code) {
    case 10001:
      return 'bad_request';
    case 20001:
      return 'auth';
    case 30001:
      return 'rate_limit';
    default:
      return 'unavailable';
  }
}

/** 任何异常 → 可安全返回给客户端的 AppError（未知异常一律脱敏为 INTERNAL_ERROR）。 */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof UpstreamError) return err.toAppError();
  return new AppError('INTERNAL_ERROR', { cause: err });
}
