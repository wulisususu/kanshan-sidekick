import type { DesktopBridge } from '../../../shared/ipc';

declare global {
  interface Window {
    kanshan: DesktopBridge;
  }
}

/** preload 暴露的唯一桌面能力入口。 */
export const bridge: DesktopBridge = window.kanshan;
