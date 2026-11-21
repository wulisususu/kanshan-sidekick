import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import type { PanelRoute } from '../../src/shared/pet/animation';

async function launchApp() {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-window-e2e-'));
  env.KANSHAN_API_MODE = 'mock';
  env.KANSHAN_DISABLE_ONBOARDING = '1';
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.env.KANSHAN_E2E_APP_PATH ?? resolve('.'), '--no-sandbox'], env });
  await expect.poll(() => app.windows().some((p) => p.url().includes('pet.html'))).toBe(true);
  const pet = app.windows().find((p) => p.url().includes('pet.html'))!;
  return { app, pet };
}

test('桌宠菜单开合不改变窗口几何，功能页可以返回菜单再切换功能', async () => {
  const env: Record<string, string> = Object.fromEntries(Object.entries(process.env).filter((item): item is [string, string] => typeof item[1] === 'string'));
  env.KANSHAN_USER_DATA = mkdtempSync(join(tmpdir(), 'kanshan-window-e2e-'));
  env.KANSHAN_API_MODE = 'mock';
  env.KANSHAN_DISABLE_ONBOARDING = '1';
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [process.env.KANSHAN_E2E_APP_PATH ?? resolve('.'), '--no-sandbox'], env });
  try {
    await expect.poll(() => app.windows().some((p) => p.url().includes('pet.html'))).toBe(true);
    const pet = app.windows().find((p) => p.url().includes('pet.html'))!;
    const before = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('pet.html'))!;
      const handle = process.platform === 'win32' ? win.getNativeWindowHandle().readBigUInt64LE().toString() : '';
      return { bounds: win.getBounds(), owner: !!win.getParentWindow(), ownerVisible: win.getParentWindow()?.isVisible(), handle };
    });
    await pet.evaluate(() => window.kanshan.pet.setExpanded(true));
    const expanded = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('pet.html'))!.getBounds());
    expect(expanded).toEqual(before.bounds);
    if (process.platform === 'win32') {
      expect({ owner: before.owner, visible: before.ownerVisible }).toEqual({ owner: true, visible: false });
      expect(before.handle).toMatch(/^\d+$/);
      const script = `Add-Type 'using System; using System.Runtime.InteropServices; public class WindowOwnerProbe { [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint n); }'; [WindowOwnerProbe]::GetWindow([IntPtr]${before.handle}, 4).ToInt64()`;
      const nativeOwner = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
      expect(BigInt(nativeOwner)).toBeGreaterThan(0n);
    }
    await pet.evaluate(() => window.kanshan.pet.setExpanded(false));
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
    await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html'))).toBe(true);
    const panel = app.windows().find((p) => p.url().includes('panel.html'))!;
    // 这个点击本身就会经 returnToMenu 关掉面板窗口：点击派发成功的瞬间页面就可能被关闭，
    // Playwright 会把“页面已关闭”当作错误抛出（smoke.spec.ts 对“关闭面板”按钮同样处理）。
    // 点击是否真正生效由下面两条结果断言保证：桌宠菜单出现、选菜单项后面板重新打开。
    await panel.getByRole('button', { name: '返回', exact: true }).dispatchEvent('click').catch(() => undefined);
    await expect(pet.getByRole('menu', { name: '看山快捷菜单' })).toBeVisible();
    await pet.getByRole('menuitem', { name: /今日看山报/ }).click();
    await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html') && !p.isClosed())).toBe(true);
  } finally {
    await app.close();
  }
});

test('任务栏探针：所有_owned_窗口都没有 WS_EX_APPWINDOW，高频开合菜单窗口几何纹丝不动', async () => {
  const { app, pet } = await launchApp();
  try {
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
    await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html'))).toBe(true);
    // 面板页面出现 ≠ 面板已显示（加载完才 show）：等主进程确认可见，否则清单里 panel.visible 偶尔是 false
    await expect
      .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().endsWith('panel.html') && w.isVisible())))
      .toBe(true);
    // 面板可见后再取窗口清单（预热/隐藏的 owner 也一并探测）
    const wins = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => ({
        url: w.webContents.getURL().split('/').pop(),
        visible: w.isVisible(),
        size: w.getSize().join('x'),
        handle: process.platform === 'win32' ? w.getNativeWindowHandle().readBigUInt64LE().toString() : '',
        owner: !!w.getParentWindow(),
      })),
    );
    expect(wins.some((w) => w.url === 'pet.html')).toBe(true);
    expect(wins.some((w) => w.url === 'panel.html' && w.visible)).toBe(true);
    if (process.platform === 'win32') {
      // 有 URL 的业务窗口（pet/panel/game）都不该带 WS_EX_APPWINDOW（0x40000）：带了任务栏就会给独立按钮。
      // 隐藏 owner 没有 URL 且不是 owned 业务窗口，不放进原生探针；pet/panel/game 的 owner 由下面统一断言。
      const probed = wins.filter((w) => !!w.url);
      expect(probed.length).toBeGreaterThanOrEqual(2); // pet + panel
      const script = `Add-Type 'using System; using System.Runtime.InteropServices; public class WinStyleProbe { [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int i); }'; @(${probed.map((w) => w.handle).join(',')}) | ForEach-Object { [WinStyleProbe]::GetWindowLongPtr([IntPtr]$_, -20) }`;
      const styles = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' })
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((s) => BigInt(s));
      expect(styles.length).toBe(probed.length);
      for (const s of styles) expect(s & 0x40000n).toBe(0n);
      for (const w of probed) expect(w.owner).toBe(true); // owner 丢失同样会回归出任务栏按钮
    }
    // 高频开合菜单：任何一帧移动/缩放原生窗口都会在这里暴露（双影的根因层）
    const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('pet.html'))!.getBounds());
    for (let i = 0; i < 10; i++) {
      await pet.evaluate(() => window.kanshan.pet.setExpanded(true));
      await pet.evaluate(() => window.kanshan.pet.setExpanded(false));
    }
    const after = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('pet.html'))!.getBounds());
    expect(after).toEqual(before);
  } finally {
    await app.close();
  }
});

test('每个功能首页左上角都能返回快捷菜单', async () => {
  const { app, pet } = await launchApp();
  try {
    const routes: [PanelRoute, string][] = [
      ['quick-ask', '随手问'],
      ['decision', '帮我拿主意'],
      ['daily-brief', '今日看山报'],
      ['playground', '游乐场'],
      ['memory', '看山记得'],
      ['settings', '设置'],
      ['favorites', '我的知乎收藏'],
    ];
    for (const [route, title] of routes) {
      await pet.evaluate((r) => window.kanshan.pet.openPanel({ route: r }), route);
      await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html') && !p.isClosed())).toBe(true);
      const panel = app.windows().find((p) => p.url().includes('panel.html') && !p.isClosed())!;
      const page = panel.getByRole('region', { name: title });
      await expect(page.getByRole('button', { name: '返回', exact: true })).toBeVisible();
      // 返回会立即关闭面板窗口，点击派发可能以“页面已关闭”结束；用菜单是否出现验证结果。
      await page.getByRole('button', { name: '返回', exact: true }).dispatchEvent('click').catch(() => undefined);
      await expect(pet.getByRole('menu', { name: '看山快捷菜单' })).toBeVisible();
      await pet.keyboard.press('Escape');
      await expect(pet.getByRole('menu', { name: '看山快捷菜单' })).toBeHidden();
    }
  } finally {
    await app.close();
  }
});

test('颠球退出后，桌宠恢复可点击并能再次打开菜单', async () => {
  const { app, pet } = await launchApp();
  try {
    await pet.evaluate(() => window.kanshan.pet.openPanel({ route: 'quick-ask' }));
    await expect.poll(() => app.windows().some((p) => p.url().includes('panel.html') && !p.isClosed())).toBe(true);
    const panel = app.windows().find((p) => p.url().includes('panel.html') && !p.isClosed())!;
    await panel.evaluate(() => window.kanshan.panel.startJuggle());
    await expect.poll(() => app.windows().some((p) => p.url().includes('game.html') && !p.isClosed())).toBe(true);
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('game.html'))?.close();
    });
    const panelVisible = () => app.evaluate(({ BrowserWindow }) => {
      const p = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('panel.html'));
      return p ? p.isVisible() : false;
    });
    await expect.poll(panelVisible).toBe(true);

    const box = await pet.getByTestId('pet').boundingBox();
    if (!box) throw new Error('no pet box');
    const clickPet = () => pet.mouse.click(box.x + box.width / 2, box.y + box.height * 0.6);
    await clickPet();
    await expect.poll(panelVisible).toBe(false);
    await clickPet();
    await expect(pet.getByRole('menu', { name: '看山快捷菜单' })).toBeVisible();
  } finally {
    await app.close();
  }
});
