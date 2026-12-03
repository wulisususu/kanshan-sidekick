/** 随手问当前会话标记：只存 conversationId 与开始时间，用于面板重开后按会话找回。 */
export const QA_CONV_KEY = 'kanshan.qa.conversation';

export interface QaConvMarker {
  conversationId: string | null;
  startedAt: string;
}

export function readQaMarker(): QaConvMarker {
  try {
    const m = JSON.parse(localStorage.getItem(QA_CONV_KEY) ?? 'null') as QaConvMarker | null;
    // 旧客户端的本地示例会话使用顺序编号，服务端会话使用随机 ID。
    if (m && typeof m.startedAt === 'string' && !/^conv_\d{1,10}$/.test(m.conversationId ?? '')) return m;
  } catch {
    /* 读不到就开新会话 */
  }
  return { conversationId: null, startedAt: new Date(0).toISOString() };
}

export function writeQaMarker(m: QaConvMarker): void {
  try {
    localStorage.setItem(QA_CONV_KEY, JSON.stringify(m));
  } catch {
    /* 本机偏好写入失败不影响使用 */
  }
}

export function clearQaMarker(): boolean {
  try {
    localStorage.removeItem(QA_CONV_KEY);
    return true;
  } catch {
    return false;
  }
}
