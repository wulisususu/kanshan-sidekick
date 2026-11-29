/**
 * 随手问失败重试（P1）：已创建任务的失败结果可以直接“重新回答”，复用问题与会话。
 */
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-qa-retry-'));
  env.KANSHAN_MOCK_SCENARIO = 'ask-failed';
  env.KANSHAN_API_MODE = 'mock'; // 测试不连服务器、不消耗真实额度
  return env;
}

test('失败的随手问可以直接重新回答，并复用原问题与会话', async () => {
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

    const question = '失败重试测试问题';
    await panel.getByLabel('输入问题').fill(question);
    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.getByRole('button', { name: '重新回答' })).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByText('这次没答上来')).toBeVisible();

    const conversationId = await panel.evaluate(() => (JSON.parse(localStorage.getItem('kanshan.qa.conversation') ?? 'null') as { conversationId?: string } | null)?.conversationId ?? null);
    expect(conversationId).toBeTruthy();

    await panel.evaluate(() => window.kanshan.app.setMockScenario('default'));
    await panel.getByRole('button', { name: '重新回答' }).click();
    await expect(panel.getByRole('button', { name: /让看山帮你拿主意/ })).toBeVisible({ timeout: 20_000 });

    const attempts = await panel.evaluate((q) => window.kanshan.tasks.list().then((list) => list.filter((t) => t.kind === 'ask' && t.question === q)), question);
    expect(attempts).toHaveLength(2);
    expect(attempts.every((t) => t.conversationId === conversationId)).toBe(true);
    expect(attempts.some((t) => t.status === 'failed')).toBe(true);
    expect(attempts.some((t) => t.status === 'succeeded')).toBe(true);
  } finally {
    await app.close();
  }
});