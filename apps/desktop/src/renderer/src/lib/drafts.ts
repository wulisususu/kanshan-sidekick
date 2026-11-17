/**
 * 未提交输入的本地草稿（P1 连续性）：页面只管把文本交给这里，存取细节（防抖、取消、校验）统一收口。
 * 草稿本体在主进程加密存储（drafts.bin）；空内容等同清除，发送 / 明确放弃时调 clearDraft。
 */
import { bridge } from './bridge';

const SAVE_MS = 400;
const timers = new Map<string, number>();

/** 变更后防抖保存。空串与空对象不保存（等同清除），避免留下“空草稿”。 */
export function saveDraft(key: string, content: string): void {
  if (!content.trim() || content === '{}') {
    clearDraft(key);
    return;
  }
  const pending = timers.get(key);
  if (pending) window.clearTimeout(pending);
  timers.set(
    key,
    window.setTimeout(() => {
      timers.delete(key);
      bridge.drafts.set(key, content);
    }, SAVE_MS),
  );
}

/** 立即保存（用于重要的延后问题，避免面板马上关闭时防抖还没落盘）。 */
export function saveDraftNow(key: string, content: string): void {
  const pending = timers.get(key);
  if (pending) {
    window.clearTimeout(pending);
    timers.delete(key);
  }
  if (!content.trim() || content === '{}') {
    clearDraft(key);
    return;
  }
  bridge.drafts.set(key, content);
}

/** 清除草稿。先取消挂起的防抖保存，避免“最后一次输入”在清除后又把草稿写回来。 */
export function clearDraft(key: string): void {
  const pending = timers.get(key);
  if (pending) {
    window.clearTimeout(pending);
    timers.delete(key);
  }
  bridge.drafts.clear(key);
}

/** 读取草稿并做形状校验；没有草稿或数据不合法都返回 null。 */
export async function loadDraft<T>(key: string, guard: (v: unknown) => T | null): Promise<T | null> {
  try {
    const s = await bridge.drafts.get(key);
    if (!s) return null;
    return guard(JSON.parse(s));
  } catch {
    return null;
  }
}
