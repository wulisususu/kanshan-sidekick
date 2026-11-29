/**
 * 随手问来源卡（P1）：默认展示 3 条，展开全部/收起，并展示作者概况。
 */
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-sources-'));
  env.KANSHAN_MOCK_SCENARIO = 'ask-many-sources';
  env.KANSHAN_API_MODE = 'mock'; // 测试不连服务器、不消耗真实额度
  return env;
}

test('来源超过三条时可展开全部与收起，并标注作者概况', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    let pet: Page | undefined;
    for (let i = 0; i < 100; i++) {
      pet = app.windows().find((p) => p.url().includes('pet.html'));
      if (pet) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!pet) throw new Error('pet window not found');
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
    let panel: Page | undefined;
    for (let i = 0; i < 100; i++) {
      panel = app.windows().find((p) => p.url().includes('panel.html') && !p.isClosed());
      if (panel) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!panel) throw new Error('panel window not found');

    await panel.getByLabel('输入问题').fill('来源展开测试问题');
    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.getByRole('button', { name: '停止生成' })).toBeVisible({ timeout: 10_000 });
    await panel.getByRole('button', { name: '跳过动画' }).click().catch(() => undefined);
    await expect(panel.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 30_000 });

    await expect(panel.getByText('知乎来源 · 5 条', { exact: true })).toBeVisible();
    await expect(panel.getByText('参考了 3 位知友的回答，另有 1 条匿名回答', { exact: true })).toBeVisible();
    await expect(panel.getByText('观点可能不同', { exact: true })).toBeVisible();
    const cards = panel.locator('article.card');
    await expect(cards).toHaveCount(3);
    await expect(panel.getByText('［示意］RAG 上线后的监控指标', { exact: true })).toHaveCount(0);

    const expand = panel.getByRole('button', { name: '展开全部 5 条', exact: true });
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expand.click();
    await expect(cards).toHaveCount(5);
    await expect(panel.getByText('［示意］RAG 上线后的监控指标', { exact: true })).toBeVisible();
    const collapse = panel.getByRole('button', { name: '收起', exact: true });
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await collapse.click();
    await expect(cards).toHaveCount(3);
    await expect(panel.getByText('［示意］RAG 上线后的监控指标', { exact: true })).toHaveCount(0);
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
  } finally {
    await app.close();
  }
});