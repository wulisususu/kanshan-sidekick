/** 统一 Mock 场景（接口规范第 10 节要求的 13 个场景 + 便于演示的默认组合）。 */
export interface MockProfile {
  brief: 'live' | 'stale' | 'empty' | 'unavailable';
  game: 'valid' | 'empty';
  ask: 'success' | 'only-answer' | 'only-sources' | 'quota-fallback';
  decision: 'evidence-first' | 'analysis-fail';
  stream: 'normal' | 'reconnecting' | 'result-unknown';
  service: 'available' | 'quota-exhausted';
}

export const DEFAULT_PROFILE: MockProfile = {
  brief: 'live',
  game: 'valid',
  ask: 'success',
  decision: 'evidence-first',
  stream: 'normal',
  service: 'available',
};

export const MOCK_SCENARIOS: Record<string, Partial<MockProfile>> = {
  default: {},
  'brief-live': { brief: 'live' },
  'brief-stale': { brief: 'stale' },
  'brief-empty': { brief: 'empty' },
  'brief-unavailable': { brief: 'unavailable' },
  'game-valid': { game: 'valid' },
  'game-empty': { game: 'empty' },
  'ask-stream-success': { ask: 'success' },
  'ask-only-answer': { ask: 'only-answer' },
  'ask-only-sources': { ask: 'only-sources' },
  'ask-quota-fallback': { ask: 'quota-fallback' },
  'decision-evidence-first': { decision: 'evidence-first' },
  'decision-analysis-fail': { decision: 'analysis-fail' },
  'task-reconnecting': { stream: 'reconnecting' },
  'task-result-unknown': { stream: 'result-unknown' },
  'service-quota-exhausted': { service: 'quota-exhausted' },
};

export const scenarioNames = (): string[] => Object.keys(MOCK_SCENARIOS);

export function resolveProfile(name: string | null | undefined): MockProfile {
  return { ...DEFAULT_PROFILE, ...(MOCK_SCENARIOS[name ?? 'default'] ?? {}) };
}
