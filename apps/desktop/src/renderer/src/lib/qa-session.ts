/**
 * 随手问会话的续接规则（纯函数，单测覆盖）：
 * - 服务端追问上下文只保留 24 小时（backend quick-ask/conversations.ts TURN_RETENTION_MS）。隔天再发，带着旧 conversationId
 *   会得到 VALIDATION_ERROR（details: conversationId / not_found，文案「找不到这个会话，请重新提问」）；
 *   这时自动换成新会话、用原问题重发一次（只重发这一次，不会循环），界面只给一条温和提示，不再用红字挡路。
 * - 面板打开时，如果当前会话最近一轮已超过 24 小时，默认给干净的「新问题」空态（旧对话仍在「最近」里可回看）。
 */
import type { ApiErrorBody, ApiResult, AskRequest } from '../../../shared/api/types';
import type { TaskView } from '../../../shared/task/model';

export const CONVERSATION_RETENTION_MS = 24 * 3600_000;
export const EXPIRED_NOTICE = '上一段对话已超过保留时间，已为你另开新对话继续聊';

/** 服务端说「这个会话找不到了」（过期被清理 / 换了会话归属）。 */
export function isExpiredConversation(error: Pick<ApiErrorBody, 'code' | 'message' | 'details'> | null | undefined): boolean {
  if (!error || error.code !== 'VALIDATION_ERROR') return false;
  if (error.details?.some((d) => d.field === 'conversationId' && d.reason === 'not_found')) return true;
  return typeof error.message === 'string' && error.message.includes('找不到这个会话');
}

/**
 * 发送随手问；带着旧会话且服务端说会话已失效时，自动用新会话重发一次。
 * recovered = true 表示这次是在新会话里发出的（调用方据此重置会话标记并给提示）。
 */
export async function askWithRecovery(ask: (req: AskRequest) => Promise<ApiResult<TaskView>>, req: AskRequest): Promise<{ result: ApiResult<TaskView>; recovered: boolean }> {
  const first = await ask(req);
  if (first.ok || req.conversationId === null || !isExpiredConversation(first.error)) return { result: first, recovered: false };
  const second = await ask({ ...req, conversationId: null });
  return { result: second, recovered: true };
}

/** 当前会话最近一轮是否已超过保留期（没有任何轮次时返回 false：交给发送时的自动续接处理）。 */
export function isStaleConversation(tasks: Pick<TaskView, 'conversationId' | 'createdAt' | 'updatedAt'>[], conversationId: string | null, now: number): boolean {
  if (!conversationId) return false;
  let last = 0;
  for (const t of tasks) {
    if (t.conversationId !== conversationId) continue;
    last = Math.max(last, Date.parse(t.updatedAt) || 0, Date.parse(t.createdAt) || 0);
  }
  return last > 0 && now - last > CONVERSATION_RETENTION_MS;
}
