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
