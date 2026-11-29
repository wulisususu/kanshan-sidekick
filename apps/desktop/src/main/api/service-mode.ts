/**
 * 服务模式判定与可达性探测。
 * 纯逻辑抽出来便于测试：主进程接线见 index.ts（client() / app:probe-service）。
 */
import type { ServiceProbe } from '../../shared/ipc';

export interface ServiceModeEnv {
  /** KANSHAN_API_MODE：mock = 开发 / 自动化测试用本地演示数据；http = 显式真实服务。 */
  apiMode?: string;
  /** KANSHAN_MOCK_SCENARIO：自动化测试的 Mock 场景名（给了就意味着走本地演示数据）。 */
  mockScenario?: string;
}

/**
 * 生效模式：普通用户下载打开即直连真实服务（零门槛，不填体验码、不默认落入演示）。
 * 只有开发 / 自动化测试显式传 KANSHAN_API_MODE=mock（或 KANSHAN_MOCK_SCENARIO）才用本地演示数据；
 * 两个都给时 KANSHAN_API_MODE=http 优先。应用里没有任何开关能把它切回演示。
 */
export function effectiveApiMode(env: ServiceModeEnv): 'http' | 'mock' {
  const mode = env.apiMode?.trim().toLowerCase();
  if (mode === 'http') return 'http';
  if (mode === 'mock') return 'mock';
  return env.mockScenario?.trim() ? 'mock' : 'http';
}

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
