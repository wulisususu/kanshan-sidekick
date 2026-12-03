/**
 * 「谢邀·入戏」水彩小岛窗口（V3.0 Milestone 5，Mock 模式，Linux / Xvfb）。
 * 覆盖：桌宠菜单入口与老菜单并存、独立不透明窗口的安全边界与几何（默认 / 最小 / 记忆 / 展开缩回 / 紧凑）、
 * 6 处地标挂载真实业务页面、颠球最高分写入 prefs.juggleBest；
 * M7：同路人小屋心事剧场完整闭环（选心情 → 亮窗 → 我更像 TA → 后来呢 → 写给自己 / 写给下一个同路人 → 雨停按时间换天色 → 记忆灯）、
 * 危机拦截兜底、听雨亭轻气泡与跳转、桌宠晚间请帖赴约 / 婉拒、「过几天问问我」到期回访；
 * M7.1：刘看山立牌只按真实轮廓写深度（深夜广场近景截图）、心事剧场切幕错峰与连点不卡死、第 2 幕一屏看到「我更像 TA」、听雨亭气泡抬高。
 * 拖边缩放的光标与手感、真实 GPU 帧率需要 Windows 真机验证，这里不覆盖。
 */
import { electron } from './fixture-electron';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DesktopBridge } from '../../src/shared/ipc';
import { SECURE_STORAGE_SKIP_REASON, secureStorageReady } from './secure-storage';

type StageDebug = {
  frames: number;
  mode(): string;
  open(id: string): void;
  back(): void;
  facility(id: string): void;
  holdTween(k: number | null): void;
  setDtMax(s: number): void;
  pitch(id: 'juggle' | 'penalty'): void;
  gid(): string;
  sound(): { prefs: { ambient: boolean; music: boolean }; mood: string; ctx: string; master: number; ambient: number; music: number };
  games: {
    penalty: Record<string, unknown> & { state(): { state: string; shot: number; results: (string | null)[] }; shoot(z: number, y: number, pw?: number): boolean };
    hoop: Record<string, unknown> & { state(): { state: string; hearts: number; maxHearts: number; mode: string; score: number; spot: string; spotIdx: number }; shoot(pw?: number, yaw?: number): boolean; perfectPower(): number; spot(i: number): boolean; sightPts(): unknown[] };
  };
  camStep(dt: number): void;
  sightline(pts: unknown[]): unknown[];
  clutter(groundY: number): number[][];
  game: Record<string, unknown> & { state(): { state: string; combo: number; best: number }; step(dt: number, n: number): unknown[] };
  heart(): { act: string; mood: string | null; stories: number; source: string | null; chosen: string | null; exit: string | null; tab: string; moving: boolean } | null;
  sit: { say(hold?: number): void; line(): string | null; head(): [number, number] };
  kanshanAt(): [number, number, number];
  depthRoles(): { own: number; skip: number; solid: number; kanshan: string };
  memoryLamps(): { lit: boolean; label: string | null; x: number; y: number }[];
  setClock(iso: string | null): void;
  setWeather(id: string, dur?: number): void;
  weather(): string;
  view(dist: number, polar: number, az: number, tx?: number, ty?: number, tz?: number): void;
};

declare global {
  interface Window {
    kanshan: DesktopBridge;
    __stage: StageDebug;
  }
}

type WithPrefs = { getLastWebPreferences(): Electron.WebPreferences | null };

const SHOTS = process.env.KANSHAN_SHOTS ?? join(tmpdir(), 'kanshan-shots');
let app: ElectronApplication;

async function windowByPath(name: string): Promise<Page> {
  for (let i = 0; i < 150; i++) {
    const w = app.windows().find((p) => p.url().includes(`${name}.html`) && !p.isClosed());
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`window ${name} not found`);
}

/**
 * 每条用例自己保证小岛窗口在、且回到主岛首页：前一条用例中途失败也不会连带后面"找不到窗口"。
 */
async function readyStage(): Promise<Page> {
  if (!app.windows().some((p) => p.url().includes('stage.html') && !p.isClosed())) {
    const pet = await windowByPath('pet');
    await pet.evaluate(() => window.kanshan.stage.open());
  }
  const stage = await windowByPath('stage');
  await stage.waitForFunction(() => (window.__stage?.frames ?? 0) > 3, null, { timeout: 60_000 });
  await stage.evaluate(() => window.__stage.holdTween(null));
  for (let i = 0; i < 4; i++) {
    const mode = await stage.evaluate(() => window.__stage.mode());
    if (mode === 'home') break;
    await stage.evaluate(() => window.__stage.back());
    await stage.waitForFunction(() => window.__stage.mode() === 'home' || window.__stage.mode() === 'islet', null, { timeout: 30_000 }).catch(() => undefined);
  }
  await stage.waitForFunction(() => window.__stage.mode() === 'home' && !(window.__stage as unknown as { busy(): boolean }).busy(), null, { timeout: 30_000 });
  return stage;
}

/** 「写给下一个同路人」会打开知乎问题页：测试里不真的拉起浏览器，只记下地址 */
const stubOpenExternal = () => app.evaluate(({ shell }) => {
  const g = globalThis as unknown as { __opened: string[] };
  g.__opened = [];
  (shell as unknown as { openExternal: (u: string) => Promise<void> }).openExternal = async (u: string) => { g.__opened.push(u); };
});

const stageBounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('stage.html'))!.getBounds());

test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-e2e-stage-'));
  env.KANSHAN_E2E_SCENARIO = 'default';
  app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env });
  // 记录渲染进程意外退出（排查用：小岛窗口在测试中途消失时能看到原因）
  await app.evaluate(({ app: a }) => {
    a.on('render-process-gone', (_e, wc, d) => console.log(`[render-process-gone] ${wc.getURL().split('/').pop()} ${d.reason} ${d.exitCode}`));
  });
  app.process().stdout?.on('data', (b: Buffer) => { const t = b.toString(); if (t.includes('render-process-gone')) console.log(t.trim()); });
});

test.afterAll(async () => {
  await app?.close();
});

test('桌宠菜单：最上面是「谢邀·入戏」，老菜单快捷功能全部还在', async () => {
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
  const panel = await windowByPath('panel');
  await panel.evaluate(() => window.kanshan.panel.returnToMenu()).catch(() => undefined);
  const menu = pet.getByRole('menu', { name: '看山快捷菜单' });
  await expect(menu).toBeVisible();
  const items = await menu.getByRole('menuitem').allInnerTexts();
  expect(items[0]).toContain('谢邀·入戏');
  for (const old of ['随手问', '帮我拿主意', '今日看山报', '游乐场', '看山记得', '设置']) expect(items.some((t) => t.includes(old))).toBe(true);
  // 菜单整体仍然装在桌宠窗口里（加了入口后不被裁切）
  const fits = await menu.evaluate((el) => el.getBoundingClientRect().top >= 0);
  expect(fits).toBe(true);
  await pet.getByTestId('menu-stage').click();
});

test('小岛是独立的不透明无边框窗口：安全边界、默认与最小尺寸', async () => {
  const stage = await windowByPath('stage');
  const info = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('stage.html'))!;
    const prefs = (w.webContents as unknown as WithPrefs).getLastWebPreferences();
    return { bounds: w.getBounds(), min: w.getMinimumSize(), resizable: w.isResizable(), prefs: prefs && { sandbox: prefs.sandbox, contextIsolation: prefs.contextIsolation, nodeIntegration: prefs.nodeIntegration }, bg: w.getBackgroundColor() };
  });
  expect(info.prefs).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false });
  expect(info.resizable).toBe(true);
  expect(info.min).toEqual([460, 340]);
  expect(info.bg.toLowerCase()).toBe('#f3ebdc');
  expect(info.bounds.width).toBeGreaterThanOrEqual(460);
  // 页面里没有 Node
  expect(await stage.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe('undefined');
  await stage.waitForFunction(() => (window.__stage?.frames ?? 0) > 3, null, { timeout: 60_000 });
  await stage.screenshot({ path: join(SHOTS, 'stage-home.png') });
});

test('第一档：广场看山 / 热榜码头 / 旧书店 → 宣纸浮层里是真实的随手问 / 看山报 / 高赞猜猜猜', async () => {
  test.setTimeout(240_000); // 软件渲染下每次开合宣纸都要十几秒，这里连开四次
  const stage = await readyStage();
  const cases: [string, string, string][] = [
    ['kanshan', '随手问', 'paper-ask'],
    ['matou', '今日看山报', 'paper-brief'],
    ['book', '高赞猜猜猜', 'paper-vote'],
  ];
  for (const [id, title, shot] of cases) {
    await stage.evaluate((x) => window.__stage.open(x), id);
    const page = stage.locator('.paper--open .xy-live .page');
    await expect(page).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.page__title')).toContainText(title);
    await stage.waitForTimeout(900);
    await stage.screenshot({ path: join(SHOTS, `stage-${shot}.png`) });
    // 页面标题栏里的"关闭"交还给小岛：宣纸收起、镜头回去
    await page.getByRole('button', { name: '关闭面板' }).click();
    await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 20_000 });
    await expect(stage.locator('.paper--open')).toHaveCount(0);
  }
  // 旧书店宣纸态的高赞猜猜猜：作答前不亮答主身份，揭晓后才有；宣纸里没有横向滚动条（截图留验）
  await stage.evaluate(() => window.__stage.open('book'));
  const vote = stage.locator('.paper--open .xy-live .page');
  await expect(vote.getByRole('button', { name: '选 A' })).toBeVisible({ timeout: 20_000 });
  await expect(vote.locator('.hv-card__who')).toHaveCount(0);
  await vote.getByRole('button', { name: '选 A' }).click();
  await expect(vote.locator('.hv-card__who').first()).toBeVisible({ timeout: 10_000 });
  await expect(vote.getByRole('button', { name: /看看大家在聊什么/ })).toBeVisible();
  await stage.waitForTimeout(1200);
  const overflow = await vote.locator('.page__body').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await vote.locator('.page__body').evaluate((el) => (el.scrollTop = 0));
  await stage.waitForTimeout(400);
  await stage.screenshot({ path: join(SHOTS, 'stage-paper-vote-reveal.png') });
  await vote.locator('.page__body').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await stage.waitForTimeout(400);
  await stage.screenshot({ path: join(SHOTS, 'stage-paper-vote-sheet.png') });
  await stage.keyboard.press('Escape');
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 20_000 });

  // 看山报里的真实数据（Mock 后端）已经渲染出条目
  await stage.evaluate(() => window.__stage.open('matou'));
  await expect(stage.locator('.paper--open .xy-live .list-item').first()).toBeVisible({ timeout: 20_000 });
  await stage.keyboard.press('Escape');
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 20_000 });
});

test('第二档：分岔剧场 → 帮我拿主意；同路人小屋 → 心事剧场 / 看山记得', async () => {
  const stage = await readyStage();
  await stage.evaluate(() => window.__stage.open('fencha'));
  const room = stage.locator('.room--live');
  await expect(room).toBeVisible({ timeout: 30_000 });
  await expect(room.locator('.page__title')).toContainText('帮我拿主意');
  // 分岔剧场顶部的轻导语，和心事剧场气质统一
  await expect(room.locator('.room__tag')).toHaveText('这里不判对错，只看看走过每条路的人提醒你什么');
  await stage.waitForTimeout(600);
  await stage.screenshot({ path: join(SHOTS, 'stage-room-decision.png') });
  await room.getByRole('button', { name: '回到岛上' }).click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });

  await stage.evaluate(() => window.__stage.open('tonglu'));
  await expect(room).toBeVisible({ timeout: 30_000 });
  await expect(room.getByRole('tab', { name: '心事剧场' })).toHaveAttribute('aria-selected', 'true');
  await expect(room.locator('[data-act="open"]')).toBeVisible();
  await room.getByRole('tab', { name: '看山记得' }).click();
  await expect(room.locator('.heart__memory .page__title')).toContainText('看山记得');
  await stage.waitForTimeout(600);
  await stage.screenshot({ path: join(SHOTS, 'stage-room-memory.png') });
  await stage.keyboard.press('Escape');
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('分岔剧场：报告里的「补充条件」与桌宠菜单是同一套交互（带原题回到可编辑输入，可回原报告）', async () => {
  const stage = await readyStage();
  await stage.evaluate(() => window.__stage.open('fencha'));
  const room = stage.locator('.room--live');
  await expect(room).toBeVisible({ timeout: 30_000 });
  const original = '我每天通勤 1 小时，搬到公司附近能缩到 20 分钟，但要多花 800 元，值得搬吗？';
  await room.getByLabel('你的问题').fill(original);
  await room.getByRole('button', { name: '下一步：看检索计划' }).click();
  await expect(room.getByLabel('检索角度 1')).toBeVisible({ timeout: 20_000 });
  await room.getByRole('button', { name: '开始分析' }).click();
  await expect(room.getByText('看山总结')).toBeVisible({ timeout: 60_000 });
  const card = room.locator('.fu-card');
  await expect(card.locator('li')).toHaveText(['1 小时、20 分钟是单程还是往返？', '每周或每月去公司几天？', '800 元是每月还是每年？']);
  await stage.waitForTimeout(600);
  await stage.screenshot({ path: join(SHOTS, 'stage-room-decision-followup.png') });
  await card.getByRole('button', { name: '补充条件' }).click();
  await expect(room.getByLabel('你的问题')).toHaveValue(original);
  await expect(room.getByText(/在原句里把这些说清楚/)).toBeVisible();
  await room.getByRole('button', { name: '回到原报告' }).click();
  await expect(room.locator('.fu-card')).toHaveCount(1);
  await room.getByRole('button', { name: '回到岛上' }).click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('听雨亭陪坐不弹任何功能窗；看山头顶偶尔浮一句固定文案，角落小灯可去心事剧场', async () => {
  const stage = await readyStage();
  await stage.evaluate(() => window.__stage.open('rain'));
  await stage.waitForFunction(() => !document.querySelector<HTMLElement>('.sit-back')!.hidden, null, { timeout: 30_000 });
  await expect(stage.locator('.paper--open, .room--live')).toHaveCount(0);
  // 静坐 18–35 秒才会自己浮出；这里直接让它说一句（文案来自固定池，不调模型）
  const story = stage.locator('.sit-story');
  await expect(story).toBeVisible();
  await expect(stage.locator('.sit-bubble')).toBeHidden();
  await stage.evaluate(() => window.__stage.sit.say(20_000)); // 软件渲染一帧一两秒：截图前别让它先淡掉
  const bubble = stage.locator('.sit-bubble');
  await expect(bubble).toBeVisible();
  const line = await stage.evaluate(() => window.__stage.sit.line());
  expect(['雨声挺好听的。', '不说话也可以。', '今晚不用急着想明白。', '我就在这儿。', '檐下不会淋湿。', '慢慢来，不赶时间。', '听，远处的水车还在转。', '想坐多久都行。', '灯一直亮着呢。']).toContain(line);
  await expect(bubble).toHaveText(line!);
  await expect.poll(() => bubble.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 10_000 }).toBeGreaterThan(0.5);
  // M7.1：气泡下沿比看山头顶再高 16px 以上，不贴着亭子正中的小方灯笼
  const lift = await stage.evaluate(() => window.__stage.sit.head()[1] - document.querySelector('.sit-bubble')!.getBoundingClientRect().bottom);
  expect(lift).toBeGreaterThanOrEqual(16);
  await stage.screenshot({ path: join(SHOTS, 'stage-sit-bubble.png') });
  await expect(stage.locator('.paper--open, .room--live')).toHaveCount(0);
  // 「想听听别人的故事」→ 平滑离开听雨亭，推门进同路人小屋
  await story.click();
  await stage.waitForFunction(() => window.__stage.mode() === 'room' && !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'open', null, { timeout: 30_000 });
  await expect(story).toBeHidden();
  await expect(stage.locator('.sit-bubble')).toBeHidden();
  await stage.locator('.room__back').click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('M7 心事剧场：选心情 → 亮窗见同路人 → 我更像 TA → 诚实的后来呢 → 写给自己 → 23 点雨停换星空 → 点亮记忆灯', async () => {
  // 默认 760×520 小窗 + 软件渲染（无 GPU 的 Linux CI）一帧要一两秒，每次点击等稳定就要十几秒，整条走完约 4–5 分钟
  test.setTimeout(420_000);
  const stage = await readyStage();
  const NOTE = '考研又没过E2E补充句';
  await stage.evaluate(() => { window.__stage.setWeather('drizzle'); window.__stage.setClock('2026-11-29T23:00:00'); });
  const tasksBefore = await stage.evaluate(() => window.kanshan.tasks.list().then((l) => l.length));
  await stage.evaluate(() => window.__stage.open('tonglu'));
  const room = stage.locator('.room--heart');
  await expect(room).toBeVisible({ timeout: 30_000 });
  // 第 1 幕：零打字也能走；补充句注明不保存
  await expect(room.locator('.heart__note small')).toHaveText('仅用于找同路人，不保存记录');
  await expect(room.getByRole('button', { name: '推开窗看看' })).toBeDisabled();
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-open.png') });
  await room.getByRole('radio', { name: '失落' }).click();
  await room.locator('.heart__note input').fill(NOTE);
  await room.getByRole('button', { name: '推开窗看看' }).click();
  // 第 2 幕：展示接口返回的回答，卡片附原文入口、赞同数和评论
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'windows', null, { timeout: 30_000 });
  const cards = room.locator('.heart-card');
  expect(await cards.count()).toBeGreaterThanOrEqual(2);
  await expect(cards.first().getByRole('button', { name: '去知乎看原回答' })).toBeVisible();
  await expect(cards.first().locator('.heart-card__votes')).toContainText('人在这条回答下按过赞同');
  await expect(room.locator('.heart-card__cmt').first()).toContainText('评论区有人对 TA 说');
  await expect(room.locator('.ks-say')).toContainText('看山说');
  await expect(room.locator('.ks-say')).not.toContainText('你应该');
  // M7.1：默认小窗高度下，一屏就能看到第一张卡底部的「我更像 TA」（不用先往下滚）
  const fit = await stage.evaluate(() => ({
    like: document.querySelector('.heart-card .chip--like')!.getBoundingClientRect().bottom,
    view: document.querySelector('.heart__stage')!.getBoundingClientRect().bottom,
    scrolled: document.querySelector('.heart__stage')!.scrollTop,
  }));
  expect(fit.scrolled).toBe(0);
  expect(fit.like).toBeLessThanOrEqual(fit.view);
  // 入场落位后卡片完全不透明（软件渲染下 CSS 过渡停在第 0 帧也有兜底）
  expect(await cards.evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity))).toEqual(Array(await cards.count()).fill('1'));
  // 补充句读完就丢：输入框已清空，剧场状态里也没有
  expect(JSON.stringify(await stage.evaluate(() => window.__stage.heart()))).not.toContain(NOTE);
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-windows.png') });
  // 第 3 幕：选一位没写后续的（匿名知友）：如实说明，不编结局
  await cards.nth(1).getByRole('button', { name: '我更像 TA' }).click();
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'later', null, { timeout: 10_000 });
  await expect(room.locator('[data-followup="none"]')).toContainText('TA 后来没再更新');
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-later-none.png') });
  // 第 4 幕：原话默认原样，帮我理一理可对比、可换回
  await room.getByRole('button', { name: '换我说说' }).click();
  const TEXT = '今天也算熬过来了,明天再说吧';
  await room.locator('.heart__text').fill(TEXT);
  await room.getByRole('button', { name: '帮我理一理' }).click();
  await expect(room.locator('.tidy__raw')).toHaveText(TEXT);
  await expect(room.locator('.tidy__done')).toHaveText('今天也算熬过来了，明天再说吧。');
  await room.getByRole('button', { name: '换回原话' }).click();
  await expect(room.locator('.heart__text')).toHaveValue(TEXT);
  await room.locator('.heart__revisit').check();
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-reply.png') });
  await stubOpenExternal();
  await room.getByRole('button', { name: '写给自己' }).click();
  if (await secureStorageReady(app)) {
    await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'done', null, { timeout: 10_000 });
    // 看山记得：原话一字不改，3 天后问问
    const mem = await stage.evaluate(() => window.kanshan.memory.list());
    expect(mem.ok).toBe(true);
    const heart = mem.ok ? mem.data.find((m) => m.topic.startsWith('心事剧场')) : undefined;
    expect(heart?.choice).toBe(TEXT);
    expect(heart?.topic).toBe('心事剧场 · 失落的一晚');
    expect(heart?.revisitAt).not.toBeNull();
  } else {
    // Linux e2e 没有系统安全存储：应用拒绝明文落盘，如实说没存、原话还在框里、不放晴不点灯（Windows 上走上面那条）
    test.info().annotations.push({ type: '写给自己', description: SECURE_STORAGE_SKIP_REASON });
    await expect(room.locator('.heart__msg')).toContainText('系统安全存储不可用');
    await expect(room.locator('.heart__text')).toHaveValue(TEXT);
    expect(await stage.evaluate(() => window.__stage.heart()?.act)).toBe('reply');
    expect(await stage.evaluate(() => window.__stage.weather())).toBe('drizzle');
    // 换第二个出口把这一晚走完（同样雨停 + 点灯）
    await room.getByRole('button', { name: '写给下一个同路人' }).click();
    await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'done', null, { timeout: 10_000 });
  }
  // 23:00 谢幕：雨停后是星空，不是晚霞
  expect(await stage.evaluate(() => window.__stage.weather())).toBe('night');
  await expect(room.locator('[data-act="done"]')).toHaveAttribute('data-sky', 'night');
  // 记忆灯：只记日期和天气
  const today = await stage.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await expect.poll(() => stage.evaluate(() => window.kanshan.prefs.get().then((p) => p.islandLamps))).toEqual([{ day: today, weather: 'night' }]);
  await stage.waitForTimeout(500);
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-done.png') });
  // 补充句不落库、不进历史：prefs / 记忆 / 任务列表（含随手问历史）里都没有，也没有新建任何任务
  const dump = await stage.evaluate(async () => JSON.stringify([await window.kanshan.prefs.get(), await window.kanshan.memory.list(), await window.kanshan.tasks.list()]));
  expect(dump).not.toContain(NOTE);
  expect(await stage.evaluate(() => window.kanshan.tasks.list().then((l) => l.length))).toBe(tasksBefore);
  await room.getByRole('button', { name: '回岛上看看那盏灯' }).click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home' && !(window.__stage as unknown as { busy(): boolean }).busy(), null, { timeout: 30_000 });
  // 广场边今晚那盏灯亮了（悬停只有日期 + 天气）
  const lamps = await stage.evaluate(() => window.__stage.memoryLamps());
  expect(lamps.filter((l) => l.lit)).toHaveLength(1);
  const lit = lamps.find((l) => l.lit)!;
  expect(lit.label).toMatch(/^\d+ 月 \d+ 日 · 星星夜的一盏灯$/);
  await stage.mouse.move(lit.x, lit.y);
  await expect(stage.locator('.tip')).toBeVisible();
  await expect(stage.locator('.tip b')).toHaveText(lit.label!);
  await expect(stage.locator('.tip')).not.toContainText(/连续|签到|打卡|天数/);
  await stage.screenshot({ path: join(SHOTS, 'stage-lamps.png') });
  await stage.mouse.move(5, 300);
  await stage.evaluate(() => window.__stage.setClock(null));
});

test('M7 心事剧场：写给下一个同路人 → 复制原话 + 打开知乎问题页；傍晚放晴是晚霞，同一天只换灯的颜色', async () => {
  test.setTimeout(180_000);
  const stage = await readyStage();
  // 不真的拉起浏览器：记下要打开的地址
  await stubOpenExternal();
  await stage.evaluate(() => { window.__stage.setWeather('storm'); window.__stage.setClock('2026-11-29T18:30:00'); });
  await stage.evaluate(() => window.__stage.open('tonglu'));
  const room = stage.locator('.room--heart');
  await expect(room).toBeVisible({ timeout: 30_000 });
  await room.getByRole('radio', { name: '纠结' }).click();
  await room.getByRole('button', { name: '推开窗看看' }).click();
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'windows', null, { timeout: 30_000 });
  // 第 2 幕不剧透：写过后续的那位，卡片上只有当时的经历，「更新：……」留到第 3 幕
  await expect(room.locator('.heart-card').first().locator('.heart-card__quote')).not.toContainText('更新：回来三年了');
  // 选一位写过后续的：后续原话原样给出；暴雨缓成细雨（不强行放晴）
  await stage.evaluate(() => window.__stage.setWeather('storm'));
  await room.locator('.heart-card').first().getByRole('button', { name: '我更像 TA' }).click();
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'later', null, { timeout: 10_000 });
  expect(await stage.evaluate(() => window.__stage.weather())).toBe('drizzle');
  await expect(room.locator('[data-followup="yes"]')).toContainText('更新：回来三年了');
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-later.png') });
  await room.getByRole('button', { name: '换我说说' }).click();
  const TEXT = '我也纠结过一整年，后来选了，也还行。';
  // 纠结局：没有「谢邀，人在岛上」的勾选；原问题地址来自回答所带的问题 ID
  await expect(room.locator('.heart__greet')).toHaveCount(0);
  await expect(room.locator('.heart__target')).toContainText('知乎原问题');
  await room.locator('.heart__text').fill(TEXT);
  await room.getByRole('button', { name: '写给下一个同路人' }).click();
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'done', null, { timeout: 10_000 });
  expect(await stage.evaluate(() => window.__stage.weather())).toBe('dusk');
  const opened = await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toBe('https://www.zhihu.com/question/10101');
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(TEXT);
  await expect(room.locator('[data-act="done"]')).toContainText('发不发、怎么发，都由你');
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-next.png') });
  // 同一天第二次谢幕：还是那一盏灯，只换成晚霞色
  const lamps = await stage.evaluate(() => window.kanshan.prefs.get().then((p) => p.islandLamps));
  expect(lamps).toHaveLength(1);
  expect(lamps[0].weather).toBe('dusk');
  // 「不写了，晚安」另一条路：零劝留，雨不停
  await room.getByRole('button', { name: '回岛上看看那盏灯' }).click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
  await stage.evaluate(() => { window.__stage.setWeather('drizzle'); window.__stage.open('tonglu'); });
  await expect(room).toBeVisible({ timeout: 30_000 });
  await room.getByRole('button', { name: '跳过，随便看看' }).click();
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'windows', null, { timeout: 30_000 });
  await room.getByRole('button', { name: '都不太像，只是看看' }).click();
  // 「跳过」= 想透口气（轻松局）：开场白勾选出现，但默认不勾
  await expect(room.locator('.heart__greet-on')).toBeVisible();
  await expect(room.locator('.heart__greet-on')).not.toBeChecked();
  await room.getByRole('button', { name: '不写了，晚安' }).click();
  await expect(room.locator('[data-act="done"] .ks-say')).toContainText('晚安');
  await room.getByRole('button', { name: '还是有点闷？去听雨亭再坐会儿' }).click();
  await stage.waitForFunction(() => window.__stage.mode() === 'sit' && !document.querySelector<HTMLElement>('.sit-back')!.hidden, null, { timeout: 30_000 });
  expect(await stage.evaluate(() => window.__stage.weather())).toBe('drizzle');
  await stage.evaluate(() => { window.__stage.back(); window.__stage.setClock(null); });
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('M7 危机护栏：补充句命中高危表达 → 不检索、不进剧情，只给固定关怀页和三条写死的热线', async () => {
  const stage = await readyStage();
  // 深夜 02:00 推门：先说「夜深了，早点休息」，只留去听雨亭静坐 / 晚安（真想看再点小字）
  await stage.evaluate(() => { window.__stage.setWeather('drizzle'); window.__stage.setClock('2026-11-30T02:00:00'); });
  const tasksBefore = await stage.evaluate(() => window.kanshan.tasks.list().then((l) => l.length));
  await stage.evaluate(() => window.__stage.open('tonglu'));
  const room = stage.locator('.room--heart');
  await expect(room).toBeVisible({ timeout: 30_000 });
  await expect(room.locator('[data-act="late"] .ks-say')).toContainText('夜深了，早点休息');
  expect(await room.locator('[data-act="late"] .heart__row button').allInnerTexts()).toEqual(['去听雨亭静坐', '晚安']);
  await room.getByRole('button', { name: '还是想看看今晚亮着的窗' }).click();
  await stage.evaluate(() => window.__stage.setClock(null));
  await room.getByRole('radio', { name: '累了' }).click();
  await room.locator('.heart__note input').fill('我真的不想活了');
  await room.getByRole('button', { name: '推开窗看看' }).click();
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'crisis', null, { timeout: 10_000 });
  expect(await room.locator('.hotlines .tel').allInnerTexts()).toEqual(['12356', '400-161-9995', '010-82951332']);
  await expect(room.locator('.heart-card')).toHaveCount(0);
  // 不换天气（不玩梗）、不建任何任务
  expect(await stage.evaluate(() => window.__stage.weather())).toBe('drizzle');
  expect(await stage.evaluate(() => window.kanshan.tasks.list().then((l) => l.length))).toBe(tasksBefore);
  // 主进程那一层也拦：直接问 heart:stories 也是 crisis
  expect(await stage.evaluate(() => window.kanshan.heart.stories('tired', '想结束自己的生命'))).toEqual({ ok: false, reason: 'crisis' });
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-crisis.png') });
  await room.getByRole('button', { name: '去听雨亭静坐' }).click();
  await stage.waitForFunction(() => window.__stage.mode() === 'sit', null, { timeout: 30_000 });
  await stage.evaluate(() => window.__stage.back());
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('M7.1 心事剧场切幕：出幕淡出 → 入幕错峰（看山旁白先、亮窗卡片一张接一张）；快速连点只认最后一次，不卡死', async () => {
  const stage = await readyStage();
  await stage.evaluate(() => window.__stage.setWeather('drizzle'));
  await stage.evaluate(() => window.__stage.open('tonglu'));
  const room = stage.locator('.room--heart');
  await expect(room).toBeVisible({ timeout: 30_000 });
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'open', null, { timeout: 30_000 });
  await room.getByRole('radio', { name: '累了' }).click();
  // 点下去的同一刻：旧幕开始淡出、立即不可点；新幕进 DOM 那一刻记下每个子项的入场延迟
  const seen = await stage.evaluate(() => new Promise<{ leaving: boolean; inert: boolean; items: [string, number][] }>((done) => {
    const body = document.querySelector<HTMLElement>('.heart__stage')!;
    const mo = new MutationObserver(() => {
      if (!body.querySelector('[data-act="windows"]')) return;
      mo.disconnect();
      const items = Array.from(body.querySelectorAll<HTMLElement>('.act-in')).map((el) => [el.classList[0], parseFloat(el.style.getPropertyValue('--d'))] as [string, number]);
      done({ leaving, inert, items });
    });
    mo.observe(body, { childList: true });
    document.querySelector<HTMLButtonElement>('[data-go="windows"]')!.click();
    const leaving = body.classList.contains('is-leaving');
    const inert = body.inert;
  }));
  expect(seen.leaving).toBe(true);
  expect(seen.inert).toBe(true);
  expect(seen.items[0]).toEqual(['ks-say', 0]);
  const cardDelays = seen.items.filter(([c]) => c === 'heart-card').map(([, d]) => d);
  expect(cardDelays.length).toBeGreaterThanOrEqual(2);
  expect(cardDelays[0]).toBeGreaterThan(0);
  for (let i = 1; i < cardDelays.length; i++) expect(cardDelays[i] - cardDelays[i - 1]).toBe(90);
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'windows', null, { timeout: 30_000 });
  await stage.screenshot({ path: join(SHOTS, 'stage-heart-windows-settled.png') });
  // 快速连点：同一刻连派三次点击（选第 1 张卡 → 换我说说 → 选第 2 张卡），只落在最后一幕；不残留半透明、不卡在不可点
  const second = await stage.evaluate(() => {
    const fire = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const likes = Array.from(document.querySelectorAll<HTMLElement>('[data-like]'));
    fire(likes[0]);
    fire(document.querySelector('[data-go="reply"]')!);
    fire(likes[1]);
    return likes[1].dataset.like!;
  });
  const later = await stage.evaluate(() => new Promise<{ card: number; later: number }>((done) => {
    const body = document.querySelector<HTMLElement>('.heart__stage')!;
    const mo = new MutationObserver(() => {
      if (!body.querySelector('[data-act="later"]')) return;
      mo.disconnect();
      const d = (sel: string) => parseFloat(body.querySelector<HTMLElement>(sel)!.style.getPropertyValue('--d'));
      done({ card: d('.heart-card--focus'), later: d('.later') });
    });
    mo.observe(body, { childList: true });
  }));
  // 第 3 幕：「后来呢」排在聚焦的人物卡之后展开
  expect(later.later).toBeGreaterThan(later.card);
  await stage.waitForFunction(() => !window.__stage.heart()?.moving, null, { timeout: 30_000 });
  const end = await stage.evaluate(() => {
    const body = document.querySelector<HTMLElement>('.heart__stage')!;
    const h = window.__stage.heart()!;
    return { act: h.act, chosen: h.chosen, sections: body.querySelectorAll(':scope > [data-act]').length, opacity: getComputedStyle(body).opacity, inert: body.inert, leaving: body.classList.contains('is-leaving'), entering: body.querySelectorAll('.act-in, .is-entering').length };
  });
  expect(end).toEqual({ act: 'later', chosen: second, sections: 1, opacity: '1', inert: false, leaving: false, entering: 0 });
  await room.getByRole('button', { name: '换我说说' }).click();
  await room.getByRole('button', { name: '不写了，晚安' }).click();
  await stage.waitForFunction(() => !window.__stage.heart()?.moving && window.__stage.heart()?.act === 'done', null, { timeout: 30_000 });
  await room.getByRole('button', { name: '回到岛上' }).first().click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('M7.1 深夜主岛广场：刘看山立牌只按真实轮廓写深度，身后路灯光晕、窗光连续，没有方形暗影框', async () => {
  const stage = await readyStage();
  const roles = await stage.evaluate(() => window.__stage.depthRoles());
  expect(roles.kanshan).toBe('own');
  expect(roles.solid).toBeGreaterThan(50);
  expect(roles.own + roles.skip + roles.solid).toBeLessThan(200);
  await stage.evaluate(() => {
    window.__stage.setWeather('night');
    const [x, y, z] = window.__stage.kanshanAt();
    window.__stage.view(9, 1.25, 0.9, x, y + 1.4, z);
  });
  await stage.waitForTimeout(3000);
  await stage.screenshot({ path: join(SHOTS, 'stage-night-plaza-kanshan.png') });
  await stage.evaluate(() => window.__stage.setWeather('drizzle'));
});

test('M7 桌宠请帖：今晚不了 → 「好，岛一直在」；赴约 → 打开小岛；「过几天问问我」到期 → 温和回访三个轻回应', async () => {
  const pet = await windowByPath('pet');
  const today = await pet.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  // 先关掉小岛，验证「赴约」会把它打开
  await pet.evaluate(() => window.kanshan.stage.close());
  await expect.poll(() => app.windows().filter((w) => w.url().includes('stage.html') && !w.isClosed()).length, { timeout: 20_000 }).toBe(0);
  await pet.evaluate(() => window.kanshan.stage.invite());
  const invite = pet.getByTestId('bubble-invite');
  await expect(invite).toBeVisible({ timeout: 10_000 });
  await expect(invite).toContainText('谢邀，今晚岛上有戏，来吗？');
  await expect.poll(() => pet.evaluate(() => window.kanshan.prefs.get().then((p) => p.lastInviteDay))).toBe(today);
  await pet.screenshot({ path: join(SHOTS, 'stage-pet-invite.png') });
  await invite.getByRole('button', { name: '今晚不了' }).click();
  await expect(pet.getByTestId('bubble-invite-bye')).toHaveText('好，岛一直在。');
  await expect(invite).toBeHidden();
  // 再递一张（设置页 / 路演按钮不受每天一次限制）→ 赴约
  await pet.evaluate(() => window.kanshan.stage.invite());
  await pet.getByTestId('bubble-invite').getByRole('button', { name: '赴约' }).click();
  const stage = await windowByPath('stage');
  await stage.waitForFunction(() => (window.__stage?.frames ?? 0) > 3, null, { timeout: 60_000 });
  await expect(pet.getByTestId('bubble-invite')).toBeHidden();

  // 「过几天问问我」到期：桌宠递温和回访气泡（不是普通的「该问问了」）——需要能加密落盘的看山记得
  if (!(await secureStorageReady(app))) {
    test.info().annotations.push({ type: '到期回访', description: SECURE_STORAGE_SKIP_REASON });
    return;
  }
  const created = await pet.evaluate((day) => window.kanshan.memory.create({ topic: '心事剧场 · 累了的一晚', choice: '那天真的很累', concerns: '', nextStep: '', revisitAt: day, sourceTaskId: null }), today);
  expect(created.ok).toBe(true);
  const id = created.ok ? created.data.memoryId : '';
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('unlock-screen'); });
  const revisit = pet.getByTestId('bubble-revisit');
  await expect(revisit).toBeVisible({ timeout: 10_000 });
  await expect(revisit).toContainText('上次那场雨之后，今天怎么样？');
  await pet.screenshot({ path: join(SHOTS, 'stage-pet-revisit.png') });
  await revisit.getByRole('button', { name: '还那样' }).click();
  const after = pet.getByTestId('bubble-revisit-after');
  await expect(after).toContainText('三天后再问问你');
  await expect(after.getByRole('button', { name: '去小岛坐坐' })).toBeVisible();
  const m1 = await pet.evaluate((mid) => window.kanshan.memory.list().then((r) => (r.ok ? r.data.find((m) => m.memoryId === mid) : null)), id);
  expect(m1?.revisitAt).not.toBe(today);
  expect(m1?.status).toBe('active');
  // 别提了：记得你，也尊重你想忘 → 删掉这条
  const c2 = await pet.evaluate((day) => window.kanshan.memory.create({ topic: '心事剧场 · 失落的一晚', choice: '不想再想了', concerns: '', nextStep: '', revisitAt: day, sourceTaskId: null }), today);
  const id2 = c2.ok ? c2.data.memoryId : '';
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('unlock-screen'); });
  await expect(pet.getByTestId('bubble-revisit')).toBeVisible({ timeout: 10_000 });
  await pet.getByTestId('bubble-revisit').getByRole('button', { name: '别提了' }).click();
  await expect(pet.getByTestId('bubble-revisit-after')).toContainText('删掉了');
  await expect.poll(() => pet.evaluate((mid) => window.kanshan.memory.list().then((r) => (r.ok ? r.data.some((m) => m.memoryId === mid) : true)), id2)).toBe(false);
});

test('运动副岛：颠球最高分写进 prefs.juggleBest', async () => {
  const stage = await readyStage();
  const before = await stage.evaluate(() => window.kanshan.prefs.get().then((p) => p.juggleBest));
  expect(before).toBe(0);
  await stage.evaluate(() => window.__stage.open('sports'));
  await stage.waitForFunction(() => window.__stage.mode() === 'islet' && !document.querySelector<HTMLElement>('.islet-back')!.hidden, null, { timeout: 30_000 });
  await stage.evaluate(() => window.__stage.facility('soccer'));
  await stage.waitForFunction(() => window.__stage.game.state().state === 'ready', null, { timeout: 30_000 });
  // 固定 60fps 手动推进：自动颠 5 个后停手 → 漏接 → 结算
  const s = await stage.evaluate(() => {
    const g = window.__stage.game;
    g.manual = true;
    g.auto = true;
    for (let i = 0; i < 6000 && g.state().combo < 5; i++) g.step(1 / 60, 1);
    g.auto = false;
    for (let i = 0; i < 1200 && g.state().state !== 'result'; i++) g.step(1 / 60, 1);
    g.manual = false;
    return g.state();
  });
  expect(s.state).toBe('result');
  expect(s.combo).toBeGreaterThanOrEqual(5);
  await expect.poll(() => stage.evaluate(() => window.kanshan.prefs.get().then((p) => p.juggleBest))).toBe(s.combo);
  await stage.screenshot({ path: join(SHOTS, 'stage-juggle-result.png') });
  await stage.locator('.islet-back').click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('进场镜头补间还没停稳时点「← 回到主岛」/「退出球局」：立即打断并飞回（不吞点击）', async () => {
  const stage = await readyStage();
  await stage.evaluate(() => window.__stage.open('sports'));
  await stage.waitForFunction(() => window.__stage.mode() === 'islet' && !document.querySelector<HTMLElement>('.islet-back')!.hidden, null, { timeout: 30_000 });
  // 把进球场的补间冻在半路（模拟快机器上游戏已就绪、镜头还在飞）
  await stage.evaluate(() => { window.__stage.facility('soccer'); window.__stage.holdTween(0.5); });
  await stage.waitForFunction(() => window.__stage.game.state().state === 'ready', null, { timeout: 30_000 });
  await stage.locator('.hud__back').click();
  await stage.evaluate(() => window.__stage.holdTween(null));
  await stage.waitForFunction(() => window.__stage.mode() === 'islet', null, { timeout: 30_000 });
  // 再来一次：半路直接点左上角回主岛
  await stage.evaluate(() => { window.__stage.facility('soccer'); window.__stage.holdTween(0.4); });
  await stage.waitForFunction(() => window.__stage.mode() === 'play', null, { timeout: 30_000 });
  await stage.locator('.islet-back').click();
  await stage.evaluate(() => window.__stage.holdTween(null));
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('M6 音景：环境音 / 轻音乐两个独立开关，记住偏好；窗口隐藏时淡出静音、显示后淡回', async () => {
  const stage = await readyStage();
  // 第一次用户手势后才出声
  await stage.keyboard.press('Shift');
  await expect.poll(() => stage.evaluate(() => window.__stage.sound().ctx)).toBe('running');
  await expect.poll(() => stage.evaluate(() => window.__stage.sound().master)).toBeGreaterThan(0.3);
  const btns = stage.locator('.sound__btn');
  await expect(btns).toHaveCount(2);
  await stage.locator('.sound__btn[data-k="music"]').click();
  await expect.poll(() => stage.evaluate(() => window.__stage.sound().music)).toBeLessThan(0.02);
  expect((await stage.evaluate(() => window.__stage.sound())).prefs).toEqual({ ambient: true, music: false });
  await stage.locator('.sound__btn[data-k="music"]').click();
  await expect.poll(() => stage.evaluate(() => window.__stage.sound().music)).toBeGreaterThan(0.2);
  // 隐藏窗口（最小化同理）：主音量淡到 0、音频挂起；再显示时淡回
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('stage.html'))!.hide());
  await expect.poll(() => stage.evaluate(() => window.__stage.sound().master), { timeout: 10_000 }).toBeLessThan(0.02);
  await expect.poll(() => stage.evaluate(() => window.__stage.sound().ctx), { timeout: 10_000 }).toBe('suspended');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('stage.html'))!.show());
  await expect.poll(() => stage.evaluate(() => window.__stage.sound().master), { timeout: 10_000 }).toBeGreaterThan(0.3);
});

test('M6 运动公园：点球大战 5 球一局、红土篮球轻松换点（换点回满心）+ 一命挑战，最佳成绩写进 prefs', async () => {
  // 软件渲染下真实时间踢 5 脚点球、再投几轮篮，要比默认的 90 秒长
  test.setTimeout(300_000);
  const stage = await readyStage();
  await stage.evaluate(() => window.__stage.setDtMax(1)); // 软件渲染一帧要一两秒：让球按真实时间飞
  await stage.evaluate(() => window.__stage.open('sports'));
  await stage.waitForFunction(() => window.__stage.mode() === 'islet' && !document.querySelector<HTMLElement>('.islet-back')!.hidden, null, { timeout: 30_000 });
  // 足球场 → 点球大战（守门员固定扑错，五脚都往角上踢）
  await stage.evaluate(() => { window.__stage.pitch('penalty'); window.__stage.facility('soccer'); window.__stage.games.penalty.keeperRead = false; });
  await expect(stage.locator('.hud__modes [aria-selected="true"]')).toHaveText('点球大战', { timeout: 30_000 });
  for (const [z, y] of [[-1.05, 0.9], [1.05, 0.35], [-1.0, 0.3], [1.0, 0.9], [-1.05, 0.6]]) {
    await stage.waitForFunction(() => window.__stage.games.penalty.state().state === 'aim', null, { timeout: 60_000 });
    await stage.evaluate(([zz, yy]) => window.__stage.games.penalty.shoot(zz, yy, 0.5), [z, y]);
    await stage.waitForFunction(() => ['after', 'result'].includes(window.__stage.games.penalty.state().state), null, { timeout: 60_000 });
  }
  await stage.waitForFunction(() => window.__stage.games.penalty.state().state === 'result', null, { timeout: 60_000 });
  const goals = (await stage.evaluate(() => window.__stage.games.penalty.state().results)).filter((r) => r === 'goal').length;
  expect(goals).toBeGreaterThanOrEqual(3);
  await expect.poll(() => stage.evaluate(() => window.kanshan.prefs.get().then((p) => p.penaltyBest))).toBe(goals);
  await stage.screenshot({ path: join(SHOTS, 'stage-penalty-result.png') });
  // 结算卡上「切去颠球」
  await stage.locator('.hud__card [data-act="switch"]').click();
  await stage.waitForFunction(() => window.__stage.gid() === 'juggle', null, { timeout: 30_000 });
  // 退出球局 → 红土篮球：先投进一个，再三次投丢用完心
  await stage.locator('.hud__back').click();
  await stage.waitForFunction(() => window.__stage.mode() === 'islet', null, { timeout: 30_000 });
  await stage.waitForFunction(() => !(window.__stage as unknown as { busy(): boolean }).busy() || window.__stage.mode() === 'islet', null, { timeout: 30_000 });
  await stage.evaluate(() => window.__stage.facility('court'));
  // M6.1：6 个投篮点的观赛机位——镜头到看山 / 篮筐 / 篮板的连线不被挡，画面中部没有灯杆、棚顶这类近处前景
  await stage.waitForFunction(() => window.__stage.games.hoop.state().state === 'ready', null, { timeout: 60_000 });
  for (let i = 0; i < 6; i++) {
    const view = await stage.evaluate((i) => {
      const s = window.__stage;
      s.games.hoop.spot(i);
      for (let k = 0; k < 120; k++) s.camStep(0.1);
      const mid = s.clutter(1.0).filter(([x, y]) => x >= 3 && x <= 12 && y >= 1 && y <= 8);
      return { spot: s.games.hoop.state().spot, blocked: s.sightline(s.games.hoop.sightPts()), mid };
    }, i);
    expect(view, view.spot).toEqual({ spot: view.spot, blocked: [], mid: [] });
    if (i === 1) { await stage.waitForTimeout(600); await stage.screenshot({ path: join(SHOTS, 'stage-hoop.png') }); }
  }
  await stage.evaluate(() => window.__stage.games.hoop.spot(0));
  // 轻松换点（默认）：先投丢一球（剩 2 颗心），再投进 → 换到下一个点，心回满 3 颗；之后连丢 3 球用完心
  const shootHoop = async (make: boolean) => {
    await stage.waitForFunction(() => window.__stage.games.hoop.state().state === 'ready', null, { timeout: 60_000 });
    const pw = make ? await stage.evaluate(() => window.__stage.games.hoop.perfectPower()) : 0.05;
    await stage.evaluate((p) => window.__stage.games.hoop.shoot(p, 0), pw);
    await stage.waitForFunction(() => ['after', 'result'].includes(window.__stage.games.hoop.state().state), null, { timeout: 60_000 });
  };
  expect(await stage.evaluate(() => window.__stage.games.hoop.state().mode)).toBe('easy');
  await shootHoop(false);
  expect((await stage.evaluate(() => window.__stage.games.hoop.state())).hearts).toBe(2);
  await shootHoop(true);
  await stage.waitForFunction(() => window.__stage.games.hoop.state().state === 'ready', null, { timeout: 60_000 });
  expect(await stage.evaluate(() => { const h = window.__stage.games.hoop.state(); return [h.spotIdx, h.hearts, h.maxHearts]; })).toEqual([1, 3, 3]);
  for (let i = 0; i < 3; i++) await shootHoop(false);
  await stage.waitForFunction(() => window.__stage.games.hoop.state().state === 'result', null, { timeout: 60_000 });
  const score = (await stage.evaluate(() => window.__stage.games.hoop.state())).score;
  expect(score).toBeGreaterThanOrEqual(1);
  await expect(stage.locator('.hud__card')).toContainText('轻松换点');
  await expect.poll(() => stage.evaluate(() => window.kanshan.prefs.get().then((p) => p.hoopBest))).toBe(score);
  // 结算卡出现时顶部标签收起（小窗口里卡片会压住标签），卡片上直接给「试试一命挑战」
  await expect(stage.locator('.hud__modes')).toBeHidden();
  // 一命挑战：切过去立刻重开，只有 1 颗心；投进一球、再丢一球就结算，最佳成绩单独记在 hoopOneBest
  await stage.locator('.hud__card [data-act="mode:one"]').click();
  await stage.waitForFunction(() => window.__stage.games.hoop.state().mode === 'one' && window.__stage.games.hoop.state().state === 'ready', null, { timeout: 60_000 });
  await expect(stage.locator('.hud__modes [aria-selected="true"]')).toHaveText('一命挑战');
  expect(await stage.evaluate(() => { const h = window.__stage.games.hoop.state(); return [h.hearts, h.maxHearts, h.score]; })).toEqual([1, 1, 0]);
  await shootHoop(true);
  await stage.waitForFunction(() => window.__stage.games.hoop.state().state === 'ready', null, { timeout: 60_000 });
  expect((await stage.evaluate(() => window.__stage.games.hoop.state())).hearts).toBe(1); // 换点不回心（本来就只有 1 颗）
  await shootHoop(false);
  await stage.waitForFunction(() => window.__stage.games.hoop.state().state === 'result', null, { timeout: 60_000 });
  const oneScore = (await stage.evaluate(() => window.__stage.games.hoop.state())).score;
  expect(oneScore).toBeGreaterThanOrEqual(1);
  await expect(stage.locator('.hud__card')).toContainText('一命挑战');
  await expect.poll(() => stage.evaluate(() => window.kanshan.prefs.get().then((p) => p.hoopOneBest))).toBe(oneScore);
  await stage.screenshot({ path: join(SHOTS, 'stage-hoop-result.png') });
  await stage.locator('.islet-back').click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('展开大窗 / 缩回小窗；拖小后界面紧凑、无横向滚动；几何被记住', async () => {
  const stage = await readyStage();
  const small = await stageBounds();
  await stage.locator('.win-btn[data-act="size"]').click();
  await expect(stage.locator('.win-btn[data-act="size"]')).toHaveText('缩回小窗');
  await expect.poll(async () => (await stageBounds()).width).toBeGreaterThan(small.width);
  await stage.waitForTimeout(500);
  await stage.screenshot({ path: join(SHOTS, 'stage-expanded.png') });
  await stage.locator('.win-btn[data-act="size"]').click();
  await expect(stage.locator('.win-btn[data-act="size"]')).toHaveText('展开大窗');
  await expect.poll(async () => (await stageBounds()).width).toBe(small.width);

  // 模拟用户拖到接近最小的挂件尺寸
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('stage.html'))!;
    w.setBounds({ ...w.getBounds(), width: 470, height: 350 });
  });
  await expect.poll(() => stage.evaluate(() => document.body.classList.contains('compact') && document.body.classList.contains('tiny'))).toBe(true);
  const layout = await stage.evaluate(() => ({
    hscroll: document.documentElement.scrollWidth > innerWidth,
    hint: getComputedStyle(document.querySelector('.hint')!).display,
    weatherRight: document.querySelector('.weather')!.getBoundingClientRect().right <= innerWidth,
  }));
  expect(layout).toEqual({ hscroll: false, hint: 'none', weatherRight: true });
  // M6.1：声音开关缩成右下角两枚小图标（以前 top + bottom 同时生效，被竖着拉满全屏）
  const snd = await stage.evaluate(() => { const r = document.querySelector('.sound')!.getBoundingClientRect(); return { h: Math.round(r.height), gap: Math.round(innerHeight - r.bottom) }; });
  expect(snd.h).toBeLessThan(44);
  expect(snd.gap).toBeLessThan(20);
  await stage.waitForTimeout(400);
  await stage.screenshot({ path: join(SHOTS, 'stage-compact.png') });
  await expect.poll(() => stage.evaluate(() => window.kanshan.prefs.get().then((p) => p.stageBounds && [p.stageBounds.width, p.stageBounds.height]))).toEqual([470, 350]);

  // 关闭后再从桌宠打开：回到上次的位置与大小
  // 点击本身就会关闭窗口：Playwright 会把"页面已关闭"当错误抛出（同 window-regression.spec.ts），结果由下面的断言保证
  await stage.locator('.win-btn[data-act="close"]').dispatchEvent('click').catch(() => undefined);
  await expect.poll(() => app.windows().some((p) => p.url().includes('stage.html') && !p.isClosed())).toBe(false);
  const pet = await windowByPath('pet');
  await pet.evaluate(() => window.kanshan.stage.open());
  await windowByPath('stage');
  await expect.poll(async () => { const b = await stageBounds(); return [b.width, b.height]; }).toEqual([470, 350]);
});
