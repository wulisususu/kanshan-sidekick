/**
 * 随手问会话历史（P1）e2e：终态问答跨重启落盘、最近记录抽屉找回、继续追问、切换与删除。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PanelRoute } from '../../src/shared/pet/animation';
import { SECURE_STORAGE_SKIP_REASON, secureStorageReady } from './secure-storage';

function launchEnv(userData: string): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = userData;
  env.KANSHAN_MOCK_SCENARIO = 'default';
  env.KANSHAN_API_MODE = 'mock'; // 测试不连服务器、不消耗真实额度
  return env;
}

async function launch(userData: string): Promise<ElectronApplication> {
  return electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv(userData) });
}

async function closeApp(app: ElectronApplication): Promise<void> {
  const proc = app.process();
  await app.close();
  if (proc.exitCode !== null) return;
  await Promise.race([
    new Promise<void>((resolve) => proc.once('exit', () => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 3000)),
  ]);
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

async function ask(panel: Page, question: string, first = false): Promise<void> {
  await panel.getByLabel(first ? '输入问题' : '继续追问').fill(question);
  await panel.getByRole('button', { name: '发送' }).click();
  await expect(panel.getByRole('button', { name: '停止生成' })).toBeVisible({ timeout: 10_000 });
  await panel.getByRole('button', { name: '跳过动画' }).click().catch(() => undefined);
  await expect(panel.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText(question, { exact: true }).first()).toBeVisible();
}

const historyButton = (panel: Page) => panel.getByRole('button', { name: '最近', exact: true });
const drawer = (panel: Page) => panel.getByRole('dialog', { name: '最近记录' });
const openItem = (panel: Page, title: string) => panel.getByRole('button', { name: `打开对话：${title}`, exact: true });
const deleteItem = (panel: Page, title: string) => panel.getByRole('button', { name: `删除对话：${title}`, exact: true });

test('随手问历史跨重启找回、继续追问、切换和删除', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'kanshan-history-'));
  const q1 = '毕业后去大厂还是创业公司';
  const q2 = '那如果先去创业公司呢';
  const q3 = '怎么判断一家公司值不值得去';
  const q4 = '换城市工作要注意什么';

  let app = await launch(userData);
  try {
    test.skip(!(await secureStorageReady(app)), SECURE_STORAGE_SKIP_REASON);
    let panel = await openPanel(app, 'quick-ask');
    await ask(panel, q1, true);
    await expect(panel.getByRole('button', { name: /展开原文/ })).toBeVisible();
  } finally {
    await closeApp(app);
  }

  app = await launch(userData);
  try {
    let panel = await openPanel(app, 'quick-ask');

    // 重启后 marker 仍指向旧会话，历史任务从 qa-history.bin 合并进 tasks
    await expect(panel.getByText(q1, { exact: true }).first()).toBeVisible();
    await expect(panel.locator('.answer').first()).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByRole('button', { name: /展开原文/ }).first()).toBeVisible();

    await historyButton(panel).click();
    await expect(drawer(panel)).toBeVisible();
    await expect(panel.locator('.hist-item')).toHaveCount(1);
    await expect(panel.locator('.hist-item--current')).toContainText(q1);
    await expect(panel.locator('.hist-item__meta')).toContainText('1 轮');
    await openItem(panel, q1).click();
    await expect(drawer(panel)).toBeHidden();
    await expect(panel.locator('.q-bubble')).toHaveCount(1);

    // 继续追问：同一 conversationId，历史从 1 轮变 2 轮
    await ask(panel, q2);
    await expect(panel.locator('.q-bubble')).toHaveCount(2);
    await historyButton(panel).click();
    await expect(panel.locator('.hist-item')).toHaveCount(1);
    await expect(panel.locator('.hist-item__meta')).toContainText('2 轮');
    await panel.getByRole('button', { name: '关闭最近记录' }).click();

    // 新问题 → 第二段会话，两段互相独立
    await panel.getByRole('button', { name: '新问题' }).click();
    await ask(panel, q3, true);
    await expect(panel.locator('.q-bubble')).toHaveCount(1);
    await historyButton(panel).click();
    await expect(panel.locator('.hist-item')).toHaveCount(2);
    await expect(panel.locator('.hist-item__title')).toHaveText([q3, q1]);

    // 切回第一段
    await openItem(panel, q1).click();
    await expect(drawer(panel)).toBeHidden();
    await expect(panel.locator('.q-bubble')).toHaveCount(2);
    await expect(panel.getByText(q2, { exact: true })).toBeVisible();

    // 删除非当前会话：先取消确认，记录仍在；确认后 q3 消失，当前 q1 不受影响
    await historyButton(panel).click();
    await deleteItem(panel, q3).click();
    const deleteDialog = panel.getByRole('alertdialog', { name: '删除这段对话？' });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(deleteDialog).toBeHidden();
    await expect(deleteItem(panel, q3)).toBeVisible();
    await deleteItem(panel, q3).click();
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: '删除', exact: true }).click();
    await expect(deleteItem(panel, q3)).toHaveCount(0);
    await expect(panel.locator('.hist-item')).toHaveCount(1);
    await expect(panel.locator('.hist-item--current')).toContainText(q1);
    await panel.getByRole('button', { name: '关闭最近记录' }).click();
    await expect(panel.locator('.q-bubble')).toHaveCount(2);

    // 删除当前会话：抽屉空态，turns 清空
    await historyButton(panel).click();
    await deleteItem(panel, q1).click();
    await expect(panel.getByRole('alertdialog', { name: '删除这段对话？' })).toBeVisible();
    await panel.getByRole('alertdialog', { name: '删除这段对话？' }).getByRole('button', { name: '删除', exact: true }).click();
    await expect(panel.getByText('还没有历史对话')).toBeVisible();
    await panel.getByRole('button', { name: '关闭最近记录' }).click();
    await expect(panel.locator('.q-bubble')).toHaveCount(0);
    await expect(panel.getByLabel('输入问题')).toBeVisible();

    // 再发一问：历史自动续上，且只有这一段
    await ask(panel, q4, true);
    await historyButton(panel).click();
    await expect(panel.locator('.hist-item')).toHaveCount(1);
    await expect(panel.locator('.hist-item__title')).toHaveText([q4]);
    await expect(panel.locator('.hist-item__meta')).toContainText('1 轮');
  } finally {
    await app.close();
  }
});

test('设置 › 隐私可一键清除随手问历史', async () => {
  const app = await launch(mkdtempSync(join(tmpdir(), 'kanshan-history-clear-')));
  try {
    let panel = await openPanel(app, 'quick-ask');
    await ask(panel, '清除前问过的问题', true);
    await panel.getByRole('button', { name: '关闭面板' }).click().catch(() => undefined);
    await expect.poll(() => app.windows().every((p) => !p.url().includes('panel.html') || p.isClosed())).toBe(true);

    panel = await openPanel(app, 'settings');
    await panel.getByRole('button', { name: '隐私与本地数据' }).click();
    await panel.getByRole('button', { name: '清除本地记录…' }).click();
    await panel.getByLabel('随手问历史').check();
    await panel.getByRole('button', { name: '清除 1 项' }).click();
    await panel.getByRole('alertdialog', { name: '清除 1 项本地记录？' }).getByRole('button', { name: '清除', exact: true }).click();
    await expect(panel.getByText('已清除 1 项')).toBeVisible();
    await panel.getByRole('button', { name: '关闭面板' }).click().catch(() => undefined);
    await expect.poll(() => app.windows().every((p) => !p.url().includes('panel.html') || p.isClosed())).toBe(true);

    panel = await openPanel(app, 'quick-ask');
    await historyButton(panel).click();
    await expect(panel.getByText('还没有历史对话')).toBeVisible();
  } finally {
    await app.close();
  }
});
