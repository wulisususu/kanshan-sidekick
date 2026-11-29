/**
 * 看山报已读时机（P1）：加载失败、空列表不清除未读；成功看到列表后才标记。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PanelRoute } from '../../src/shared/pet/animation';

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-brief-read-'));
  env.KANSHAN_MOCK_SCENARIO = 'brief-unavailable';
  env.KANSHAN_API_MODE = 'mock'; // 测试不连服务器、不消耗真实额度
  return env;
}

async function petOf(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes('pet.html'));
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('pet window not found');
}

async function openPanel(app: ElectronApplication, route: PanelRoute): Promise<Page> {
  const pet = await petOf(app);
  await pet.evaluate((r) => window.kanshan.pet.openPanel({ route: r }), route);
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes('panel.html') && !p.isClosed());
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('panel window not found');
}

const seenAt = (panel: Page) => panel.evaluate(() => window.kanshan.prefs.get().then((p) => p.briefSeenAt));

test('看山报失败/空列表不清除未读，成功看到列表后才标记已读', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    const pet = await petOf(app);
    const panel = await openPanel(app, 'daily-brief');

    await expect(panel.getByText('今天的看山报还没送到')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => seenAt(panel)).toBeNull();
    await expect(pet.locator('.badge')).toHaveCount(1);

    await panel.evaluate(() => window.kanshan.app.setMockScenario('brief-empty'));
    await panel.getByRole('button', { name: '重试' }).click();
    await expect(panel.getByText('热榜现在是空的')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => seenAt(panel)).toBeNull();
    await expect(pet.locator('.badge')).toHaveCount(1);

    await panel.evaluate(() => window.kanshan.app.setMockScenario('brief-live'));
    await panel.getByRole('button', { name: '刷新' }).click();
    await expect.poll(() => seenAt(panel), { timeout: 15_000 }).not.toBeNull();
    await expect(panel.locator('.list-item').first()).toBeVisible();
    await expect(pet.locator('.badge')).toHaveCount(0);
  } finally {
    await app.close();
  }
});