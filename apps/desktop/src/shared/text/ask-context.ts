/**
 * 随手问「接续自」：从报告页点「继续追问」带进来的话题不再硬塞进输入框，而是显示成输入区上方的小条，
 * 发送时才把问题接在话题后面，让直答知道在问哪件事。纯函数，渲染进程和单测共用。
 */
import { TEXT_LIMIT } from './limit';

/** 小条和问题前缀里话题最多保留多少字（按字符，不按 UTF-16 单元）。 */
export const ASK_CONTEXT_TITLE_MAX = 40;

export function clipContextTitle(title: string): string {
  const chars = Array.from(title.trim().replace(/\s+/g, ' '));
  return chars.length > ASK_CONTEXT_TITLE_MAX ? `${chars.slice(0, ASK_CONTEXT_TITLE_MAX).join('')}…` : chars.join('');
}

/** 「关于“话题”：问题」；没有话题时原样返回。整句超过上限时只截话题，不截用户自己写的问题。 */
export function withAskContext(question: string, title: string | null | undefined): string {
  const q = question.trim();
  const t = title ? clipContextTitle(title) : '';
  if (!t || !q) return q;
  const full = `关于“${t}”：${q}`;
  if (Array.from(full).length <= TEXT_LIMIT) return full;
  const room = TEXT_LIMIT - Array.from(q).length - 6;
  return room > 4 ? `关于“${Array.from(t).slice(0, room - 1).join('')}…”：${q}` : q;
}
