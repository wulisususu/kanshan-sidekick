import type {SseFrame} from './types';

/**
 * 传输层接口。客户端只依赖它，便于在 Mock 与真实 HTTP 之间切换，
 * 但两边的路径、请求体字段与事件名都必须与 openapi.yaml 一致。
 */
export type StreamHandlers = {
  onFrame: (frame: SseFrame) => void;
  /** 流结束（服务端关闭连接）。不代表任务成功：是否到终态由客户端按事件判断 */
  onClose: () => void;
  /** 流异常中断或建连失败；err.code 为 EVENT_CURSOR_EXPIRED 时表示游标过期 */
  onError: (err: unknown) => void;
};

/** 响应 meta（契约 SuccessMeta 的子集） */
export type ApiMeta = {
  requestId?: string;
  servedAt?: string;
  dataMode?: 'live' | 'cache' | 'mock';
  stale?: boolean;
};

export type RequestOptions = {
  /** 契约 Idempotency-Key：重复提交只执行一次 */
  idempotencyKey?: string;
};

export type QilvTransport = {
  post<T>(path: string, body: unknown, opts?: RequestOptions): Promise<T>;
  get<T>(path: string): Promise<T>;
  /**
   * 订阅任务事件流。
   * @param lastEventId 断线重连时回传，对应 Last-Event-ID 请求头
   * @returns 中止订阅的函数
   */
  openStream(path: string, lastEventId: string | undefined, handlers: StreamHandlers): () => void;
};
