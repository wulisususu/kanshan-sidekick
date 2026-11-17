/**
 * 桌宠套装：classic = 官方刘看山动作素材（不入库）；aurora = 极光套装（assets/aurora，验收中）。
 * 主进程按套装各自找齐 6 个动作才算可用；渲染进程只拿到 kanshan://asset/<套装>/<动作>，拿不到本机路径。
 */
import type { PetAction } from './animation';

export type Outfit = 'classic' | 'aurora';
export const OUTFITS: readonly Outfit[] = ['classic', 'aurora'];

export const isOutfit = (v: unknown): v is Outfit => v === 'classic' || v === 'aurora';

/** 选中的套装缺素材时退回经典；两套都不全时返回 null（显示占位图）。 */
export function effectiveOutfit(pref: Outfit, available: readonly Outfit[]): Outfit | null {
  if (available.includes(pref)) return pref;
  if (available.includes('classic')) return 'classic';
  return available[0] ?? null;
}

export const assetUrl = (action: PetAction, outfit: Outfit): string => `kanshan://asset/${outfit}/${action}`;

/** 解析 kanshan://asset/<套装>/<动作>；格式不对返回 null。 */
export function parseAssetPath(hostname: string, pathname: string, actions: readonly PetAction[]): { outfit: Outfit; action: PetAction } | null {
  if (hostname !== 'asset') return null;
  const m = /^\/([a-z]+)\/([a-z]+)$/.exec(pathname);
  if (!m || !isOutfit(m[1]) || !(actions as readonly string[]).includes(m[2])) return null;
  return { outfit: m[1], action: m[2] as PetAction };
}
