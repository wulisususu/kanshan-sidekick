/**
 * Mock 传输行为（contracts/mock/streams/transport.json）：只在 dataMode=mock 的任务上生效，仅供前端联调。
 * - reconnecting：首个 SSE 连接发出 N 个业务帧后提前结束，客户端带 Last-Event-ID 重连可拿到其余事件；
 * - result-unknown：首个连接同样提前结束，之后该任务的 SSE 与快照请求都直接断开连接（客户端只能得到网络错误），
 *   用来验证“重连和快照都失败时结果未知，而不是失败”。任务本身照常运行到结束。
 * 行为在创建任务时按当时的场景登记，之后不受请求头变化影响。
 */
import type { MockProfile } from './mock.js';

type StreamMode = MockProfile['stream'];

export class MockTransport {
  private readonly modes = new Map<string, StreamMode>();
  private readonly connections = new Map<string, number>();

  constructor(private readonly disconnectAfterEvents: number) {}

  register(taskId: string, mode: StreamMode): void {
    if (mode === 'normal') return;
    if (this.modes.size > 2000) {
      this.modes.clear();
      this.connections.clear();
    }
    this.modes.set(taskId, mode);
  }

  /** 新的 SSE 连接：返回本连接应在几帧后断开，或 'refuse' 表示直接断开连接。 */
  onStream(taskId: string): { dropAfterFrames?: number } | 'refuse' {
    const mode = this.modes.get(taskId);
    if (!mode) return {};
    const n = (this.connections.get(taskId) ?? 0) + 1;
    this.connections.set(taskId, n);
    if (n === 1) return { dropAfterFrames: this.disconnectAfterEvents };
    return mode === 'result-unknown' ? 'refuse' : {};
  }

  /** 快照请求是否应直接断开（result-unknown 且已经连过一次 SSE）。 */
  refuseSnapshot(taskId: string): boolean {
    return this.modes.get(taskId) === 'result-unknown' && (this.connections.get(taskId) ?? 0) > 0;
  }
}
