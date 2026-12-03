/**
 * 看山本地收藏的「收藏 / 已收藏」状态（面板内共享）。真实数据在主进程，这里只订阅去重键集合。
 */
import { create } from 'zustand';
import { favKey } from '../../../shared/companion/favorites';
import type { LocalFavDraft } from '../../../shared/companion/types';
import { bridge } from './bridge';

interface LocalFavState {
  keys: Set<string>;
  refresh(): Promise<void>;
}

export const useLocalFavs = create<LocalFavState>((set) => ({
  keys: new Set(),
  async refresh() {
    try {
      set({ keys: new Set(await bridge.favorites.savedKeys()) });
    } catch {
      /* 主进程还没准备好：保持空集合 */
    }
  },
}));

let subscribed = false;
/** 第一次用到时读一次并订阅主进程的变化通知（各窗口里只订阅一次）。 */
export function ensureLocalFavs(): void {
  if (subscribed) return;
  subscribed = true;
  void useLocalFavs.getState().refresh();
  bridge.favorites.onChanged(() => void useLocalFavs.getState().refresh());
}

export const isSaved = (keys: Set<string>, item: { url: string; title: string }) => keys.has(favKey(item));

/** 切换收藏：已收藏就取消，否则收进看山本地收藏。返回切换后的状态（失败返回 null）。 */
export async function toggleLocalFav(draft: LocalFavDraft): Promise<'added' | 'removed' | null> {
  const key = favKey(draft);
  if (useLocalFavs.getState().keys.has(key)) {
    const ok = await bridge.favorites.localRemove(key).catch(() => false);
    await useLocalFavs.getState().refresh();
    return ok ? 'removed' : null;
  }
  const r = await bridge.favorites.localAdd(draft).catch(() => null);
  await useLocalFavs.getState().refresh();
  return r?.ok ? 'added' : null;
}
