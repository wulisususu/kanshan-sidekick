/**
 * 首次使用闭环（P0）e2e：
 * A. 默认（mock-only）启动 → 3 秒后自动弹出引导 → 选「使用演示数据」→ 各页面出现演示提示条 →
 *    可从提示条 / 设置重新进入向导；prefs.useRealService 运行时切换生效模式。
 * B. 服务地址不可达 → 引导显示「未就绪」+ 重试，「开始体验」保持禁用，「使用演示数据」仍可用。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-onboard-'));
  env.KANSHAN_MOCK_SCENARIO = 'default';
  env.NO_PROXY = '127.0.0.1,localhost';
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
    const w = app.windows().find((p) => p.url().includes('panel.html'));
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('panel window not found');
}

test('A：自动弹出引导 → 演示数据 → 全局提示条 → 运行时切换真实模式', async () => {
  // 本地桩只服务健康检查（探测可达），不承载业务请求——切换断言只看 AppInfo，不发任务。
  const stub = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"data":{"status":"ok"}}');
  });
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  const port = (stub.address() as AddressInfo).port;
  const env = launchEnv();
  env.KANSHAN_API_BASE = `http://127.0.0.1:${port}`;
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env });
  try {
    const pet = await petOf(app);
    // 首启 3 秒后自动打开引导面板
    await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html')), { timeout: 12_000 }).toBe(true);
    const panel = await panelOf(app);
    await expect(panel.getByRole('heading', { name: '欢迎使用看山' })).toBeVisible();
    await expect(panel.getByTestId('onboard-看山服务')).toContainText('可达', { timeout: 10_000 });
    // 体验码未填写：主按钮禁用
    await expect(panel.getByTestId('onboard-体验码')).toContainText('未填写');
    await expect(panel.getByRole('button', { name: '开始体验' })).toBeDisabled();

    // 选择演示数据：面板随后关闭（点击本身触发），容许派发后页面关闭的竞态
    await panel.getByRole('button', { name: '使用演示数据' }).click().catch(() => undefined);
    await expect.poll(() => app.windows().every((p) => !p.url().includes('panel.html') || p.isClosed())).toBe(true);
    const prefs1 = await pet.evaluate(() => window.kanshan.prefs.get());
    expect(prefs1.onboardedAt).not.toBeNull();
    expect(prefs1.useRealService).toBe(false);
    expect(prefs1.demoMode).toBe(true);

    // 打开任一功能页：全局演示提示条可见，点击进入向导
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
    const panel2 = await panelOf(app);
    const strip = panel2.getByTestId('demo-strip');
    await expect(strip).toBeVisible();
    await expect(strip).toContainText('演示数据 · 未连接真实服务');
    await strip.click();
    await expect(panel2.getByRole('heading', { name: '欢迎使用看山' })).toBeVisible();

    // 运行时切换必须同时关闭 demoMode，否则演示开关会把真实模式压回 mock
    const mode = await pet.evaluate(async () => {
      const r = await window.kanshan.prefs.set({ useRealService: true, demoMode: false });
      if (!r.ok) throw new Error(r.message);
      return window.kanshan.app.info();
    });
    expect(mode.apiMode).toBe('http');
    expect(mode.serviceForced).toBe(false);
    await pet.evaluate(() => window.kanshan.prefs.set({ useRealService: false }));

    // 设置页：服务连接区 + 首次使用向导入口
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
    const settings = await panelOf(app);
    await expect(settings.getByRole('switch', { name: '连接真实服务' })).toBeVisible();
    await expect(settings.getByRole('button', { name: '填写', exact: true })).toBeVisible();
    await settings.getByRole('button', { name: '首次使用向导' }).click();
    await expect(settings.getByRole('heading', { name: '欢迎使用看山' })).toBeVisible();
  } finally {
    await app.close();
    stub.close();
  }
});

test('B：服务不可达时「开始体验」禁用、可重试，演示数据可选', async () => {
  const env = launchEnv();
  env.KANSHAN_API_BASE = 'http://127.0.0.1:9'; // 关闭的端口：连接立即被拒
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env });
  try {
    await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html')), { timeout: 12_000 }).toBe(true);
    const panel = await panelOf(app);
    await expect(panel.getByRole('heading', { name: '欢迎使用看山' })).toBeVisible();
    await expect(panel.getByTestId('onboard-看山服务')).toContainText('未就绪', { timeout: 10_000 });
    await expect(panel.getByRole('button', { name: '重试' })).toBeVisible();
    const start = panel.getByRole('button', { name: '开始体验' });
    await expect(start).toBeDisabled();
    // 演示数据始终可用
    await panel.getByRole('button', { name: '使用演示数据' }).click().catch(() => undefined);
    await expect.poll(() => app.windows().every((p) => !p.url().includes('panel.html') || p.isClosed())).toBe(true);
    const prefs = await petOf(app).then((p) => p.evaluate(() => window.kanshan.prefs.get()));
    expect(prefs.useRealService).toBe(false);
    expect(prefs.demoMode).toBe(true);
  } finally {
    await app.close();
  }
});

test('C：健康可达但会话未校验时不显示连接成功；领取会话后才允许开始体验', async () => {
  const stub = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url?.includes('/api/v1/health')) {
      res.end('{"data":{"status":"ok","version":"stub","now":"2026-11-17T00:00:00Z"}}');
      return;
    }
    if (req.url?.includes('/api/v1/sessions')) {
      res.end('{"data":{"sessionToken":"stub-token","expiresAt":"2099-01-01T00:00:00.000Z","features":{"dailyBrief":true,"highVote":true,"quickAsk":true,"decision":true,"oauth":true}}}');
      return;
    }
    if (req.url?.includes('/api/v1/usage')) {
      res.end('{"data":{"day":"2026-11-17","timeZone":"Asia/Shanghai","resources":[],"degraded":false}}');
      return;
    }
    res.statusCode = 404;
    res.end('{"error":{"code":"NOT_FOUND","message":"not found","retryable":false}}');
  });
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  const port = (stub.address() as AddressInfo).port;
  const env = launchEnv();
  env.KANSHAN_API_BASE = `http://127.0.0.1:${port}`;
  env.KANSHAN_ACCESS_CODE = 'test_access_code_123456';
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env });
  try {
    await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html')), { timeout: 12_000 }).toBe(true);
    const panel = await panelOf(app);
    await expect(panel.getByTestId('onboard-看山服务')).toContainText('可达', { timeout: 10_000 });
    await expect(panel.getByTestId('onboard-会话校验')).toContainText('就绪', { timeout: 10_000 });
    const start = panel.getByRole('button', { name: '开始体验' });
    await expect(start).toBeEnabled();
    await start.click();
    await expect(panel.getByLabel('输入问题')).toBeVisible({ timeout: 10_000 });

    const prefs = await petOf(app).then((p) => p.evaluate(() => window.kanshan.prefs.get()));
    expect(prefs.useRealService).toBe(true);
    expect(prefs.demoMode).toBe(false);
    expect(prefs.onboardedAt).not.toBeNull();
    expect((await petOf(app).then((p) => p.evaluate(() => window.kanshan.app.info()))).apiMode).toBe('http');
  } finally {
    await app.close();
    stub.close();
  }
});

test('E：用户正在使用功能时引导不强切界面，只给可点的气泡提示', async () => {
  const env = launchEnv();
  env.KANSHAN_API_BASE = 'http://127.0.0.1:9'; // 无关紧要：本场景不验证连接，只看空闲判断
  delete env.KANSHAN_DISABLE_ONBOARDING;
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env });
  try {
    // 赶在 3 秒定时器之前进入随手问（模拟用户启动后立刻开始使用）
    const pet = await petOf(app);
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
    const panel = await panelOf(app);
    await expect(panel.getByLabel('输入问题')).toBeVisible();

    // 3 秒到点：不劫持当前面板（仍是随手问），桌宠上出现可点的引导气泡
    await panel.waitForTimeout(4500);
    await expect(panel.getByRole('heading', { name: '欢迎使用看山' })).toHaveCount(0);
    await expect(panel.getByLabel('输入问题')).toBeVisible();
    await expect(pet.getByText('第一次来？点这里 30 秒连上真实服务')).toBeVisible();

    // 引导未完成：偏好仍是演示模式，下次启动空闲时才会再弹
    const prefs = await pet.evaluate(() => window.kanshan.prefs.get());
    expect(prefs.onboardedAt).toBeNull();
  } finally {
    await app.close();
  }
});

test('D：设置里的连接开关先验证会话——失败保持演示并标“授权失效”，成功才切真实模式', async () => {
  // 会话接口可切换成败/成：先拒绝体验码，重试成功后再打开开关验证切换。
  let sessionsOk = false;
  const stub = createServer((req, res) => {
    if (req.url?.includes('/api/v1/health')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"data":{"status":"ok","version":"stub","now":"2026-11-17T00:00:00Z"}}');
      return;
    }
    if (req.url?.includes('/api/v1/sessions')) {
      if (sessionsOk) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"data":{"sessionToken":"stub-token","expiresAt":"2099-01-01T00:00:00.000Z","features":{"dailyBrief":true,"highVote":true,"quickAsk":true,"decision":true,"oauth":true}}}');
      } else {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end('{"error":{"code":"ACCESS_CODE_REQUIRED","message":"体验码无效","retryable":false}}');
      }
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":{"code":"NOT_FOUND","message":"not found","retryable":false}}');
  });
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
  const port = (stub.address() as AddressInfo).port;
  const env = launchEnv();
  env.KANSHAN_API_BASE = `http://127.0.0.1:${port}`;
  env.KANSHAN_ACCESS_CODE = 'test_access_code_123456';
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env });
  try {
    // 先用演示数据关掉自动弹出的向导，再进设置
    await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html')), { timeout: 12_000 }).toBe(true);
    const onboarding = await panelOf(app);
    await onboarding.getByRole('button', { name: '使用演示数据' }).click().catch(() => undefined);

    const pet = await petOf(app);
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
    const panel = await panelOf(app);
    const sw = panel.getByRole('switch', { name: '连接真实服务' });
    await expect(sw).toBeVisible();

    // 会话被拒：开关不落定，显示“授权失效”，仍处演示模式
    await sw.click();
    await expect(panel.getByText('授权失效')).toBeVisible({ timeout: 10_000 });
    let prefs = await pet.evaluate(() => window.kanshan.prefs.get());
    expect(prefs.useRealService).toBe(false);
    expect(prefs.demoMode).toBe(true);
    await expect(sw).not.toBeChecked();

    // 服务端恢复后重试通过（仍是演示模式，提示可连接），再打开开关：验证成功才提交真实模式
    sessionsOk = true;
    await panel.getByRole('button', { name: '重试' }).click();
    await expect(panel.getByText('验证通过，打开「连接真实服务」即可使用真实回答。')).toBeVisible({ timeout: 10_000 });
    await sw.click();
    await expect(panel.getByText('已连接且认证成功')).toBeVisible({ timeout: 10_000 });
    prefs = await pet.evaluate(() => window.kanshan.prefs.get());
    expect(prefs.useRealService).toBe(true);
    expect(prefs.demoMode).toBe(false);
    expect(await pet.evaluate(() => window.kanshan.app.info().then((i) => i.apiMode))).toBe('http');
  } finally {
    await app.close();
    stub.close();
  }
});
