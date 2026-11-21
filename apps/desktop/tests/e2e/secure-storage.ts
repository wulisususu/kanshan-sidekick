/**
 * 系统安全存储探测（e2e 共用）。
 *
 * Playwright 的 Electron 启动器会给被测应用追加 `--password-store=basic` 与 `--use-mock-keychain`
 * （playwright-core/lib/server/electron/loader.js）。在 Linux 上这会让 safeStorage 落到 basic_text，
 * 而应用按规范拒绝明文存储（INTERACTION_MAP 13）：看山记得、随手问历史在 Linux e2e 里永远无法落盘。
 * Windows（DPAPI）不受这个开关影响，这些用例在 Windows 上照常执行。
 */
import type { ElectronApplication } from '@playwright/test';

/** 与主进程 cipherAvailable() 同一判定：可加密且不是 Linux basic_text。 */
export async function secureStorageReady(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(({ safeStorage }) => {
    if (!safeStorage.isEncryptionAvailable()) return false;
    return !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text');
  });
}

export const SECURE_STORAGE_SKIP_REASON = '系统安全存储不可用（Linux 下 Playwright 强制 --password-store=basic）；应用拒绝明文落盘，此用例在 Windows 上验证';
