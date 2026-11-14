/** 拖放 / 划词文字长度（F0_DECISIONS B7：2000 字上限，不得静默截断）。 */
export const TEXT_LIMIT = 2000;
/** 接口规范 API-06：问题 4–2000 字。 */
export const QUESTION_MIN = 4;

export interface PreparedText {
  /** 将要提交的文字（不超过上限）。 */
  text: string;
  /** 原文字数（按字符计，不按 UTF-16 码元）。 */
  originalLength: number;
  /** 超过上限：预览卡必须写明字数与“只会发送前 2000 字”，经用户确认后才提交。 */
  exceedsLimit: boolean;
}

export const charLength = (s: string): number => Array.from(s).length;

export function prepareText(raw: string): PreparedText | null {
  const trimmed = raw.replace(/\r\n?/g, '\n').trim();
  if (!trimmed) return null;
  const chars = Array.from(trimmed);
  return {
    text: chars.length > TEXT_LIMIT ? chars.slice(0, TEXT_LIMIT).join('') : trimmed,
    originalLength: chars.length,
    exceedsLimit: chars.length > TEXT_LIMIT,
  };
}

export type QuestionCheck = { ok: true; question: string } | { ok: false; reason: 'empty' | 'too-short' | 'too-long' };

export function checkQuestion(raw: string): QuestionCheck {
  const q = raw.trim();
  const n = charLength(q);
  if (n === 0) return { ok: false, reason: 'empty' };
  if (n < QUESTION_MIN) return { ok: false, reason: 'too-short' };
  if (n > TEXT_LIMIT) return { ok: false, reason: 'too-long' };
  return { ok: true, question: q };
}
