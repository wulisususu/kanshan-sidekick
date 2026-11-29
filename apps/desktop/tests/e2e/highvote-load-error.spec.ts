/**
 * 高赞题包加载（P1）：网络/服务失败且无缓存要显示可重试错误；真正空题包才显示“今天还没有题包”。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function launchEnv(scenario: string): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-packed-load-'));
  env.KANSHAN_MOCK_SCENARIO = scenario;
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

async function panelOf(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes('panel.html') && !p.isClosed());
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('panel window not found');
}

test('题包加载失败且无缓存时显示错误与重试，重试后能开始', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv('game-unavailable') });
  try {
    const pet = await petOf(app);
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'high-vote' }));
    const panel = await panelOf(app);
    await expect(panel.getByText('题包没取到')).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByText(/本机也没有缓存题包/)).toBeVisible();
    await expect(panel.getByText('今天还没有题包')).toHaveCount(0);
    await panel.evaluate(() => window.kanshan.app.setMockScenario('default'));
    await panel.getByRole('button', { name: '重试' }).click();
    await expect(panel.getByRole('button', { name: '选 A' })).toBeVisible({ timeout: 10_000 });
  } finally {
    await app.close();
  }
});

test('真正空题包仍显示“今天还没有题包”，不冒充网络错误', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv('game-empty') });
  try {
    const pet = await petOf(app);
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'high-vote' }));
    const panel = await panelOf(app);
    await expect(panel.getByText('今天还没有题包')).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByText('题包没取到')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '重试' })).toHaveCount(0);
  } finally {
    await app.close();
  }
});