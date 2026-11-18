import type {SseFrame} from './types';

/**
 * 传输层接口。客户端只依赖它，便于在 Mock 与真实 HTTP 之间切换，
 * 但两边的路径、请求体字段与事件名都必须与 openapi.yaml 一致。
 */
export type StreamHandlers = {
  onFrame: (frame: SseFrame) => void;
  /** 流正常结束 */
  onClose: () => void;
  /** 流异常中断（网络抖动）；err.code 为 EVENT_CURSOR_EXPIRED 时表示游标过期 */
  onError: (err: unknown) => void;
};

export type QilvTransport = {
  post<T>(path: string, body: unknown): Promise<T>;
  get<T>(path: string): Promise<T>;
  /**
   * 订阅任务事件流。
   * @param lastEventId 断线重连时回传，对应 Last-Event-ID 请求头
   * @returns 中止订阅的函数
   */
  openStream(path: string, lastEventId: string | undefined, handlers: StreamHandlers): () => void;
};
