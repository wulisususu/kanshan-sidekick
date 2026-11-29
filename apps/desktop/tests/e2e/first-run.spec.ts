/**
 * 零门槛首启（冲刺人气奖的产品策略）：下载打开即直连真实服务，不填体验码、不默认落入演示。
 * 这里不连线上服务器（不消耗真实额度）：用 KANSHAN_API_BASE 指向本机桩服务，模拟线上后端的会话 / 额度接口。
 * A. 没有 KANSHAN_API_MODE / KANSHAN_MOCK_SCENARIO → 默认真实模式；匿名 deviceId 领会话、不带体验码；
 *    首启不自动弹任何向导；设置里只有「服务连接 / 今日剩余额度」，界面上看不到“体验码 / 演示模式 / 去连接”。
 * B. 服务连不上 → 设置如实显示离线，并说明岛上的本地陪伴照常可用；仍然不出现体验码 / 演示门槛。
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DesktopBridge } from '../../src/shared/ipc';

declare global {
  interface Window {
    kanshan: DesktopBridge;
  }
}

const SHOTS = process.env.KANSHAN_SHOTS ?? join(tmpdir(), 'kanshan-shots');

function launchEnv(apiBase: string): Record<string, string> {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  delete env.ELECTRON_RUN_AS_NODE;
  // 普通用户的打包运行：不给任何模式开关
  delete env.KANSHAN_API_MODE;
  delete env.KANSHAN_MOCK_SCENARIO;
  delete env.KANSHAN_ACCESS_CODE;
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-first-run-'));
  env.KANSHAN_API_BASE = apiBase;
  env.NO_PROXY = '127.0.0.1,localhost';
  return env;
}

async function windowOf(app: ElectronApplication, name: string): Promise<Page> {
  for (let i = 0; i < 150; i++) {
    const w = app.windows().find((p) => p.url().includes(`${name}.html`) && !p.isClosed());
    if (w) return w;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${name} window not found`);
}

const meta = () => ({ requestId: `req_${Date.now()}`, dataMode: 'live', servedAt: new Date().toISOString() });

/** 线上后端的桩：健康检查、匿名会话、额度；其他接口如实返回“暂不可用”（这条用例不发任务） */
function stubBackend() {
  const sessions: Record<string, unknown>[] = [];
  const server: Server = createServer(async (req: IncomingMessage, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const url = req.url ?? '';
    if (req.method === 'GET' && url.startsWith('/api/v1/health')) return send(200, { data: { status: 'ok', version: 'stub', now: new Date().toISOString() }, meta: meta() });
    if (req.method === 'POST' && url.startsWith('/api/v1/sessions')) {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      sessions.push(JSON.parse(raw || '{}'));
      return send(200, {
        data: { sessionToken: `stub-token-${sessions.length}`, expiresAt: new Date(Date.now() + 3600_000).toISOString(), features: { dailyBrief: true, highVote: true, quickAsk: true, decision: true, oauth: false } },
        meta: meta(),
      });
    }
    if (req.method === 'GET' && url.startsWith('/api/v1/usage')) {
      return send(200, {
        data: {
          day: '2026-11-29',
          timeZone: 'Asia/Shanghai',
          degraded: false,
          resources: [
            { key: 'generalModel', limit: 500, used: 20, remaining: 380, scope: 'global' },
            { key: 'askDevice', limit: 40, used: 2, remaining: 38, scope: 'device' },
            { key: 'decisionDevice', limit: 12, used: 1, remaining: 11, scope: 'device' },
          ],
        },
        meta: meta(),
      });
    }
    return send(503, { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'stub', retryable: true }, meta: meta() });
  });
  return { server, sessions };
}

const GATE_WORDS = /体验码|演示模式|未连接真实服务|去连接|首次使用向导/;

test('A：默认直连真实服务——匿名领会话、不弹向导、设置里只有连接状态和今日剩余额度', async () => {
  const { server, sessions } = stubBackend();
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv(`http://127.0.0.1:${(server.address() as AddressInfo).port}`) });
  try {
    const pet = await windowOf(app, 'pet');
    const info = await pet.evaluate(() => window.kanshan.app.info());
    expect(info.apiMode).toBe('http');
    expect(info.mockScenario).toBeNull();
    // 启动即用匿名 deviceId 领会话：不带体验码、不申请演示
    await expect.poll(() => sessions.length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(sessions[0]).toMatchObject({ demoMode: false });
    expect(typeof sessions[0].deviceId).toBe('string');
    expect(sessions[0]).not.toHaveProperty('accessCode');
    // 首启不自动弹任何向导（旧版 3 秒后会弹）
    await pet.waitForTimeout(5000);
    expect(app.windows().some((p) => p.url().includes('panel.html') && !p.isClosed())).toBe(false);
    expect((await pet.evaluate(() => window.kanshan.prefs.get())).useRealService).toBe(true);

    // 设置：服务连接（已连接）+ 今日剩余额度；没有体验码输入框、演示模式开关、首次使用向导入口
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
    const panel = await windowOf(app, 'panel');
    await expect(panel.getByText('已连接')).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByTestId('quota-left')).toHaveText('随手问还剩 38 次 · 帮我拿主意还剩 11 次');
    await expect(panel.getByRole('textbox', { name: '体验码' })).toHaveCount(0);
    await expect(panel.getByRole('switch', { name: /演示模式|连接真实服务/ })).toHaveCount(0);
    expect(await panel.locator('body').innerText()).not.toMatch(GATE_WORDS);
    await panel.screenshot({ path: join(SHOTS, 'first-run-settings.png') });
    await panel.getByRole('button', { name: '关于看山' }).click();
    await expect(panel.getByText('服务状态')).toBeVisible();
    expect(await panel.locator('body').innerText()).not.toMatch(GATE_WORDS);
    // 功能页顶部也没有“演示数据 · 未连接真实服务 · 去连接”横幅
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
    await expect(panel.getByLabel('输入问题')).toBeVisible();
    await expect(panel.getByTestId('demo-strip')).toHaveCount(0);
    expect(await panel.locator('body').innerText()).not.toMatch(GATE_WORDS);
  } finally {
    await app.close();
    server.close();
  }
});

test('B：服务连不上——如实显示离线，本地陪伴照常；不出现体验码 / 演示门槛', async () => {
  // 先占一个端口再关掉：保证这个地址一定连不上
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  const app = await electron.launch({ args: [resolve('.'), '--no-sandbox'], env: launchEnv(`http://127.0.0.1:${port}`) });
  try {
    const pet = await windowOf(app, 'pet');
    expect((await pet.evaluate(() => window.kanshan.app.info())).apiMode).toBe('http');
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'settings' }));
    const panel = await windowOf(app, 'panel');
    await expect(panel.getByText('离线')).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByText(/连不上看山服务，请检查网络。岛上的运动公园、听雨亭和心事剧场照常能玩/)).toBeVisible();
    await expect(panel.getByRole('button', { name: '重新检测' })).toBeVisible();
    await expect(panel.getByTestId('quota-left')).toHaveCount(0);
    expect(await panel.locator('body').innerText()).not.toMatch(GATE_WORDS);
    await panel.screenshot({ path: join(SHOTS, 'first-run-offline.png') });
  } finally {
    await app.close();
  }
});
