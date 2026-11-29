/**
 * 高赞猜猜猜本轮进度（P1）：离开页面后再次进入可继续上次挑战，也可重新开始。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PanelRoute } from '../../src/shared/pet/animation';

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-highvote-resume-'));
  env.KANSHAN_MOCK_SCENARIO = 'default';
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

async function closePanel(app: ElectronApplication): Promise<void> {
  const panel = app.windows().find((p) => p.url().includes('panel.html') && !p.isClosed());
  if (!panel) throw new Error('panel window not found');
  await panel.getByRole('button', { name: '关闭面板' }).click().catch(() => undefined);
  await expect.poll(() => app.windows().every((p) => !p.url().includes('panel.html') || p.isClosed())).toBe(true);
}

async function answerOne(panel: Page): Promise<void> {
  await expect(panel.getByRole('button', { name: '选 A' })).toBeVisible({ timeout: 10_000 });
  await panel.getByRole('button', { name: '选 A' }).click();
  await expect(panel.getByRole('button', { name: /下一题/ })).toBeVisible();
  await panel.getByRole('button', { name: /下一题/ }).click();
}

test('高赞猜猜猜离开后可继续上次挑战，也可重新开始', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    let panel = await openPanel(app, 'high-vote');
    await answerOne(panel);
    await answerOne(panel);
    await expect(panel.getByText('第 3 / 10 题')).toBeVisible();

    await closePanel(app);

    panel = await openPanel(app, 'high-vote');
    await expect(panel.getByText('上次挑战还没结束')).toBeVisible();
    await expect(panel.getByRole('button', { name: '继续上次挑战' })).toBeVisible();
    await expect(panel.getByRole('button', { name: '重新开始' })).toBeVisible();
    await panel.getByRole('button', { name: '继续上次挑战' }).click();
    await expect(panel.getByText('第 3 / 10 题')).toBeVisible();
    await expect(panel.locator('.hv-dot--right, .hv-dot--wrong')).toHaveCount(2);

    await closePanel(app);

    panel = await openPanel(app, 'high-vote');
    await expect(panel.getByText('上次挑战还没结束')).toBeVisible();
    await panel.getByRole('button', { name: '重新开始' }).click();
    await expect(panel.getByText('第 1 / 10 题')).toBeVisible();
    await expect(panel.locator('.hv-dot--right, .hv-dot--wrong')).toHaveCount(0);

    await closePanel(app);

    panel = await openPanel(app, 'high-vote');
    await expect(panel.getByRole('button', { name: '选 A' })).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByText('第 1 / 10 题')).toBeVisible();
    await expect(panel.getByText('上次挑战还没结束')).toHaveCount(0);
  } finally {
    await app.close();
  }
});