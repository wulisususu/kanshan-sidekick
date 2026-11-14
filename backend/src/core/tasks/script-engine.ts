/**
 * Mock 引擎：按 contracts/mock/streams/*.json 的时间轴回放事件（at 为相对任务创建的毫秒）。
 * 只在 dataMode=mock 时使用，所有内容都带“示意”标记；task.done 的 finishedAt 在回放时填入实际时间。
 */
import { iso } from '../http.js';
import type { TaskEventType } from '../types.js';
import type { TaskContext, TaskEngine } from './types.js';

export interface ScriptedEvent {
  at: number;
  type: TaskEventType;
  data: unknown;
}

export interface ScriptHooks<I> {
  /** 每个事件发出后同步调用（与 emit 之间没有可被取消打断的间隙）。 */
  afterEmit?(index: number, ctx: TaskContext<I>): void;
}

export function scriptEngine<I>(script: ScriptedEvent[], timeScale: number, hooks: ScriptHooks<I> = {}): TaskEngine<I> {
  return async (ctx) => {
    const start = ctx.now();
    for (const [index, step] of script.entries()) {
      const due = start + step.at * timeScale;
      const wait = due - ctx.now();
      if (wait > 0 && !(await ctx.sleep(wait))) return;
      if (ctx.signal.aborted) return;
      const data = step.type === 'task.done' ? { ...(step.data as object), finishedAt: iso(ctx.now()) } : step.data;
      ctx.emit(step.type, data as never);
      hooks.afterEmit?.(index, ctx);
    }
  };
}
