/**
 * 输入草稿连续性（P1）e2e：随手问 / 帮我拿主意的输入、记忆表单——
 * 关闭面板重开后草稿恢复；发送或明确放弃后清空。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PanelRoute } from '../../src/shared/pet/animation';
import { SECURE_STORAGE_SKIP_REASON, secureStorageReady } from './secure-storage';

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-drafts-'));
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

test('随手问与帮我拿主意：关面板重开草稿恢复，发送后清空', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    // 随手问：长问题草稿
    const q = '毕业后的第一份工作，到底去大厂做边缘业务，还是去创业公司做核心模块，想听听过来人的看法';
    let panel = await openPanel(app, 'quick-ask');
    await panel.getByLabel('输入问题').fill(q);
    await panel.waitForTimeout(700); // 防抖落盘
    await closePanel(app);
    panel = await openPanel(app, 'quick-ask');
    await expect(panel.getByLabel('输入问题')).toHaveValue(q);

    // 发送成功（mock）→ 草稿清除（回答流式输出时输入框暂时让位给“停止生成”，先跳过动画）
    await panel.getByLabel('输入问题').fill('今天深圳天气怎么样');
    await panel.waitForTimeout(700);
    await panel.getByRole('button', { name: '发送' }).click();
    await panel.getByRole('button', { name: '跳过动画' }).click().catch(() => undefined);
    await expect(panel.getByLabel('继续追问')).toHaveValue('');
    await closePanel(app);
    panel = await openPanel(app, 'quick-ask');
    await expect(panel.getByLabel('继续追问')).toHaveValue('');

    // 帮我拿主意：问题草稿
    await closePanel(app);
    panel = await openPanel(app, 'decision');
    await panel.getByLabel('你的问题').fill('要不要把现在的房子卖掉换学区房');
    await panel.waitForTimeout(700);
    await closePanel(app);
    panel = await openPanel(app, 'decision');
    await expect(panel.getByLabel('你的问题')).toHaveValue('要不要把现在的房子卖掉换学区房');
  } finally {
    await app.close();
  }
});

test('记忆表单：草稿恢复，记下后清空', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    test.skip(!(await secureStorageReady(app)), SECURE_STORAGE_SKIP_REASON);
    let panel = await openPanel(app, 'memory');
    await panel.getByRole('button', { name: '记一条' }).click();
    await panel.getByLabel('主题').fill('当时纠结要不要接那个外派');
    await panel.getByLabel('还在担心什么').fill('外派两年回来岗位还在吗');
    await panel.waitForTimeout(700);
    await closePanel(app);

    // 重开 → 记一条 → 没写完的内容还在
    panel = await openPanel(app, 'memory');
    await panel.getByRole('button', { name: '记一条' }).click();
    await expect(panel.getByLabel('主题')).toHaveValue('当时纠结要不要接那个外派');
    await expect(panel.getByLabel('还在担心什么')).toHaveValue('外派两年回来岗位还在吗');

    // 记下了 → 草稿完成使命
    await panel.getByRole('button', { name: '记住了' }).click();
    await expect(panel.getByRole('button', { name: '记一条' })).toBeVisible();
    await closePanel(app);
    panel = await openPanel(app, 'memory');
    await panel.getByRole('button', { name: '记一条' }).click();
    await expect(panel.getByLabel('主题')).toHaveValue('');
  } finally {
    await app.close();
  }
});

test('系统安全存储不可用时：看山记得只读并说明原因，不写明文', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    test.skip(await secureStorageReady(app), '本机安全存储可用，降级路径不适用');
    const panel = await openPanel(app, 'memory');
    await expect(panel.getByText('这台电脑的系统安全存储不可用，看山不会用明文保存你的记录。', { exact: false })).toBeVisible();
    await expect(panel.getByRole('button', { name: '记一条' })).toBeDisabled();
  } finally {
    await app.close();
  }
});
