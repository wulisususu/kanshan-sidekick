/**
 * 桌宠窗口几何（主进程与渲染进程共用）。
 *
 * 为什么单独抽出来：展开菜单时窗口会向左/向上长（PET_W + EXP_EXTRA_W、PET_H + EXP_EXTRA_H），
 * 如果渲染进程用 left/top 定位角色，窗口挪位的那一帧角色还按旧值画，
 * 屏幕上会先闪到左边 240px 再弹回来（实测 1–2 帧）。改用「右边/下边距离」定位后，
 * 这两个距离只由折叠尺寸决定，窗口变宽变高时浏览器自己重排，不依赖主进程推送的 IPC。
 */
export const PET_W = 280;
export const PET_H = 300;
export const EXP_EXTRA_W = 240;
export const EXP_EXTRA_H = 40;
export const BOX = 160;
export const BOX_X = (PET_W - BOX) / 2;
export const BOX_Y = PET_H - BOX - 12;

/** 角色方框到窗口右边、下边的距离（窗口向左/上长时保持不变）。 */
export const PET_RIGHT_INSET = PET_W - BOX_X - BOX;
export const PET_BOTTOM_INSET = PET_H - BOX_Y - BOX;

/** 快捷菜单：与角色之间的间距、菜单宽度。 */
export const MENU_GAP = 12;
export const MENU_W = 240;
/** 菜单贴住角色底边；菜单到窗口右边/左边的距离同样是常量。 */
export const MENU_INSET = PET_RIGHT_INSET + BOX + MENU_GAP;
