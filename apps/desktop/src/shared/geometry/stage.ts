/**
 * 「谢邀·入戏」水彩小岛窗口的几何（V3.0 需求书 1.2）。纯函数，主进程与单测共用。
 *
 * - 默认以"桌面微缩盆景"比例打开：约占工作区 1/5~1/4（1080p 下约 760×520），挨着桌宠所在的一侧；
 * - 最小 460×340（再小水彩小岛就看不清了），最大不超过工作区；
 * - 记住上次的位置与大小：换了显示器 / 分辨率后先把记住的矩形收进当前工作区，不让窗口落到屏幕外；
 * - 「展开大窗」：工作区约 86%，居中；「缩回小窗」回到展开前的矩形。
 */
import type { Rect, Size } from './panel';

export const STAGE_MIN: Size = { width: 460, height: 340 };
export const STAGE_DEFAULT: Size = { width: 760, height: 520 };
/** 展开大窗占工作区的比例。 */
export const STAGE_EXPAND = 0.86;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 大小约束：不小于最小值、不大于工作区（工作区本身比最小值还小时以工作区为准）。 */
export function clampStageSize(size: Size, workArea: Rect): Size {
  const maxW = Math.max(1, workArea.width), maxH = Math.max(1, workArea.height);
  return {
    width: Math.round(clamp(size.width, Math.min(STAGE_MIN.width, maxW), maxW)),
    height: Math.round(clamp(size.height, Math.min(STAGE_MIN.height, maxH), maxH)),
  };
}

/** 把矩形整体收进工作区（先约束大小，再平移进来）。 */
export function clampStageBounds(r: Rect, workArea: Rect): Rect {
  const s = clampStageSize(r, workArea);
  return {
    x: Math.round(clamp(r.x, workArea.x, workArea.x + workArea.width - s.width)),
    y: Math.round(clamp(r.y, workArea.y, workArea.y + workArea.height - s.height)),
    ...s,
  };
}

/**
 * 首次打开的位置：默认大小按工作区缩放（约占 1/5~1/4 的面积），放在桌宠旁边、不压住桌宠；
 * 旁边放不下就居中。pet = 桌宠角色方框的屏幕矩形（可为空）。
 */
export function defaultStageBounds(workArea: Rect, pet: Rect | null): Rect {
  const k = clamp(Math.sqrt((workArea.width * workArea.height) / (1920 * 1040)), 0.75, 1.35);
  const size = clampStageSize({ width: STAGE_DEFAULT.width * k, height: STAGE_DEFAULT.height * k }, workArea);
  const gap = 16;
  let x = workArea.x + (workArea.width - size.width) / 2;
  let y = workArea.y + (workArea.height - size.height) / 2;
  if (pet) {
    const leftRoom = pet.x - workArea.x - gap;
    const rightRoom = workArea.x + workArea.width - (pet.x + pet.width) - gap;
    if (leftRoom >= size.width) x = pet.x - gap - size.width;
    else if (rightRoom >= size.width) x = pet.x + pet.width + gap;
    // 竖直方向：窗口底边和桌宠底边对齐（桌宠通常在屏幕下方）
    if (leftRoom >= size.width || rightRoom >= size.width) y = pet.y + pet.height - size.height;
  }
  return clampStageBounds({ x, y, ...size }, workArea);
}

/** 记住的矩形还能不能用：大小合法、至少有一块落在工作区里（否则回退默认）。 */
export function restoreStageBounds(saved: Rect | null, workArea: Rect, pet: Rect | null): Rect {
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite) || saved.width <= 0 || saved.height <= 0) {
    return defaultStageBounds(workArea, pet);
  }
  const overlapW = Math.min(saved.x + saved.width, workArea.x + workArea.width) - Math.max(saved.x, workArea.x);
  const overlapH = Math.min(saved.y + saved.height, workArea.y + workArea.height) - Math.max(saved.y, workArea.y);
  if (overlapW < 80 || overlapH < 60) return defaultStageBounds(workArea, pet);
  return clampStageBounds(saved, workArea);
}

/** 展开大窗：工作区约 86%，居中。 */
export function expandedStageBounds(workArea: Rect): Rect {
  const size = clampStageSize({ width: workArea.width * STAGE_EXPAND, height: workArea.height * STAGE_EXPAND }, workArea);
  return clampStageBounds({ x: workArea.x + (workArea.width - size.width) / 2, y: workArea.y + (workArea.height - size.height) / 2, ...size }, workArea);
}
