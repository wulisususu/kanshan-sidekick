/**
 * “帮我拿主意”页面打开之后才到的任务（评审回归）：重启恢复的任务要先续期会话、再查快照，常常比页面晚到；
 * 打开页面时只检查一次就会错过它，用户以为没有任务在进行、或者以为之前的结果没有恢复。
 *
 * 页面在任务列表每次变化时调用。目标的优先顺序：
 *   1. 入口指定的任务（已经到了）；
 *   2. 正在进行的决策任务；
 *   3. 重启恢复、在应用关闭期间已经结束的决策任务（最近更新的那个）。
 * 用户还没动过页面 → 直接切过去；已经在输入或看计划 → 不打断，进行中或恢复的任务给一个“去看看”的提示
 * （入口指定、已经结束的普通任务不提示）。
 * dismissed：本次进入页面后用户关掉过提示或刚从里面退出来的任务；seen：用户已经看过或关掉过的任务
 * （跨多次进入页面），恢复 / 进行中的任务看过一次就不再自动切过去。
 */
import { isTerminal } from '../api/types';
import type { TaskView } from '../task/model';

export type LateTaskAction = { kind: 'switch'; taskId: string } | { kind: 'offer'; taskId: string } | null;

export function lateDecisionTask(
  tasks: Record<string, TaskView>,
  o: { intentTaskId: string | null; pristine: boolean; dismissed: ReadonlySet<string>; seen: ReadonlySet<string> },
): LateTaskAction {
  const wanted = o.intentTaskId && tasks[o.intentTaskId]?.kind === 'decision' && !o.dismissed.has(o.intentTaskId) ? o.intentTaskId : null;
  const open = Object.values(tasks).filter((t) => t.kind === 'decision' && !o.dismissed.has(t.taskId) && !o.seen.has(t.taskId));
  const running = open.find((t) => !isTerminal(t.status));
  const restored = open.filter((t) => t.restored && isTerminal(t.status)).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  const target = wanted ?? running?.taskId ?? restored?.taskId ?? null;
  if (!target) return null;
  if (o.pristine) return { kind: 'switch', taskId: target };
  const t = tasks[target]!;
  return !isTerminal(t.status) || t.restored ? { kind: 'offer', taskId: target } : null;
}
