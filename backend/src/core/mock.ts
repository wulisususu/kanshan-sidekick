/**
 * 共享 Mock（contracts/mock）读取器。前后端复用同一份 JSON，不在后端复制字段。
 * 场景 profile 与桌面端 Mock Adapter 同源：default + scenarios[name] 覆盖。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { BriefData, DecisionDepth, GamePack, SearchAngle, UsageData } from './types.js';
import type { ScriptedEvent } from './tasks/script-engine.js';

export interface MockProfile {
  brief: 'live' | 'stale' | 'empty' | 'unavailable';
  game: 'valid' | 'empty';
  ask: 'success' | 'only-answer' | 'only-sources' | 'quota-fallback';
  decision: 'evidence-first' | 'analysis-fail';
  stream: 'normal' | 'reconnecting' | 'result-unknown';
  service: 'available' | 'quota-exhausted';
  /** 奇旅（V1.3）：讲解 / 路上事件的事件流脚本。 */
  qilvNarration: 'narrate-success';
  qilvJourneyEvent: 'event-success';
}

interface ScenarioFile {
  default: MockProfile;
  scenarios: Record<string, Partial<MockProfile>>;
}

export interface MockData {
  scenarioNames(): string[];
  profile(name: string): MockProfile;
  brief(kind: 'live' | 'stale' | 'empty'): BriefData;
  pack(kind: 'valid' | 'empty'): GamePack;
  usage(kind: 'normal' | 'quota-exhausted'): UsageData;
  stream(name: string): ScriptedEvent[];
  transport: { disconnectAfterEvents: number };
  angles(question: string): SearchAngle[];
  /** 决策脚本：注入当前问题与深度（与桌面端 Mock Adapter 同一规则）。 */
  decisionScript(question: string, depth: DecisionDepth, profile: MockProfile, reuse: boolean): ScriptedEvent[];
  askScript(profile: MockProfile): ScriptedEvent[];
  /** 奇旅事件流脚本：kind=narration 讲解 / journeyEvent 路上事件。 */
  qilvScript(profile: MockProfile, kind: 'narration' | 'journeyEvent'): ScriptedEvent[];
}

export function loadMockData(contractsDir: string): MockData {
  const root = join(contractsDir, 'mock');
  const read = <T>(rel: string): T => JSON.parse(readFileSync(join(root, rel), 'utf8')) as T;
  const scenarios = read<ScenarioFile>('scenarios.json');
  const streams = new Map<string, ScriptedEvent[]>();
  for (const f of readdirSync(join(root, 'streams'))) {
    if (f.endsWith('.json') && f !== 'transport.json') streams.set(f.replace(/\.json$/, ''), read<ScriptedEvent[]>(`streams/${f}`));
  }
  const fixtures = {
    brief: {
      live: read<{ data: BriefData }>('fixtures/brief-live.json').data,
      stale: read<{ data: BriefData }>('fixtures/brief-stale.json').data,
      empty: read<{ data: BriefData }>('fixtures/brief-empty.json').data,
    },
    pack: {
      valid: read<{ data: GamePack }>('fixtures/game-valid.json').data,
      empty: read<{ data: GamePack }>('fixtures/game-empty.json').data,
    },
    usage: {
      normal: read<{ data: UsageData }>('fixtures/usage-normal.json').data,
      'quota-exhausted': read<{ data: UsageData }>('fixtures/usage-quota-exhausted.json').data,
    },
  };
  const transport = read<{ disconnectAfterEvents: number }>('streams/transport.json');

  const stream = (name: string): ScriptedEvent[] => {
    const s = streams.get(name);
    if (!s) throw new Error(`缺少 Mock 事件脚本：${name}`);
    return structuredClone(s);
  };
  const angles = (question: string): SearchAngle[] => {
    const head = Array.from(question).slice(0, 18).join('');
    return [
      { angleId: 'a1', query: `${head} 经验` },
      { angleId: 'a2', query: `${head} 后悔` },
      { angleId: 'a3', query: `${head} 风险` },
    ];
  };

  return {
    scenarioNames: () => ['default', ...Object.keys(scenarios.scenarios)],
    profile(name) {
      if (name === 'default') return { ...scenarios.default };
      const s = scenarios.scenarios[name];
      if (!s) throw new Error(`未知 Mock 场景：${name}`);
      return { ...scenarios.default, ...s };
    },
    brief: (kind) => structuredClone(fixtures.brief[kind]),
    pack: (kind) => structuredClone(fixtures.pack[kind]),
    usage: (kind) => structuredClone(fixtures.usage[kind]),
    stream,
    transport,
    angles,
    askScript(profile) {
      const names = { success: 'ask-success', 'only-answer': 'ask-only-answer', 'only-sources': 'ask-only-sources', 'quota-fallback': 'ask-quota-fallback' } as const;
      return stream(names[profile.ask]);
    },
    qilvScript(profile, kind) {
      return stream(kind === 'narration' ? `qilv-${profile.qilvNarration}` : `qilv-${profile.qilvJourneyEvent}`);
    },
    decisionScript(question, depth, profile, reuse) {
      const fail = profile.decision === 'analysis-fail';
      const name = reuse ? (fail ? 'decision-deepen-fail' : 'decision-deepen') : fail ? 'decision-analysis-fail' : 'decision-evidence-first';
      return stream(name).map((e) => {
        if (e.type === 'decision.plan') return { ...e, data: { angles: angles(question) } };
        if (e.type === 'decision.report') {
          const d = e.data as { report: Record<string, unknown> };
          return { ...e, data: { report: { ...d.report, query: question, depth } } };
        }
        return e;
      });
    },
  };
}
