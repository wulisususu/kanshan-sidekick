import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DecisionTaskInput } from '../src/core/engines.js';
import { iso } from '../src/core/http.js';
import type { LiveEngines } from '../src/core/services.js';
import type { TaskContext, TaskEngine } from '../src/core/tasks/types.js';
import type { TaskEventType } from '../src/core/types.js';
import { CONTRACTS_DIR } from './helpers.js';

export function contractFixture<T>(path: string): T {
  return JSON.parse(readFileSync(join(CONTRACTS_DIR, 'mock', path), 'utf8')) as T;
}

interface ScriptEvent {
  at: number;
  type: TaskEventType;
  data: unknown;
}

function play<I>(events: ScriptEvent[], timeScale: number, afterEmit?: (index: number, ctx: TaskContext<I>) => void): TaskEngine<I> {
  return async (ctx) => {
    const start = ctx.now();
    for (const [index, step] of events.entries()) {
      const wait = start + step.at * timeScale - ctx.now();
      if (wait > 0 && !(await ctx.sleep(wait))) return;
      if (ctx.signal.aborted) return;
      const data = step.type === 'task.done' ? { ...(step.data as object), finishedAt: iso(ctx.now()) } : step.data;
      ctx.emit(step.type, data as never);
      afterEmit?.(index, ctx);
    }
  };
}

/** 注入事件序列用于测试 HTTP 与 SSE，不调用外部服务。 */
export function scriptedEngines({ ask = 'ask-success', decision = 'decision-evidence-first', timeScale = 0.01 } = {}): LiveEngines {
  const readStream = (name: string) => contractFixture<ScriptEvent[]>(`streams/${name}.json`);
  const askStream = readStream(ask);
  const decisionStream = readStream(decision);
  const deepenStream = readStream('decision-deepen');
  const angles = (question: string) => [
    { angleId: 'a1', query: `${question} 经验` },
    { angleId: 'a2', query: `${question} 风险` },
  ];
  const decisionRun = (ctx: TaskContext<DecisionTaskInput>, events: ScriptEvent[]) => {
    const lastEvidence = events.map((event) => event.type).lastIndexOf('decision.evidence');
    const script = events.map((event) => {
      if (event.type === 'decision.plan') return { ...event, data: { angles: angles(ctx.input.question) } };
      if (event.type !== 'decision.report') return event;
      const { report } = event.data as { report: Record<string, unknown> };
      return { ...event, data: { report: { ...report, query: ctx.input.question, depth: ctx.input.depth } } };
    });
    return play<DecisionTaskInput>(script, timeScale, (index) => {
      if (index === lastEvidence) ctx.markEvidenceComplete();
    })(ctx);
  };

  return {
    ask: { run: (ctx) => play(askStream, timeScale)(ctx) },
    decision: {
      plan: async ({ question }) => angles(question),
      run: (ctx) => decisionRun(ctx, decisionStream),
      deepen: (ctx) => decisionRun(ctx, deepenStream),
    },
  };
}
