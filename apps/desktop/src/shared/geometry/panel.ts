/**
 * 面板定位与尺寸（INTERACTION_MAP 1、1.1）。纯函数，单位为 DIP（CSS px）。
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export const PANEL_PREFERRED: Size = { width: 420, height: 640 };
export const PANEL_MIN: Size = { width: 380, height: 480 };
export const PANEL_MAX: Size = { width: 560, height: 880 };
export const PANEL_MARGIN = 12;

export interface PanelPlacementInput {
  workArea: Rect;
  pet: Rect;
  /** 用户上次调整过的尺寸；没有则用首选尺寸。 */
  saved?: Size | null;
}

export interface PanelPlacement {
  bounds: Rect;
  min: Size;
  max: Size;
  side: 'left' | 'right' | 'center';
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** 工作区不足时，最小值让位于工作区（1.1）。 */
export function panelLimits(workArea: Rect): { min: Size; max: Size } {
  const availW = Math.max(0, workArea.width - 2 * PANEL_MARGIN);
  const availH = Math.max(0, workArea.height - 2 * PANEL_MARGIN);
  return {
    min: { width: Math.min(PANEL_MIN.width, availW), height: Math.min(PANEL_MIN.height, availH) },
    max: { width: Math.min(PANEL_MAX.width, availW), height: Math.min(PANEL_MAX.height, availH) },
  };
}

export function placePanel({ workArea, pet, saved }: PanelPlacementInput): PanelPlacement {
  const { min, max } = panelLimits(workArea);
  const want = saved ?? PANEL_PREFERRED;
  const width = clamp(want.width, min.width, max.width);
  const height = clamp(want.height, min.height, max.height);

  const waLeft = workArea.x + PANEL_MARGIN;
  const waRight = workArea.x + workArea.width - PANEL_MARGIN;
  const waTop = workArea.y + PANEL_MARGIN;
  const waBottom = workArea.y + workArea.height - PANEL_MARGIN;

  const spaceLeft = pet.x - PANEL_MARGIN - waLeft;
  const spaceRight = waRight - (pet.x + pet.width + PANEL_MARGIN);

  let side: PanelPlacement['side'];
  let x: number;
  if (spaceLeft >= width || spaceRight >= width) {
    side = spaceLeft >= spaceRight ? 'left' : 'right';
    x = side === 'left' ? pet.x - PANEL_MARGIN - width : pet.x + pet.width + PANEL_MARGIN;
  } else {
    side = 'center';
    x = workArea.x + (workArea.width - width) / 2;
  }

  // 底边与角色底部对齐；靠顶部时由夹取把面板推回工作区
  let y = side === 'center' ? workArea.y + (workArea.height - height) / 2 : pet.y + pet.height - height;
  x = clamp(x, waLeft, waRight - width);
  y = clamp(y, waTop, waBottom - height);

  return { bounds: { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }, min, max, side };
}

/** 把任意矩形收回工作区（拖动松手、显示器变化时）。 */
export function clampIntoWorkArea(rect: Rect, workArea: Rect): Rect {
  const width = Math.min(rect.width, workArea.width);
  const height = Math.min(rect.height, workArea.height);
  return {
    x: Math.round(clamp(rect.x, workArea.x, workArea.x + workArea.width - width)),
    y: Math.round(clamp(rect.y, workArea.y, workArea.y + workArea.height - height)),
    width,
    height,
  };
}

export const rectContains = (outer: Rect, x: number, y: number): boolean =>
  x >= outer.x && y >= outer.y && x < outer.x + outer.width && y < outer.y + outer.height;
