/**
 * “帮我拿主意”页面打开之后才到的任务（评审回归）：重启恢复的任务要先续期会话、再查快照，常常比页面晚到；
 * 打开页面时只检查一次就会错过它，用户以为没有任务在进行。
 *
 * 页面在任务列表每次变化时调用：
 *   - 目标：入口指定的任务（已经到了）优先，否则是正在进行的决策任务；
 *   - 用户还没动过页面（输入框空、没生成计划、没从任务页退出来）→ 直接切到该任务；
 *   - 用户已经在输入或看计划 → 不打断；目标还在进行才给一个“去看看”的提示（已结束的不提示）；
 *   - 用户关掉过这个提示 → 不再提示同一个任务。
 */
import { isTerminal } from '../api/types';
import type { TaskView } from '../task/model';

export type LateTaskAction = { kind: 'switch'; taskId: string } | { kind: 'offer'; taskId: string } | null;

export function lateDecisionTask(tasks: Record<string, TaskView>, o: { intentTaskId: string | null; pristine: boolean; dismissed: string | null }): LateTaskAction {
  const wanted = o.intentTaskId && tasks[o.intentTaskId]?.kind === 'decision' ? o.intentTaskId : null;
  const target = wanted ?? Object.values(tasks).find((t) => t.kind === 'decision' && !isTerminal(t.status))?.taskId ?? null;
  if (!target || target === o.dismissed) return null;
  if (o.pristine) return { kind: 'switch', taskId: target };
  return isTerminal(tasks[target]!.status) ? null : { kind: 'offer', taskId: target };
}
