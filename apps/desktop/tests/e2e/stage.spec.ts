/**
 * 「谢邀·入戏」水彩小岛窗口（V3.0 Milestone 5，Mock 模式，Linux / Xvfb）。
 * 覆盖：桌宠菜单入口与老菜单并存、独立不透明窗口的安全边界与几何（默认 / 最小 / 记忆 / 展开缩回 / 紧凑）、
 * 6 处地标挂载真实业务页面、颠球最高分写入 prefs.juggleBest。
 * 拖边缩放的光标与手感、真实 GPU 帧率需要 Windows 真机验证，这里不覆盖。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DesktopBridge } from '../../src/shared/ipc';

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

const stageBounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('stage.html'))!.getBounds());

test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-e2e-stage-'));
  env.KANSHAN_MOCK_SCENARIO = 'default';
  env.KANSHAN_DISABLE_ONBOARDING = '1';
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
  // 看山报里的真实数据（Mock 后端）已经渲染出条目
  await stage.evaluate(() => window.__stage.open('matou'));
  await expect(stage.locator('.paper--open .xy-live .list-item').first()).toBeVisible({ timeout: 20_000 });
  await stage.keyboard.press('Escape');
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 20_000 });
});

test('第二档：分岔剧场 → 帮我拿主意；同路人小屋 → 说说心事 / 看山记得', async () => {
  const stage = await readyStage();
  await stage.evaluate(() => window.__stage.open('fencha'));
  const room = stage.locator('.room--live');
  await expect(room).toBeVisible({ timeout: 30_000 });
  await expect(room.locator('.page__title')).toContainText('帮我拿主意');
  await stage.waitForTimeout(600);
  await stage.screenshot({ path: join(SHOTS, 'stage-room-decision.png') });
  await room.getByRole('button', { name: '回到岛上' }).click();
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });

  await stage.evaluate(() => window.__stage.open('tonglu'));
  await expect(room).toBeVisible({ timeout: 30_000 });
  await expect(room.getByRole('tab', { name: '说说心事' })).toHaveAttribute('aria-selected', 'true');
  await expect(room.locator('.page__title')).toContainText('随手问');
  await room.getByRole('tab', { name: '看山记得' }).click();
  await expect(room.locator('.page__title')).toContainText('看山记得');
  await stage.waitForTimeout(600);
  await stage.screenshot({ path: join(SHOTS, 'stage-room-memory.png') });
  await stage.keyboard.press('Escape');
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
});

test('听雨亭陪坐不弹任何功能窗', async () => {
  const stage = await readyStage();
  await stage.evaluate(() => window.__stage.open('rain'));
  await stage.waitForFunction(() => !document.querySelector<HTMLElement>('.sit-back')!.hidden, null, { timeout: 30_000 });
  await expect(stage.locator('.paper--open, .room--live')).toHaveCount(0);
  await stage.evaluate(() => window.__stage.back());
  await stage.waitForFunction(() => window.__stage.mode() === 'home', null, { timeout: 30_000 });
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
