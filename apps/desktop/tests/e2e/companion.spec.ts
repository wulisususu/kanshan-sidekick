/**
 * 主动式收藏陪伴（V1.4，本机 Mock 后端）完整链路：
 * 桌宠菜单进「我的收藏」→ 没绑知乎也不堵死，手动添一条本地收藏 → 随手问空态出现「看山翻了翻你的收藏」→
 * 找找类似的（相似发现）→ 一键带入聊天并发送 → 来源卡一键收藏 →
 * 设置里「现在让看山主动来找我聊一次」→ 桌宠主动气泡 → 「聊聊这个」跳进随手问（参考条 + 预填、不自动发送）。
 * 另一条：后端是旧版（discover 404）且没有个人密钥时，降级为老收藏回顾；「先不用」温和退下。
 */
import { electron } from './fixture-electron';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SHOTS = process.env.KANSHAN_SHOTS ?? join(tmpdir(), 'kanshan-shots');
const TITLE = '南京三日游私藏攻略';
const LINK = 'https://www.zhihu.com/question/12345678/answer/87654321';

function launchEnv(scenario = 'default'): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-companion-'));
  env.KANSHAN_E2E_SCENARIO = scenario;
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

async function addLocalFavorite(panel: Page) {
  await panel.getByRole('radio', { name: '本地收藏' }).click();
  await panel.getByRole('button', { name: /手动添一条知乎链接/ }).click();
  await panel.getByLabel('知乎链接（可选）').fill(LINK);
  await panel.getByLabel('标题或主题').fill(TITLE);
  await panel.getByRole('button', { name: '收进看山' }).click();
  await expect(panel.locator('.list-item', { hasText: TITLE })).toBeVisible();
}

test('完整链路：本地收藏 → 随手问回忆卡 → 带入聊天 → 主动气泡 → 聊聊这个', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    const pet = await windowOf(app, 'pet');

    // 桌宠快捷菜单一步进「我的收藏」
    const box = await pet.getByTestId('pet').boundingBox();
    if (!box) throw new Error('no pet box');
    await pet.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
    await expect(pet.getByRole('menu', { name: '看山快捷菜单' })).toBeVisible();
    await pet.getByTestId('menu-favorites').click();
    const panel = await windowOf(app, 'panel');
    await expect(panel.getByText('当前使用本地收藏；绑定知乎或填入个人密钥后可同步知乎收藏夹。')).toBeVisible();
    await addLocalFavorite(panel);
    await panel.screenshot({ path: join(SHOTS, 'companion-favorites-local.png') });

    // 随手问空态：看山翻了翻你的收藏
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask', qaIntent: 'new-topic' }));
    const recall = panel.getByTestId('recall-card');
    await expect(recall).toBeVisible();
    await expect(recall).toContainText(TITLE);
    await recall.getByRole('button', { name: '找找类似的' }).click();
    const found = panel.getByTestId('recall-found');
    await expect(found.locator('.disc-item')).toHaveCount(3);
    await expect(found).toContainText('延伸回答 1');
    // 延伸回答也能一键收藏
    await found.locator('.disc-item').first().getByRole('button', { name: /^收藏：/ }).click();
    await expect(found.locator('.disc-item').first().getByRole('button', { name: /^已收藏：/ })).toBeVisible();
    await panel.screenshot({ path: join(SHOTS, 'companion-recall-card.png') });

    // 聊聊这篇：预填自然开场 + 「接续自」，用户点发送才发
    await recall.getByRole('button', { name: '聊聊这篇' }).first().click();
    const input = panel.getByLabel('输入问题');
    await expect(input).toHaveValue(new RegExp(TITLE));
    await expect(panel.locator('.ask-ctx')).toContainText(TITLE);
    const asksBefore = await panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.filter((t) => t.kind === 'ask').length));
    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.locator('.q-bubble').last()).toContainText(TITLE);
    expect(await panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.filter((t) => t.kind === 'ask').length))).toBe(asksBefore + 1);

    // 来源卡上一键「收藏」（聊天发现 → 收藏 的飞轮）
    // 「正在找知乎来源…」也是 .src-bar（不可点）；等真正的来源条按钮出现再展开
    const srcBar = panel.locator('button.src-bar').last();
    await expect(srcBar).toBeVisible({ timeout: 20_000 });
    if ((await srcBar.getAttribute('aria-expanded')) !== 'true') await srcBar.click();
    const firstSource = panel.locator('.src-panel__body article').first();
    await firstSource.getByRole('button', { name: /^收藏：/ }).click();
    await expect(firstSource.getByRole('button', { name: /^已收藏：/ })).toBeVisible();

    // 主动气泡是信息级、排在同级最后：回答还在进行时它会让位给进度气泡，所以等这轮回答结束
    await expect
      .poll(() => panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.every((t) => ['succeeded', 'failed', 'cancelled'].includes(t.status)))), { timeout: 30_000 })
      .toBe(true);

    // 设置：现在让看山主动来找我聊一次
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
    await panel.getByRole('button', { name: /主动陪伴与收藏提醒/ }).click();
    await expect(panel.getByRole('switch', { name: '闲时主动找我聊' })).toHaveAttribute('aria-checked', 'true');
    await panel.getByTestId('companion-try').click();
    await expect(panel.getByTestId('companion-try-result')).toContainText(/已发出一条主动提醒|新动态/);
    await panel.getByRole('switch', { name: '闲时主动找我聊' }).scrollIntoViewIfNeeded();
    await panel.screenshot({ path: join(SHOTS, 'companion-settings.png') });

    // 桌宠主动气泡：朋友口吻、两三个轻按钮
    const bubble = pet.getByTestId('bubble-nudge');
    await expect(bubble).toBeVisible();
    await expect(bubble.getByRole('button', { name: '聊聊这个' })).toBeVisible();
    await expect(bubble.getByRole('button', { name: '先不用' })).toBeVisible();
    await pet.screenshot({ path: join(SHOTS, 'companion-nudge-bubble.png') });

    // 聊聊这个：进随手问，参考条列出来源收藏和延伸回答，开场句预填但不自动发送
    const asksBeforeNudge = await panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.filter((t) => t.kind === 'ask').length));
    await bubble.getByRole('button', { name: '聊聊这个' }).click();
    await expect(bubble).toBeHidden();
    const bar = panel.getByTestId('nudge-bar');
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('看山刚想和你聊的');
    await expect(panel.getByLabel('输入问题')).toHaveValue(/聊聊我/);
    expect(await panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.filter((t) => t.kind === 'ask').length))).toBe(asksBeforeNudge);
    await expect(panel.locator('.route')).toHaveCount(1);
    await bar.scrollIntoViewIfNeeded();
    await panel.screenshot({ path: join(SHOTS, 'companion-nudge-quickask.png') });
  } finally {
    await app.close();
  }
});

test('后端是旧版（discover 404）、没有个人密钥：降级为老收藏回顾；「先不用」温和退下', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv('discover-404') });
  try {
    const pet = await windowOf(app, 'pet');
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'favorites' }));
    const panel = await windowOf(app, 'panel');
    await addLocalFavorite(panel);
    // 个人密钥：只能拿到状态，拿不到密钥本身
    const status = await panel.evaluate(() => window.kanshan.favorites.personalKeyStatus());
    expect(status).toEqual({ configured: false, storage: 'none', maskedHint: null, verifiedAt: null, lastError: null });

    const r = await panel.evaluate(() => window.kanshan.companion.triggerNow());
    expect(r.status).toBe('sent');
    const bubble = pet.getByTestId('bubble-nudge');
    await expect(bubble).toBeVisible();
    await expect(bubble).toContainText(/南京三日游/);
    await bubble.getByRole('button', { name: '先不用' }).click();
    await expect(pet.getByTestId('bubble-nudge-bye')).toHaveText('好，那我先不打扰啦');
  } finally {
    await app.close();
  }
});

test('随手问直接聊收藏：气泡只显示原话 +「已结合你的 N 条收藏」，不露出附带的参考；没有收藏时如实提示', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    const pet = await windowOf(app, 'pet');
    // 先在没有任何收藏时问一次
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask', qaIntent: 'new-topic' }));
    const panel = await windowOf(app, 'panel');
    await panel.getByLabel('输入问题').fill('我最近收藏了什么');
    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.locator('.q-bubble').last()).toHaveText('我最近收藏了什么');
    await expect(panel.getByTestId('fav-used').last()).toContainText('当前还没有收藏');
    await expect
      .poll(() => panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.every((t) => ['succeeded', 'failed', 'cancelled'].includes(t.status)))), { timeout: 30_000 })
      .toBe(true);

    // 收进一条本地收藏，再开新问题直接问
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'favorites' }));
    await addLocalFavorite(panel);
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask', qaIntent: 'new-topic' }));
    const q = 'hi，你可以看到我的收藏吗';
    await panel.getByLabel('输入问题').fill(q);
    await panel.getByRole('button', { name: '发送' }).click();
    const bubble = panel.locator('.q-bubble').last();
    await expect(bubble).toHaveText(q);
    await expect(bubble).not.toContainText('看山附带');
    await expect(panel.getByTestId('fav-used').last()).toHaveText('已结合你的 1 条收藏');
    // 发给服务端的问题里确实带着收藏参考（原话在前）
    const sent = await panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.filter((t) => t.kind === 'ask').map((t) => t.question)));
    const withCtx = sent.find((s) => s.startsWith(q));
    expect(withCtx).toContain('〔看山附带·我的收藏 1 条〕');
    expect(withCtx).toContain(`《${TITLE}》`);
    await panel.screenshot({ path: join(SHOTS, 'companion-chat-favorites.png') });
    // 「最近」里的标题也是原话
    await expect
      .poll(() => panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.every((t) => ['succeeded', 'failed', 'cancelled'].includes(t.status)))), { timeout: 30_000 })
      .toBe(true);
    await panel.getByRole('button', { name: '最近', exact: true }).click();
    await expect(panel.getByRole('button', { name: `打开对话：${q}` })).toBeVisible();
  } finally {
    await app.close();
  }
});

test('随手问旧会话过期（服务端已清理追问上下文）：自动另开新对话重发，只给温和提示，不用红字挡路', async () => {
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv() });
  try {
    const pet = await windowOf(app, 'pet');
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask', qaIntent: 'new-topic' }));
    const panel = await windowOf(app, 'panel');
    await panel.getByLabel('输入问题').fill('下班后怎么学一门新技能？');
    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.locator('.q-bubble')).toHaveCount(1);
    await expect
      .poll(() => panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.every((t) => ['succeeded', 'failed', 'cancelled'].includes(t.status)))), { timeout: 30_000 })
      .toBe(true);

    // 隔天：服务端已经找不到这个会话
    electron.setScenario(app, 'conversation-expired');
    const before = await panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.filter((t) => t.kind === 'ask').length));
    await panel.getByLabel('继续追问').fill('那每天学多久比较合适？');
    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.getByText('上一段对话已超过保留时间，已为你另开新对话继续聊')).toBeVisible();
    await expect(panel.locator('.q-bubble').last()).toHaveText('那每天学多久比较合适？');
    await expect(panel.getByText('找不到这个会话')).toHaveCount(0);
    await expect(panel.locator('.banner--err')).toHaveCount(0);
    // 只自动重发一次：多出恰好一个任务
    expect(await panel.evaluate(() => window.kanshan.tasks.list().then((l) => l.filter((t) => t.kind === 'ask').length))).toBe(before + 1);
  } finally {
    await app.close();
  }
});
