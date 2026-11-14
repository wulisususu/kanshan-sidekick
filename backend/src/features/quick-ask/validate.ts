/**
 * 随手问请求校验（队友 C）。契约 Schema 已由路由校验（4–2000、字段白名单、枚举）；
 * 这里补充契约文字规则：去首尾空白后再计长度，按字符（码点）计数，而不是 UTF-16 单元。
 */
import { validationError } from '../../core/errors.js';

export const QUESTION_MIN = 4;
export const QUESTION_MAX = 2000;

export function normalizeQuestion(raw: string): string {
  const q = raw.trim();
  const len = Array.from(q).length;
  if (len === 0) throw validationError('question', 'required', '问题不能为空');
  if (len < QUESTION_MIN) throw validationError('question', 'too_short', `问题至少 ${QUESTION_MIN} 个字`);
  if (len > QUESTION_MAX) throw validationError('question', 'too_long', `问题最多 ${QUESTION_MAX} 个字`);
  return q;
}
