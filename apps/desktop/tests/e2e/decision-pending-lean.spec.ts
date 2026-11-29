/**
 * 帮我拿主意（P1）：
 * - 分析进行中带入的新问题独立保存，当前任务结束后仍可继续；点“返回/换个问题”不丢。
 * - 多个分歧的“记下我的倾向”各自保存，关闭重开后仍然保留（在折叠的「观点与分歧」里）。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-decision-pending-'));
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

async function panelOf(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes('panel.html') && !p.isClosed());
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('panel window not found');
}

test('分析中的新问题不丢，多个分歧的选择各自保留', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    const pet = await petOf(app);
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'decision' }));
    let panel = await panelOf(app);

    await panel.getByLabel('你的问题').fill('要不要接受这份外派工作');
    await panel.getByRole('button', { name: '下一步：看检索计划' }).click();
    await expect(panel.getByLabel('检索角度 1')).toBeVisible({ timeout: 10_000 });
    await panel.getByRole('button', { name: '开始分析' }).click();
    await expect(panel.getByText('取消分析')).toBeVisible({ timeout: 10_000 });

    // 分析进行中，从桌宠带入一个新问题。
    await pet.evaluate(() =>
      window.kanshan.pet.openPanel({
        route: 'decision',
        prefill: { text: '分析中的第二个问题', originalLength: 9, exceedsLimit: false },
      }),
    );
    await expect(panel.getByText('还有一个分析在进行中，先看完它；新的问题已经帮你记下了。')).toBeVisible();
    await expect(panel.getByText('刚才的问题已经记下：分析中的第二个问题')).toBeVisible();
    await expect(panel.getByRole('button', { name: '当前分析完成后可继续' })).toBeDisabled();

    await expect(panel.getByText('看山总结')).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByRole('button', { name: '分析刚才的问题' })).toBeEnabled();

    // 两个分歧各选一个：不能互相覆盖。
    await panel.getByRole('button', { name: /观点与分歧/ }).click();
    const groups = panel.locator('.dis-group');
    await expect(groups).toHaveCount(2);
    const g0 = groups.nth(0);
    const g1 = groups.nth(1);
    await g0.getByRole('button', { name: '更像 A', exact: true }).click();
    await g1.getByRole('button', { name: '更像 B', exact: true }).click();
    await expect(g0.getByRole('button', { name: '更像 A', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(g1.getByRole('button', { name: '更像 B', exact: true })).toHaveAttribute('aria-pressed', 'true');

    // 关闭重开：两处选择都应保留。
    await panel.getByRole('button', { name: '关闭面板' }).click().catch(() => undefined);
    await expect.poll(() => app.windows().every((p) => !p.url().includes('panel.html') || p.isClosed())).toBe(true);
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'decision' }));
    panel = await panelOf(app);
    await expect(panel.getByText('看山总结')).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByText('刚才的问题已经记下：分析中的第二个问题')).toBeVisible();
    await panel.getByRole('button', { name: /观点与分歧/ }).click();
    const groups2 = panel.locator('.dis-group');
    await expect(groups2).toHaveCount(2);
    await expect(groups2.nth(0).getByRole('button', { name: '更像 A', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(groups2.nth(1).getByRole('button', { name: '更像 B', exact: true })).toHaveAttribute('aria-pressed', 'true');

    // 走“返回/换个问题”路径：输入草稿被清掉，但刚才的问题仍在，可继续分析。
    await panel.getByRole('button', { name: '返回', exact: true }).click();
    await expect(panel.getByLabel('你的问题')).toBeVisible();
    await expect(panel.getByText('刚才的问题已经记下：分析中的第二个问题')).toBeVisible();
    await panel.getByRole('button', { name: '分析刚才的问题' }).click();
    await expect(panel.getByLabel('检索角度 1')).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByText('分析中的第二个问题')).toBeVisible();
  } finally {
    await app.close();
  }
});
