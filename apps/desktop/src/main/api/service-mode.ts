/**
 * 服务可达性探测。
 * 纯逻辑抽出来便于测试：主进程接线见 index.ts（app:probe-service）。
 */
import type { ServiceProbe } from '../../shared/ipc';

export type ProbeFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * 探测服务地址可达性（GET {base}/api/v1/health，不带任何凭证）。
 * fetch 由调用方注入：主进程传 net.fetch，测试传桩。
 */
export async function probeService(base: string, fetchImpl: ProbeFetch, timeoutMs = 5000): Promise<ServiceProbe> {
  const started = Date.now();
  try {
    const res = await fetchImpl(`${base.replace(/\/+$/, '')}/api/v1/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return { reachable: res.ok, latencyMs: Date.now() - started, reason: res.ok ? null : 'server' };
  } catch (e) {
    return { reachable: false, latencyMs: null, reason: (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
}
