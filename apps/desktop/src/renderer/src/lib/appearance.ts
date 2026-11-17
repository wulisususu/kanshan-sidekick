/**
 * 外观偏好落到 <html> 上（面板与颠球窗口共用）：data-theme = default | winter；
 * data-motion = on | reduced | off（设置里的“动画：正常 / 少一点 / 关闭”）。
 * 装饰性动效（飘雪、庆祝迸发、依次入场）只在“正常”且系统没有要求减少动态时出现。
 */
import type { Prefs } from '../../../shared/ipc';

export function applyAppearance(prefs: Pick<Prefs, 'theme' | 'animation'>): void {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.dataset.motion = prefs.animation === 'off' ? 'off' : prefs.animation === 'reduced' ? 'reduced' : 'on';
}

export function decorativeMotion(prefs: Pick<Prefs, 'animation'>): boolean {
  if (prefs.animation !== 'normal') return false;
  try {
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return true;
  }
}

/**
 * 装饰动效被谁关掉了：'system' = 系统“减少动态效果”（Windows：设置 › 辅助功能 › 视觉效果 › 动画效果 关闭），
 * 'app' = 应用设置“动画”不是“正常”；null = 没有关闭。只用于提示，不会覆盖系统偏好。
 */
export function motionBlocker(prefs: Pick<Prefs, 'animation'>): 'system' | 'app' | null {
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'system';
  } catch {
    /* 拿不到系统偏好时按未关闭处理 */
  }
  return prefs.animation === 'normal' ? null : 'app';
}
