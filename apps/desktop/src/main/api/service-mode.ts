/**
 * 服务模式判定与可达性探测（P0 首次使用闭环）。
 * 纯逻辑抽出来便于测试：主进程接线见 index.ts（client() / app:probe-service）。
 */
import type { ServiceProbe } from '../../shared/ipc';

export interface ServiceModeInput {
  /** 环境变量 KANSHAN_API_MODE=http（启动器 / CI 强制真实模式）。 */
  envForced: boolean;
  /** 用户在首次使用向导 / 设置里选择「连接真实服务」。 */
  useRealService: boolean;
  /** 演示开关（A4）：始终可把真实模式压回演示。 */
  demoMode: boolean;
}

/** 生效模式：环境变量强制或用户选择 → http；demoMode 一票压回 mock。 */
export function effectiveApiMode(i: ServiceModeInput): 'http' | 'mock' {
  return (i.envForced || i.useRealService) && !i.demoMode ? 'http' : 'mock';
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
