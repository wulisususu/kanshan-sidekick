/**
 * Mock 场景配置的运行时投影。
 * 场景定义唯一存放在仓库根目录 contracts/mock/scenarios.json，
 * Electron 与后端测试共用同一份 profile。
 */
import mockContract from '../../../../../contracts/mock/scenarios.json';

export interface MockProfile {
  brief: 'live' | 'stale' | 'empty' | 'unavailable';
  game: 'valid' | 'empty' | 'unavailable';
  ask: 'success' | 'only-answer' | 'only-sources' | 'quota-fallback' | 'many-sources' | 'failed';
  decision: 'evidence-first' | 'analysis-fail';
  stream: 'normal' | 'reconnecting' | 'result-unknown';
  service: 'available' | 'quota-exhausted';
}

export const DEFAULT_PROFILE = mockContract.default as MockProfile;
export const MOCK_SCENARIOS = {
  default: {},
  ...mockContract.scenarios,
} as Record<string, Partial<MockProfile>>;

export const scenarioNames = (): string[] => Object.keys(MOCK_SCENARIOS);

export function resolveProfile(name: string | null | undefined): MockProfile {
  return { ...DEFAULT_PROFILE, ...(MOCK_SCENARIOS[name ?? 'default'] ?? {}) };
}
