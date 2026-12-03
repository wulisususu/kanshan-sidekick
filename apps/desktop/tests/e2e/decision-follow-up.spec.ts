/**
 * 帮我拿主意 / 分岔剧场的跟进动作（契约 V1.3 DecisionReport.followUp，Mock 后端）：
 * - 补充条件：报告给出待补条件 → 带原题回到可编辑输入（可回原报告）→ 在原句里改清楚 → 看检索计划 → 开始分析 → 新一轮可回看上一轮；
 * - 补查子问题：报告写“本次报告未覆盖” → 带着子问题 + 原题背景进检索计划 → 连点“开始分析”只建一个任务 → 新一轮可回看上一轮；
 * - 没有 followUp 的报告（旧快照 / 普通问题）不出现跟进卡片。
 */
import { electron } from './fixture-electron';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SHOTS = process.env.KANSHAN_SHOTS ?? join(tmpdir(), 'kanshan-shots');

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-decision-followup-'));
  env.KANSHAN_E2E_SCENARIO = 'default';
  return env;
}

async function windowOf(app: ElectronApplication, name: string): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes(`${name}.html`) && !p.isClosed());
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${name} window not found`);
}

const decisionTasks = (panel: Page) => panel.evaluate(() => window.kanshan.tasks.list().then((r) => r.filter((t) => t.kind === 'decision').length));

async function analyze(panel: Page, question: string) {
  await panel.getByLabel('你的问题').fill(question);
  await panel.getByRole('button', { name: '下一步：看检索计划' }).click();
  await expect(panel.getByLabel('检索角度 1')).toBeVisible({ timeout: 10_000 });
  await panel.getByRole('button', { name: '开始分析' }).click();
  await expect(panel.getByText('看山总结')).toBeVisible({ timeout: 40_000 });
}

test('桌宠菜单：补充条件 → 原句修订 → 新一轮，可回看上一轮', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    const pet = await windowOf(app, 'pet');
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'decision' }));
    const panel = await windowOf(app, 'panel');
    const original = '我每天通勤 1 小时，搬到公司附近能缩到 20 分钟，但要多花 800 元，值得搬吗？';
    await analyze(panel, original);

    const card = panel.locator('.fu-card');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('还差这些条件才能算清');
    await expect(card.locator('li')).toHaveText(['1 小时、20 分钟是单程还是往返？', '每周或每月去公司几天？', '800 元是每月还是每年？']);
    await expect(panel.locator('.sum-card__badge')).toContainText('待补条件');
    await card.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: join(SHOTS, 'decision-followup-clarify.png') });

    // 点开：带原题回到可编辑输入，要补的问题列在上面；计划没确认前可以回原报告
    await card.getByRole('button', { name: '补充条件' }).click();
    await expect(panel.getByLabel('你的问题')).toHaveValue(original);
    await expect(panel.getByText(/在原句里把这些说清楚/)).toBeVisible();
    await panel.getByRole('button', { name: '回到原报告' }).click();
    await expect(panel.locator('.fu-card')).toHaveCount(1);
    const before = await decisionTasks(panel);

    await panel.locator('.fu-card').getByRole('button', { name: '补充条件' }).click();
    const revised = '我单程通勤 60 分钟，搬到公司附近单程降到 20 分钟，每周到岗 4 天，每月多花 800 元，值得搬吗？';
    await analyze(panel, revised);
    expect(await decisionTasks(panel)).toBe(before + 1);
    await expect(panel.locator('.rep__title')).toHaveText(revised);
    await expect(panel.locator('.fu-card')).toHaveCount(0);
    await expect(panel.getByText(/这是补充条件后重新分析的一轮/)).toBeVisible();

    // 回看上一轮：原报告和跟进卡片都还在
    await panel.getByRole('button', { name: '看上一轮报告' }).click();
    await expect(panel.locator('.rep__title')).toHaveText(original);
    await expect(panel.locator('.fu-card')).toHaveCount(1);
  } finally {
    await app.close();
  }
});

test('补查子问题：本次报告未覆盖 → 带子问题和原题背景进检索计划 → 连点只建一个任务', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    const pet = await windowOf(app, 'pet');
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'decision' }));
    const panel = await windowOf(app, 'panel');
    const original = '毕业了，回老家考公还是留在大城市？想留下的话怎么和父母说？';
    await analyze(panel, original);

    const card = panel.locator('.fu-card');
    await expect(card).toContainText('本次报告未覆盖');
    await expect(card.locator('li')).toHaveText(['怎么和父母说']);
    await card.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: join(SHOTS, 'decision-followup-search.png') });
    const before = await decisionTasks(panel);

    await card.getByRole('button', { name: '补查这个问题' }).click();
    await expect(panel.getByLabel('检索角度 1')).toBeVisible({ timeout: 10_000 });
    await expect(panel.getByText(`怎么和父母说（背景：${original}）`)).toBeVisible();
    await expect(panel.getByText(/补查「怎么和父母说」：确认检索方向后才会重新搜索/)).toBeVisible();
    // 计划没确认时没有新任务
    expect(await decisionTasks(panel)).toBe(before);

    const start = panel.getByRole('button', { name: '开始分析' });
    await start.dblclick();
    await expect(panel.getByText('看山总结')).toBeVisible({ timeout: 40_000 });
    expect(await decisionTasks(panel)).toBe(before + 1);
    await expect(panel.getByText(/这是补查后的一轮/)).toBeVisible();
    await expect(panel.locator('.fu-card')).toHaveCount(0);

    await panel.getByRole('button', { name: '看上一轮报告' }).click();
    await expect(panel.locator('.rep__title')).toHaveText(original);
    await expect(panel.locator('.fu-card')).toContainText('本次报告未覆盖');
  } finally {
    await app.close();
  }
});
