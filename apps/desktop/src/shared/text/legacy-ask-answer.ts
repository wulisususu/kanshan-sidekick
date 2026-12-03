/** 旧版内置问答以这个标记开头。只检查答案正文，提问和引用原文仍按原样处理。 */
export function isLegacyAskAnswer(text: unknown): boolean {
  return typeof text === 'string' && /^\s*(?:\[示意\]|［示意］)/u.test(text);
}
