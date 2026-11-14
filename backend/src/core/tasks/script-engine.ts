/**
 * Mock 引擎：按 contracts/mock/streams/*.json 的时间轴回放事件（at 为相对任务创建的毫秒）。
 * 只在 dataMode=mock 时使用，所有内容都带“示意”标记；task.done 的 finishedAt 在回放时填入实际时间。
 */
import { iso } from '../http.js';
import type { TaskEventType } from '../types.js';
import type { TaskEngine } from './types.js';

export interface ScriptedEvent {
  at: number;
  type: TaskEventType;
  data: unknown;
}

export function scriptEngine<I>(script: ScriptedEvent[], timeScale: number): TaskEngine<I> {
  return async (ctx) => {
    const start = ctx.now();
    for (const step of script) {
      const due = start + step.at * timeScale;
      const wait = due - ctx.now();
      if (wait > 0 && !(await ctx.sleep(wait))) return;
      if (ctx.signal.aborted) return;
      const data = step.type === 'task.done' ? { ...(step.data as object), finishedAt: iso(ctx.now()) } : step.data;
      ctx.emit(step.type, data as never);
    }
  };
}
