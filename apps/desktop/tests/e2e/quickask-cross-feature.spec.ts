/**
 * 跨功能提问（P0）：从其他功能（帮我拿主意报告页的「继续追问」）进入随手问是新话题，不能继承随手问旧会话。
 * 看山报详情页按排版稿 ① 只保留「看懂大家在聊什么 / 在知乎打开原文」，不再直达随手问。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-cross-feature-'));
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

const marker = (panel: Page) => panel.evaluate(() => (JSON.parse(localStorage.getItem('kanshan.qa.conversation') ?? 'null') as { conversationId?: string | null } | null)?.conversationId ?? null);

test('从帮我拿主意「继续追问」进入随手问的问题使用独立会话', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    const pet = await petOf(app);
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
    const panel = await panelOf(app);

    const qa = '杭州就业机会';
    await panel.getByLabel('输入问题').fill(qa);
    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.getByRole('button', { name: '停止生成' })).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 30_000 });
    const convA = await marker(panel);
    expect(convA).toBeTruthy();

    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'decision' }));
    await panel.getByLabel('你的问题').fill('毕业后第一份工作，去大厂还是去创业公司？');
    await panel.getByRole('button', { name: /看检索计划/ }).click();
    await panel.getByRole('button', { name: '开始分析' }).click({ timeout: 10_000 });
    await expect(panel.getByText('看山总结')).toBeVisible({ timeout: 30_000 });
    await panel.getByRole('button', { name: '继续追问' }).click();

    const input = panel.getByLabel('输入问题');
    await expect(input).toBeVisible({ timeout: 10_000 });
    // 话题不再硬塞进输入框：输入区上方是「接续自 ·《…》」小条，可点 × 清除；发送时才接到问题前面
    await expect(input).toHaveValue('');
    await expect(panel.locator('.ask-ctx')).toContainText('接续自 ·《毕业后第一份工作');
    await input.fill('那如果先去创业公司呢？');
    const qb = '关于“毕业后第一份工作，去大厂还是去创业公司？”：那如果先去创业公司呢？';
    // 新话题页面不应显示旧会话 A 的问答
    await expect(panel.getByText(qa, { exact: true })).toHaveCount(0);

    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.getByRole('button', { name: '停止生成' })).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByRole('button', { name: '发送' })).toBeVisible({ timeout: 30_000 });
    const convB = await marker(panel);
    expect(convB).toBeTruthy();
    expect(convB).not.toBe(convA);
    // 话题已经接进这段对话，小条随之消失
    await expect(panel.locator('.ask-ctx')).toHaveCount(0);

    const tasks = await panel.evaluate(() => window.kanshan.tasks.list());
    expect(tasks.find((t) => t.question === qa)?.conversationId).toBe(convA);
    expect(tasks.find((t) => t.question === qb)?.conversationId).toBe(convB);

    await panel.getByRole('button', { name: '最近', exact: true }).click();
    await expect(panel.locator('.hist-item')).toHaveCount(2);
    const titles = await panel.locator('.hist-item__title').allTextContents();
    expect(titles.some((t) => t.includes(qa))).toBe(true);
    expect(titles.some((t) => t.includes(qb.slice(0, 8)))).toBe(true);
  } finally {
    await app.close();
  }
});