/**
 * Electron 冒烟测试（Mock 模式）。在 Linux / Xvfb 上验证三窗口启动、面板各页面与关键状态。
 * 鼠标穿透、拖放、焦点交还等需要 Windows / macOS 真机验证（INTERACTION_MAP 第 16 节），这里不覆盖。
 */
import { electron } from './fixture-electron';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DesktopBridge } from '../../src/shared/ipc';
import { HIGHVOTE_PROGRESS_KEY } from '../../src/renderer/src/lib/highvote-progress';

declare global {
  interface Window {
    kanshan: DesktopBridge;
  }
}

type WithPrefs = { getLastWebPreferences(): Electron.WebPreferences | null };

const SHOTS = process.env.KANSHAN_SHOTS ?? join(tmpdir(), 'kanshan-shots');
let app: ElectronApplication;

async function windowByPath(name: string): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    const w = app.windows().find((p) => p.url().includes(`${name}.html`));
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`window ${name} not found`);
}

test.beforeAll(async () => {
  // 与其他 spec 一致：外层 shell 若带 ELECTRON_RUN_AS_NODE=1，Electron 会以 Node 模式启动并拒绝调试端口参数
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-e2e-'));
  env.KANSHAN_E2E_SCENARIO = 'default';
  app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env });
});

test.afterAll(async () => {
  await app?.close();
});

test('桌宠窗口启动，安全边界生效', async () => {
  const pet = await windowByPath('pet');
  await expect(pet.getByTestId('pet')).toBeVisible();
  const env = await pet.evaluate(() => ({ require: typeof (window as unknown as { require?: unknown }).require, process: typeof (window as unknown as { process?: unknown }).process, bridge: Object.keys(window.kanshan) }));
  expect(env.require).toBe('undefined');
  expect(env.process).toBe('undefined');
  expect(env.bridge.sort()).toEqual(['api', 'app', 'companion', 'drafts', 'favorites', 'game', 'heart', 'memory', 'panel', 'pet', 'prefs', 'qaHistory', 'service', 'stage', 'tasks']);
  const prefs = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ ci: (w.webContents as unknown as WithPrefs).getLastWebPreferences()?.contextIsolation, ni: (w.webContents as unknown as WithPrefs).getLastWebPreferences()?.nodeIntegration, sb: (w.webContents as unknown as WithPrefs).getLastWebPreferences()?.sandbox })));
  expect(prefs.every((p) => p.ci === true && p.ni === false && p.sb === true)).toBe(true);
  await pet.screenshot({ path: join(SHOTS, '01-pet.png') });
});

test('随手问：流式回答与知乎来源', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
  const panel = await windowByPath('panel');
  await panel.setViewportSize({ width: 420, height: 640 });
  await panel.getByLabel('输入问题').fill('RAG 和微调有什么区别？');
  await panel.getByRole('button', { name: '发送' }).click();
  // 排版稿 ③：知乎来源默认收成一行折叠条
  await expect(panel.getByRole('button', { name: /展开原文/ })).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText('停止生成')).toBeVisible();
  await panel.screenshot({ path: join(SHOTS, '02-quickask-streaming.png') });
  await expect(panel.getByText(/两者也可以结合使用/)).toBeVisible({ timeout: 20_000 });
  await expect(panel.getByText('演示数据', { exact: true })).toHaveCount(0);
  await panel.screenshot({ path: join(SHOTS, '03-quickask-done.png') });
});

test('关闭面板不取消任务，重新打开按 task_id 恢复', async () => {
  const pet = await windowByPath('pet');
  let panel = await windowByPath('panel');
  await panel.getByLabel('继续追问').fill('那什么时候该用 RAG？');
  await panel.getByRole('button', { name: '发送' }).click();
  await expect(panel.getByText('停止生成')).toBeVisible();
  // 关闭按钮会立即销毁面板窗口，Playwright 的 click 在窗口关闭后才返回会报“页面已关闭”，这里以窗口确实消失为准。
  await panel.getByRole('button', { name: '关闭面板' }).click().catch(() => undefined);
  await expect.poll(() => app.windows().filter((p) => p.url().includes('panel.html') && !p.isClosed()).length).toBe(0);
  const statusWhileClosed = await pet.evaluate(async () => (await window.kanshan.tasks.list()).filter((t) => t.kind === 'ask').map((t) => t.status));
  expect(statusWhileClosed).not.toContain('cancelled');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
  panel = await windowByPath('panel');
  await expect(panel.getByText('那什么时候该用 RAG？')).toBeVisible();
  await expect.poll(async () => (await pet.evaluate(async () => (await window.kanshan.tasks.list()).filter((t) => t.kind === 'ask').every((t) => t.status === 'succeeded'))), { timeout: 20_000 }).toBe(true);
});

test('帮我拿主意：检索计划 → 证据先行 → 报告', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'decision' }));
  const panel = await windowByPath('panel');
  await panel.getByLabel('你的问题').fill('毕业后第一份工作，去大厂还是去创业公司？');
  await panel.getByRole('button', { name: /看检索计划/ }).click();
  await expect(panel.getByLabel('检索角度 1')).toBeVisible();
  await panel.screenshot({ path: join(SHOTS, '04-decision-plan.png') });
  await panel.getByRole('button', { name: '开始分析' }).click();
  // 证据先行：知友原话先到（折叠在「知友原话」里，不把进度挤走）
  await expect(panel.getByRole('button', { name: /知友原话/ })).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByText('取消分析')).toBeVisible();
  await panel.screenshot({ path: join(SHOTS, '05-decision-evidence.png') });
  await expect(panel.getByText('看山总结')).toBeVisible({ timeout: 25_000 });
  // 「人」的叙事（A1–A3）：头部按知友计数；展开「观点与分歧」后观点下列出答主名字
  await expect(panel.getByText(/^整理自 \d+ 位知友的真实回答/)).toBeVisible();
  // 帮我拿主意入口：分歧下只有一行可选的“记下我的倾向”
  await panel.getByRole('button', { name: /观点与分歧/ }).click();
  await expect(panel.getByRole('button', { name: '更像 A' }).first()).toBeVisible();
  await expect(panel.getByText(/^\d+ 位知友这么说$/).first()).toBeVisible();
  await panel.screenshot({ path: join(SHOTS, '06a-decision-people.png'), fullPage: true });
  await panel.getByRole('button', { name: '查看来源 E1' }).first().click();
  await expect(panel.getByRole('dialog', { name: '来源 E1' })).toBeVisible();
  await panel.screenshot({ path: join(SHOTS, '06-decision-report.png') });
  await panel.keyboard.press('Escape');
});

test('今日看山报：列表、本地关键词筛选、详情', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'daily-brief' }));
  const panel = await windowByPath('panel');
  // 没有配图的条目会用标题关键词做文字封面，所以同一关键词可能出现两次，取标题那一处。
  await expect(panel.locator('.list-item .clamp-2', { hasText: '止痛药' })).toBeVisible({ timeout: 10_000 });
  await panel.getByRole('button', { name: '职场' }).click();
  await panel.screenshot({ path: join(SHOTS, '07-brief.png') });
  await panel.getByText(/大厂还是创业公司/).first().click();
  // 排版稿 ①：只留两个按钮；不再有重复的“这也是我的纠结 → 帮我拿主意”和“热榜没有提供摘要”
  await expect(panel.getByRole('button', { name: '看懂大家在聊什么' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /在知乎打开原文/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: /这也是我的纠结/ })).toHaveCount(0);
  await expect(panel.getByText('热榜没有提供摘要')).toHaveCount(0);
});

test('高赞猜猜猜：展开不作答、主动选择才揭晓，“我更认同”存本机', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'high-vote' }));
  const panel = await windowByPath('panel');
  await expect(panel.getByRole('button', { name: '选 A' })).toBeVisible({ timeout: 10_000 });
  // 作答前：DOM 里没有赞同数，卡片本身不是按钮
  expect(await panel.locator('.hv-votes').count()).toBe(0);
  expect(await panel.content()).not.toMatch(/高赞 · |赞同 \d/);
  await panel.screenshot({ path: join(SHOTS, '08-highvote-question.png') });
  // 展开完整摘录只展开，不作答；摘录说明在展开前就可见
  await expect(panel.getByText(/题包摘录（最多 280 字）/).first()).toBeVisible();
  await panel.locator('[data-card="A"]').getByRole('button', { name: '展开完整摘录' }).click();
  expect(await panel.locator('.hv-sheet').count()).toBe(0);
  expect(await panel.locator('.hv-votes').count()).toBe(0);
  // 主动选择才揭晓
  await panel.getByRole('button', { name: '选 A' }).click();
  await expect(panel.locator('.hv-verdict__title')).toHaveText(/猜对了！|差一点！/);
  await expect(panel.getByText(/高赞不等于正确/)).toBeVisible();
  expect(await panel.locator('.hv-votes').count()).toBe(2);
  // 我更认同：写入本机偏好（按题目 id）
  await panel.getByRole('radio', { name: 'B' }).click();
  await expect.poll(async () => Object.values((await panel.evaluate(() => window.kanshan.prefs.get())).highVoteLeans)).toContain('B');
  await panel.screenshot({ path: join(SHOTS, '09-highvote-reveal.png') });
});

test('设置与看山记得', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
  const panel = await windowByPath('panel');
  await expect(panel.getByRole('switch', { name: '总在最前面' })).toBeVisible();
  await panel.screenshot({ path: join(SHOTS, '10-settings.png') });
  await panel.getByRole('button', { name: '隐私与本地数据' }).click();
  await expect(panel.getByText('看山不会', { exact: true })).toBeVisible();
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'memory' }));
  await expect(panel.getByText(/看山记得|还没有记住什么|系统安全存储不可用/).first()).toBeVisible();
  await panel.screenshot({ path: join(SHOTS, '11-memory.png') });
});

test('桌宠菜单展开与关闭', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.panel.close());
  const box = await pet.getByTestId('pet').boundingBox();
  if (!box) throw new Error('no pet box');
  await pet.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
  const menu = pet.getByRole('menu', { name: '看山快捷菜单' });
  await expect(menu).toBeVisible();
  await pet.screenshot({ path: join(SHOTS, '12-pet-menu.png') });
  await pet.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('跨功能衔接：看山报 → 看懂大家（检索计划）；高赞 → 看看大家在聊什么（问题带过去）', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'daily-brief' }));
  const panel = await windowByPath('panel');
  // 加载中的骨架行也用 .list-item，等真正带标题的条目出现再点
  await panel.locator('.list-item:has(.clamp-2)').first().click();
  await expect(panel.getByRole('button', { name: '看懂大家在聊什么' })).toBeVisible({ timeout: 10_000 });
  const title = (await panel.locator('.brief-detail__title').textContent())?.replace(/^［示意］/, '').trim() ?? '';
  await panel.getByRole('button', { name: '看懂大家在聊什么' }).click();
  await expect(panel.getByLabel('检索角度 1')).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByText(title.slice(0, 8)).first()).toBeVisible();
  // 只生成了计划，没有开始分析；入口明确不承诺一键完成
  await expect(panel.getByRole('button', { name: '开始分析' })).toBeVisible();
  await expect(panel.getByText(/先确认检索方向，再生成报告/)).toBeVisible();

  // 上一个高赞测试留下了本轮进度；这里清掉，验证跨功能带入时从新对局开始。
  await panel.evaluate((key) => localStorage.removeItem(key), HIGHVOTE_PROGRESS_KEY);
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'high-vote' }));
  await expect(panel.getByRole('button', { name: '选 B' })).toBeVisible({ timeout: 10_000 });
  const stem = (await panel.locator('.t-heading').first().textContent())?.replace(/^［示意］/, '').trim() ?? '';
  await expect(panel.locator('.hv-card__who')).toHaveCount(0);
  await panel.getByRole('button', { name: '选 B' }).click();
  // 揭晓后才亮出答主身份对照
  await expect(panel.locator('.hv-card__who').first()).toBeVisible();
  await panel.getByRole('button', { name: /看看大家在聊什么/ }).click();
  await expect(panel.getByLabel('检索角度 1')).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByText(stem.slice(0, 6)).first()).toBeVisible();
  // 高赞带进来的也是「看懂大家在聊什么」，不是帮我拿主意
  await expect(panel.locator('.page__title')).toHaveText('看懂大家在聊什么');
});

test('极光套装：设置里切换后桌宠立即换装，6 个动作都能完整解码', async () => {
  const pet = await windowByPath('pet');
  const info = await pet.evaluate(() => window.kanshan.app.info());
  expect(info.outfits).toContain('aurora');
  const before = (await pet.evaluate(() => window.kanshan.prefs.get())).outfit;

  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
  const panel = await windowByPath('panel');
  const group = panel.getByRole('radiogroup', { name: '看山的套装' });
  await group.getByRole('radio', { name: '极光' }).click();
  await expect(group.getByRole('radio', { name: '极光' })).toHaveAttribute('aria-checked', 'true');

  const img = pet.locator('[data-testid="pet"] img');
  await expect(img).toHaveAttribute('data-outfit', 'aurora');
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(320);

  const decoded = await pet.evaluate(async () => {
    type Dec = { tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null }; close(): void };
    const Ctor = (window as unknown as { ImageDecoder: new (i: { data: ArrayBuffer; type: string }) => Dec }).ImageDecoder;
    const out: Record<string, { type: string | null; frames: number }> = {};
    for (const a of ['idle', 'greeting', 'wander', 'working', 'sleepy', 'celebrate']) {
      const res = await fetch(`kanshan://asset/aurora/${a}`);
      const type = res.headers.get('content-type');
      const dec = new Ctor({ data: await res.arrayBuffer(), type: type ?? '' });
      await dec.tracks.ready;
      out[a] = { type, frames: dec.tracks.selectedTrack?.frameCount ?? 0 };
      dec.close();
    }
    return out;
  });
  for (const v of Object.values(decoded)) {
    expect(v.type).toBe('image/webp');
    expect(v.frames).toBeGreaterThanOrEqual(40);
  }
  // 不存在的套装 / 动作不返回任何文件
  const missing = await pet.evaluate(async () => (await fetch('kanshan://asset/aurora/dance')).status);
  expect(missing).toBe(404);
  await pet.screenshot({ path: join(SHOTS, '13-pet-aurora.png') });

  if (info.outfits.includes('classic')) {
    await group.getByRole('radio', { name: '经典' }).click();
    await expect(img).toHaveAttribute('data-outfit', 'classic');
  }
  await pet.evaluate((o) => window.kanshan.prefs.set({ outfit: o }), before);
});

test('知乎账号：绑定需确认 → 我的收藏 → 选一篇带去随手问导读；解除绑定后收藏不可读', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
  const panel = await windowByPath('panel');
  await panel.getByRole('button', { name: /知乎账号/ }).click();
  await panel.getByRole('button', { name: '绑定知乎账号' }).click();
  // 回调成功后必须由用户确认账号
  await expect(panel.getByText('授权得到的是这个知乎账号，是你本人吗？')).toBeVisible();
  await expect(panel.getByText('本地校验账号')).toBeVisible();
  await expect(panel.getByText(/演示数据/)).toHaveCount(0);
  await panel.getByRole('button', { name: '是我，确认绑定' }).click();
  await expect(panel.getByRole('button', { name: '解除绑定' })).toBeVisible();
  await panel.screenshot({ path: join(SHOTS, '14-zhihu-account.png') });

  await panel.getByRole('button', { name: '打开我的收藏' }).click();
  await expect(panel.getByText(/知乎收藏来自：知乎授权/)).toBeVisible();
  const first = panel.locator('.list-item:has(.clamp-2)').first();
  await expect(first).toBeVisible({ timeout: 10_000 });
  await panel.screenshot({ path: join(SHOTS, '15-favorites.png') });

  await panel.getByRole('radiogroup', { name: '收藏视图' }).getByRole('radio', { name: '收藏夹' }).click();
  await panel.getByRole('button', { name: /空收藏夹/ }).click();
  await expect(panel.getByText('这里没有可以显示的内容')).toBeVisible();
  await panel.getByRole('button', { name: '返回' }).click();
  await panel.getByRole('button', { name: /学习资料/ }).click();
  await panel.locator('.list-item:has(.clamp-2)').first().click();
  await expect(panel.getByRole('button', { name: /让看山导读/ })).toBeVisible();
  await panel.getByRole('button', { name: /让看山导读/ }).click();
  // 只带入输入框，不自动发送
  await expect(panel.getByRole('textbox', { name: /输入问题|继续追问/ })).toHaveValue(/^帮我导读这篇知乎/);

  // 解除绑定
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
  await panel.getByRole('button', { name: /知乎账号/ }).click();
  await panel.getByRole('button', { name: '解除绑定' }).click();
  await panel.getByRole('alertdialog').getByRole('button', { name: '解除绑定' }).click();
  await expect(panel.getByRole('button', { name: '绑定知乎账号' })).toBeVisible();
  // 三轨收藏：解绑后不再读知乎收藏，也不整页堵死——照常看本地收藏，并温和提示可以去连接
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'favorites' }));
  await expect(panel.getByText('当前使用本地收藏；绑定知乎或填入个人密钥后可同步知乎收藏夹。')).toBeVisible();
  await panel.getByRole('radiogroup', { name: '收藏视图' }).getByRole('radio', { name: '收藏夹' }).click();
  await expect(panel.getByText('连接知乎后可以看收藏夹')).toBeVisible();
});
