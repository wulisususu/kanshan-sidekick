/**
 * 主进程入口。负责：三窗口、IPC、任务运行时、本地存储、托盘与快捷键。
 * 渲染进程不直接访问网络、Node 或密钥；所有能力经 preload 的具名方法进入这里。
 */
import { app, BrowserWindow, globalShortcut, ipcMain, nativeImage, net, powerMonitor, safeStorage, screen, Tray, Menu } from 'electron';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { IPC, type AppInfo, type JuggleResult, type LaterCard, type PrefsResult, type SessionProbe } from '../shared/ipc';
import { probeService } from './api/service-mode';
import { isTerminal, type ApiResult } from '../shared/api/types';
import type { ServiceStatus } from '../shared/pet/animation';
import { dueReminders, localDay } from '../shared/memory';
import { doneBubbleText } from '../shared/people';
import { inviteDue } from '../shared/heart';
import { heartStories } from './heart';
import type { TaskView } from '../shared/task/model';
import { completeOutfits, handleAssetProtocol, registerAssetScheme, resolveAssetSets } from './assets';
import { ACCESS_CODE_RE, AccessCodeStore } from './store/access-code-store';
import { PERSONAL_KEY_RE } from './favorites/personal-key-store';
import { effectiveOutfit, type Outfit } from '../shared/pet/outfit';
import { HttpApiClient } from './api/http-client';
import { ServiceMonitor } from './api/service-monitor';
import { TaskRuntime } from './api/task-runtime';
import { SessionRecorder } from './store/session-recorder';
import { SessionStore, type SessionState } from './store/session-store';
import { MemoryStore } from './store/memory';
import { DraftStore, isDraftKey } from './store/draft-store';
import { QaHistoryStore } from './store/qa-history';
import { loadDeviceId, PrefsStore } from './store/prefs';
import * as v from './validate';
import { WindowManager } from './windows';
import { favKey } from '../shared/companion/favorites';
import { buildFavoritesContext } from '../shared/companion/chat';
import { TEXT_LIMIT } from '../shared/text/limit';
import { PersonalZhihuDirectClient } from './favorites/direct-client';
import { LocalFavoritesStore } from './favorites/local-store';
import { PersonalZhihuKeyStore } from './favorites/personal-key-store';
import { FavoritesService } from './favorites/service';
import { CompanionEngine } from './companion/engine';
import { DiscoverService } from './companion/discover';

registerAssetScheme();

// 测试 / 多实例调试用：隔离本地数据目录
if (process.env.KANSHAN_USER_DATA) app.setPath('userData', process.env.KANSHAN_USER_DATA);

if (!app.requestSingleInstanceLock()) app.quit();

const isDev = !app.isPackaged;
/** 内置默认服务地址：下载打开即直连（匿名 deviceId 自动领会话，不填体验码），环境变量可覆盖。 */
const DEFAULT_API_BASE = 'https://kanshan.wulisu.top';
const API_BASE = process.env.KANSHAN_API_BASE?.trim() || null;
/** 生效服务地址（env 覆盖 > 内置默认）。 */
const apiBase = () => API_BASE ?? DEFAULT_API_BASE;
let prefs: PrefsStore;
let windows: WindowManager;
let deviceId = '';
let memory: MemoryStore;
let drafts: DraftStore;
let qaHistory: QaHistoryStore;
let runtime: TaskRuntime;
/** 跨重启恢复：加密保存会话 token 与进行中任务（只在连接真实后端时使用）。 */
let sessionStore: SessionStore | null = null;
let sessionState: SessionState = { token: null, tasks: [] };
let recorder: SessionRecorder | null = null;

/** 保存会话与进行中任务（防抖；退出时立即保存）。安全存储不可用时 SessionStore 什么都不写。 */
function persistSession(immediate = false): void {
  recorder?.persist(immediate);
}
let service: ServiceMonitor;
let tray: Tray | null = null;
let httpClient: HttpApiClient;
let availableOutfits: Outfit[] = [];
let accessStore: AccessCodeStore | null = null;
/** 主动式收藏陪伴：三轨收藏、相似发现、闲时主动冒泡（本地零模型推理）。 */
let localFavs: LocalFavoritesStore;
let favorites: FavoritesService;
let discovery: DiscoverService;
let companion: CompanionEngine;
const ENV_ACCESS_CODE = process.env.KANSHAN_ACCESS_CODE?.trim() || null;
let accessCode: string | null = null;
let accessSource: AppInfo['accessCode'] = 'none';

const client = () => httpClient;

const platformName = (): 'windows' | 'macos' | 'linux' =>
  process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';

function cipherAvailable(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  // Linux 的 basic_text 后端等同明文，不接受（INTERACTION_MAP 13）
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return false;
  return true;
}

function appInfo(): AppInfo {
  return {
    version: app.getVersion(),
    platform: process.platform,
    apiMode: client().mode,
    apiBase: apiBase(),
    serviceForced: true,
    assetsAvailable: effectiveOutfit(prefs.get().outfit, availableOutfits) !== null,
    outfits: availableOutfits,
    accessCode: accessSource,
    safeStorageAvailable: memory.available(),
    selectionCopySupported: false,
    isDev,
  };
}

/**
 * 真实领取一次会话，作为“可连接”的校验（匿名 deviceId 即可，不需要体验码；有应急体验码时一并带上）。
 * 使用一次性客户端，不影响当前会话；超时由 AbortSignal 控制。
 */
async function probeRealSession(): Promise<SessionProbe> {
  const started = Date.now();
  const client = new HttpApiClient({
    baseUrl: apiBase(),
    fetch: (input, init) => net.fetch(input, { ...init, signal: AbortSignal.timeout(5000) }),
    sessionRequest: () => ({ deviceId, appVersion: app.getVersion(), platform: platformName(), demoMode: false, ...(accessCode ? { accessCode } : {}) }),
  });
  const r = await client.ensureSession();
  const elapsed = Date.now() - started;
  if (r.ok) {
    if (!r.data || typeof r.data.sessionToken !== 'string' || !r.data.sessionToken) {
      return { ok: false, latencyMs: elapsed, reason: 'server', message: '服务返回的会话不完整' };
    }
    return { ok: true, latencyMs: elapsed, reason: null };
  }
  const reason: NonNullable<SessionProbe['reason']> =
    r.error.code === 'ACCESS_CODE_REQUIRED'
      ? 'access-code'
      : r.error.code === 'RATE_LIMITED' || r.error.code === 'QUOTA_EXHAUSTED'
        ? 'quota'
        : r.error.code === 'NETWORK_ERROR' && elapsed >= 4500
          ? 'timeout'
          : r.error.code === 'NETWORK_ERROR'
            ? 'network'
            : 'server';
  return { ok: false, latencyMs: elapsed, reason, message: r.error.message };
}

// ---------- 快捷键 ----------

let registeredQuickAsk: string | null = null;

function registerQuickAsk(accel: string | null): boolean {
  if (registeredQuickAsk) globalShortcut.unregister(registeredQuickAsk);
  registeredQuickAsk = null;
  if (!accel) return true;
  try {
    const ok = globalShortcut.register(accel, () => windows.openPanel({ route: 'quick-ask' }));
    if (ok) registeredQuickAsk = accel;
    return ok;
  } catch {
    return false;
  }
}

/** 键盘等价入口（P2）：桌宠本体不可聚焦、role=img，用固定全局快捷键打开快捷菜单。
 * 菜单自带方向键 / Enter / Esc 导航；被其他应用占用时静默跳过（设置页有说明）。 */
const MENU_SHORTCUT = 'CommandOrControl+Shift+M';
function registerMenuShortcut(): boolean {
  try {
    return globalShortcut.register(MENU_SHORTCUT, () => windows.sendPet({ type: 'open-menu' }));
  } catch {
    return false;
  }
}

// ---------- 偏好 ----------

function setPrefs(raw: unknown): PrefsResult {
  const patch = v.prefsPatch(raw);
  const current = prefs.get();
  if (!patch) return { ok: false, prefs: current, message: '设置值无效' };

  if (patch.quickAskShortcut !== undefined && patch.quickAskShortcut !== current.quickAskShortcut) {
    if (!registerQuickAsk(patch.quickAskShortcut)) {
      registerQuickAsk(current.quickAskShortcut);
      return { ok: false, prefs: current, message: `${patch.quickAskShortcut} 已经被系统或其他软件占用，换一个吧。` };
    }
  }
  if (patch.selectionShortcutEnabled === true) {
    return { ok: false, prefs: current, message: '这个版本还不能模拟复制（需要额外的系统能力，正在评估），先用拖放吧。' };
  }
  if (patch.launchAtLogin !== undefined && patch.launchAtLogin !== current.launchAtLogin) {
    if (process.platform === 'linux') return { ok: false, prefs: current, message: '没能设置开机启动：当前系统不支持由应用修改登录项。' };
    try {
      app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin });
      if (app.getLoginItemSettings().openAtLogin !== patch.launchAtLogin) throw new Error('rejected');
    } catch {
      return { ok: false, prefs: current, message: '没能设置开机启动：系统拒绝了这次修改。可以在系统设置的“登录项 / 启动应用”里手动添加。' };
    }
  }
  const next = prefs.update(patch);
  if (patch.alwaysOnTop !== undefined) windows.setAlwaysOnTop(patch.alwaysOnTop);
  return { ok: true, prefs: next };
}

// ---------- 任务 ----------

function taskResult(r: ApiResult<unknown>, view?: TaskView): ApiResult<TaskView> {
  if (!r.ok) return r;
  return { ok: true, data: view!, meta: r.meta };
}

function onTaskFinished(view: TaskView): void {
  if (view.status === 'succeeded') windows.sendPet({ type: 'celebrate' });
  if (view.answerProvider === 'general-model') service.markDegraded();
  if (windows.isPanelOpen() || !prefs.get().reminderBubbles) return;
  if (view.status === 'succeeded') {
    windows.sendPet({
      type: 'bubble',
      bubble: {
        id: `done-${view.taskId}`,
        kind: 'info',
        text: doneBubbleText(view),
        target: view.kind === 'decision' ? 'decision' : 'quick-ask',
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      },
    });
  }
}

// ---------- 提醒与回到电脑 ----------

let wasAway = false;
let greetedToday: string | null = null;

function checkReminders(): void {
  if (!prefs.get().reminderBubbles) return;
  const today = localDay(new Date());
  const r = memory.list();
  if (!r.ok) return;
  const due = dueReminders(r.data, today)[0];
  if (due) {
    memory.update(due.memoryId, { lastRemindedOn: today });
    windows.sendPet({ type: 'memory-due', memory: due });
  }
}

/** 晚间请帖（V5.0 模块 3.1）：19 点以后、桌宠空闲 / 用户刚回到电脑时递一次，每天最多一次（force = 设置页手动递） */
function sendInvite(force = false): void {
  const p = prefs.get();
  const now = new Date();
  const stage = windows.stage;
  const stageOpen = !!stage && !stage.isDestroyed() && stage.isVisible() && !stage.isMinimized();
  if (!force && !inviteDue({ now, lastInviteDay: p.lastInviteDay, reminderBubbles: p.reminderBubbles, idle: windows.isIdle(), stageOpen })) return;
  prefs.update({ lastInviteDay: localDay(now) });
  windows.sendPet({ type: 'invite' });
}

/** 主动陪伴的环境门控：只在到点后才读一次（空闲秒数、界面与任务状态）。 */
function companionEnv() {
  const stage = windows.stage;
  const stageActive = !!stage && !stage.isDestroyed() && stage.isVisible() && !stage.isMinimized();
  return {
    busyUi: windows.isPanelOpen() || !windows.isIdle() || stageActive,
    taskRunning: runtime.list().some((t) => !isTerminal(t.status)),
    serviceDown: service.current === 'offline' || service.current === 'unavailable',
    idleSec: powerMonitor.getSystemIdleTime(),
  };
}

function pollPresence(): void {
  // 复用这条 30 秒心跳：陪伴引擎内部每 60 秒才比较一次内存里的 nextTriggerAt，没到点零 I/O
  companion?.tick();
  const idle = powerMonitor.getSystemIdleTime();
  if (idle >= 30 * 60) wasAway = true;
  else if (wasAway && idle < 5) {
    wasAway = false;
    windows.sendPet({ type: 'greet' });
    checkReminders();
    // 刚回到电脑：问候之后过一会儿再递请帖，不和问候气泡挤在一起
    setTimeout(() => sendInvite(), 8_000);
    return;
  }
  // 桌宠活跃（用户最近几分钟动过电脑）且空闲时自然递出
  if (idle < 5 * 60) sendInvite();
}

// ---------- IPC ----------

function registerIpc(): void {
  const h = ipcMain.handle.bind(ipcMain);
  h(IPC.appInfo, () => appInfo());
  h(IPC.appQuit, () => app.quit());
  h(IPC.appOpenExternal, (_e, url: unknown) => (v.isZhihuUrl(url) ? windows.openExternal(url as string) : false));
  h(IPC.appProbeService, () => probeService(apiBase(), (input, init) => net.fetch(input, init)));
  h(IPC.appProbeSession, () => probeRealSession());
  h(IPC.appSetAccessCode, (_e, code: unknown) => {
    // 普通界面已没有体验码入口；保留给服务端应急开启 REQUIRE_ACCESS_CODE 时由维护者 / 启动器写入。
    if (!accessStore) return { ok: false, message: '存储还没准备好，稍后再试' };
    if (accessSource === 'env') return { ok: false, message: '体验码由环境变量 KANSHAN_ACCESS_CODE 提供，不能在这里修改' };
    if (code === null) {
      accessStore.clear();
      accessCode = null;
      accessSource = 'none';
    } else {
      const v = typeof code === 'string' ? code.trim() : '';
      if (!ACCESS_CODE_RE.test(v)) return { ok: false, message: '体验码格式不对（16 位以上的字母、数字、_ -）' };
      accessCode = v;
      accessSource = accessStore.save(v) ? 'saved' : 'session';
    }
    // 下次请求使用新的体验码重新领取会话。
    httpClient?.resetSession();
    return { ok: true, message: accessSource === 'session' ? '系统安全存储不可用：体验码只在本次运行有效' : undefined };
  });
  h(IPC.prefsGet, () => prefs.get());
  h(IPC.prefsSet, (_e, patch: unknown) => setPrefs(patch));
  h(IPC.prefsResetPet, () => windows.resetPetPosition());

  h(IPC.apiBrief, async (_e, limit: unknown) => service.observe(await client().brief(typeof limit === 'number' ? limit : 30)));
  h(IPC.apiPack, async (_e, limit: unknown) => service.observe(await client().pack(typeof limit === 'number' ? limit : 20)));
  h(IPC.apiUsage, async () => {
    const r = await client().usage();
    service.observeUsage(r);
    return r;
  });
  // 知乎账号绑定与收藏：token 只在服务端；绑定入口由主进程校验后交给系统浏览器，渲染进程拿不到入口地址以外的任何凭据。
  const bad = (message: string) => ({ ok: false as const, error: { code: 'VALIDATION_ERROR' as const, message, retryable: false }, status: 400 });
  h(IPC.apiZhihuAccount, () => client().zhihuAccount());
  h(IPC.apiZhihuBind, async () => {
    const r = await client().zhihuBind();
    if (!r.ok) return r;
    if (!v.isBindOpenUrl(r.data.openUrl)) return { ok: false as const, error: { code: 'INTERNAL_ERROR' as const, message: '服务返回的绑定地址不安全，已拒绝打开', retryable: false }, status: null };
    const opened = await windows.openExternal(r.data.openUrl);
    return { ...r, data: { ...r.data, opened } };
  });
  h(IPC.apiZhihuConfirm, async (_e, attemptId: unknown, accept: unknown) => {
    if (!v.isAttemptId(attemptId) || typeof accept !== 'boolean') return bad('请求不合法');
    const r = await client().zhihuConfirm(attemptId, accept);
    favorites.invalidateOauth();
    return r;
  });
  h(IPC.apiZhihuUnbind, async () => {
    const r = await client().zhihuUnbind();
    favorites.invalidateOauth();
    return r;
  });
  h(IPC.apiZhihuFavlists, () => client().zhihuFavlists());
  h(IPC.apiZhihuFavlistItems, (_e, favlistId: unknown, offset: unknown) =>
    v.isFavlistId(favlistId) && v.isOffset(offset) ? client().zhihuFavlistItems(favlistId, offset) : bad('请求不合法'),
  );
  h(IPC.apiZhihuRecent, () => client().zhihuRecent());
  h(IPC.apiPlan, async (_e, raw: unknown) => {
    const req = v.planRequest(raw);
    if (!req) return { ok: false, error: { code: 'VALIDATION_ERROR', message: '请求不合法', retryable: false }, status: 400 };
    return service.observe(await client().plan(req));
  });

  // 同一逻辑请求的网络重试复用同一个 Idempotency-Key（P1 重复提交）：
  // 请求因网络原因失败（可能已到达服务端）后，60 秒内完全相同的载荷重发带上原来的键——
  // 服务端已处理则返回同一任务（不重复建），没处理则当作新请求；成功后清除记忆，用户有意重问会得到新任务。
  const idemMemo = new Map<'ask' | 'decide', { question: string; conversationId: string | null; key: string; at: number }>();
  const idemKeyFor = (kind: 'ask' | 'decide', question: string, conversationId: string | null): string => {
    const now = Date.now();
    const memo = idemMemo.get(kind);
    if (memo && memo.question === question && memo.conversationId === conversationId && now - memo.at < 60_000) {
      memo.at = now;
      return memo.key;
    }
    const key = randomUUID();
    idemMemo.set(kind, { question, conversationId, key, at: now });
    return key;
  };
  const idemForget = (kind: 'ask' | 'decide', r: { ok: boolean; error?: { code: string } }) => {
    if (r.ok || r.error?.code !== 'NETWORK_ERROR') idemMemo.delete(kind);
  };

  h(IPC.taskAsk, async (_e, raw: unknown) => {
    const req = v.askRequest(raw);
    if (!req) return { ok: false, error: { code: 'VALIDATION_ERROR', message: '请求不合法', retryable: false }, status: 400 };
    const stamp = recorder?.stamp() ?? 0;
    const key = idemKeyFor('ask', req.question, req.conversationId ?? null);
    const r = service.observe(await client().ask(req, key));
    idemForget('ask', r);
    if (!r.ok) return r;
    recorder?.adopt(stamp, r.data.taskId);
    return taskResult(r, runtime.track(r.data, { kind: 'ask', question: req.question }, r.meta.dataMode));
  });
  h(IPC.taskDecide, async (_e, raw: unknown) => {
    const req = v.decisionRequest(raw);
    if (!req) return { ok: false, error: { code: 'VALIDATION_ERROR', message: '请求不合法', retryable: false }, status: 400 };
    const stamp = recorder?.stamp() ?? 0;
    const key = idemKeyFor('decide', req.question, null);
    const r = service.observe(await client().decide(req, key));
    idemForget('decide', r);
    if (!r.ok) return r;
    recorder?.adopt(stamp, r.data.taskId);
    return taskResult(r, runtime.track(r.data, { kind: 'decision', question: req.question, depth: req.depth, angles: req.angles, parentTaskId: req.parentTaskId, sourceContext: req.sourceContext, sourceUrl: req.sourceRef?.url ?? null }, r.meta.dataMode));
  });
  h(IPC.taskDeepen, async (_e, taskId: unknown) => {
    if (!v.isTaskId(taskId)) return { ok: false, error: { code: 'VALIDATION_ERROR', message: '请求不合法', retryable: false }, status: 400 };
    const parent = runtime.get(taskId);
    const stamp = recorder?.stamp() ?? 0;
    const r = service.observe(await client().deepen(taskId, 'full'));
    if (!r.ok) return r;
    recorder?.adopt(stamp, r.data.taskId);
    return taskResult(
      r,
      runtime.track(r.data, { kind: 'decision', question: parent?.question ?? '', depth: 'full', parentTaskId: taskId, sourceContext: parent?.sourceContext ?? null, sourceUrl: parent?.sourceUrl ?? null, angles: parent?.angles, evidence: parent?.evidence }, r.meta.dataMode),
    );
  });
  h(IPC.taskCancel, async (_e, taskId: unknown) => {
    if (!v.isTaskId(taskId)) return { ok: false, error: { code: 'VALIDATION_ERROR', message: '请求不合法', retryable: false }, status: 400 };
    return service.observe(await runtime.cancel(taskId));
  });
  h(IPC.taskList, () => {
    const live = runtime.list();
    const liveIds = new Set(live.map((t) => t.taskId));
    return [...live, ...qaHistory.views().filter((t) => !liveIds.has(t.taskId))].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
  h(IPC.qaHistoryRemove, (_e, conversationId: unknown) => {
    if (typeof conversationId !== 'string' || !conversationId) return 0;
    const removed = qaHistory.remove(conversationId);
    runtime.forgetConversation(conversationId);
    return removed;
  });
  h(IPC.qaHistoryClearAll, () => {
    const removed = qaHistory.clearAll();
    runtime.forgetTerminalAsk();
    return removed;
  });
  h(IPC.taskForgetLocal, () => {
    // 用户清除本地恢复记录：取消等待中的保存并删掉文件。正在进行的任务继续在本次运行里显示，
    // 但不再写回恢复记录；之后续期也不写 token，直到用户发起新任务（见 SessionRecorder）。
    sessionState = { token: null, tasks: [] };
    if (recorder) recorder.forget();
    else sessionStore?.clear();
  });
  h(IPC.taskResync, (_e, taskId: unknown) => (v.isTaskId(taskId) ? runtime.resync(taskId) : undefined));

  h(IPC.serviceStatus, () => service.current);

  h(IPC.petLayout, () => windows.layout());
  h(IPC.petExpand, (_e, expanded: unknown) => windows.setExpanded(expanded === true));
  h(IPC.petFocusable, (_e, focusable: unknown) => windows.setPetFocusable(focusable === true));
  h(IPC.petOpenPanel, (_e, raw: unknown) => {
    const req = v.panelOpen(raw);
    if (req) windows.openPanel(req);
  });
  h(IPC.petTogglePanel, () => windows.togglePanel());
  ipcMain.on(IPC.petPrewarmPanel, () => windows.prewarmPanel());
  ipcMain.on(IPC.petIgnoreMouse, (e, ignore: unknown) => windows.setIgnoreMouse(BrowserWindow.fromWebContents(e.sender), ignore === true));
  ipcMain.on(IPC.petDragBy, (_e, dx: unknown, dy: unknown) => windows.dragBy(Number(dx), Number(dy)));
  ipcMain.on(IPC.petDragEnd, () => windows.dragEnd());
  ipcMain.on(IPC.petContextMenu, () => windows.popupContextMenu());
  ipcMain.on(IPC.petVisible, () => undefined);

  ipcMain.on(IPC.panelReady, () => windows.panelDidLoad());
  ipcMain.on(IPC.panelClose, () => windows.closePanel());
  ipcMain.on(IPC.panelReturnToMenu, () => windows.returnToMenu());
  h(IPC.panelStartJuggle, () => windows.startGame());

  ipcMain.on(IPC.gameIgnoreMouse, (e, ignore: unknown) => windows.setIgnoreMouse(BrowserWindow.fromWebContents(e.sender), ignore === true));
  ipcMain.on(IPC.gameEnd, (_e, raw: unknown) => {
    const r = raw as JuggleResult;
    windows.endGame({ best: Number(r?.best) || 0, combo: Number(r?.combo) || 0, drops: Number(r?.drops) || 0 });
  });
  h(IPC.gameArena, () => windows.gameArena());
  h(IPC.gameLaterCards, async (): Promise<LaterCard[]> => {
    // 掉落卡只取已缓存热榜（接口规范第 1 节）：从最近一次 /brief 结果中取
    return lastBriefCards;
  });
  h(IPC.gameSaveLater, (_e, card: unknown) => {
    const c = card as LaterCard;
    if (!c || typeof c.title !== 'string' || !v.isZhihuUrl(c.url)) return;
    const later = [{ title: c.title.slice(0, 200), url: c.url, savedAt: new Date().toISOString() }, ...prefs.get().laterCards].slice(0, 50);
    prefs.update({ laterCards: later });
  });

  // 「谢邀·入戏」水彩小岛窗口
  h(IPC.stageOpen, () => windows.openStage());
  h(IPC.stageToggleSize, () => windows.toggleStageSize());
  h(IPC.stageState, () => windows.stageState());
  ipcMain.on(IPC.stageMinimize, () => windows.minimizeStage());
  ipcMain.on(IPC.stageClose, () => windows.closeStage());
  h(IPC.stageInvite, () => sendInvite(true));
  // 心事剧场：危机表达在 heartStories 里再拦一次（不调任何接口）；补充句只用于这一次请求，不写任何存储
  h(IPC.heartStories, (_e, mood: unknown, note: unknown) => heartStories(mood, note, { client: client() }));

  // ---------- 三轨收藏与主动陪伴 ----------
  // 个人 Access Secret：只进不出。渲染进程只能拿到 PersonalKeyStatus；密钥不写日志、不发给看山后端。
  h(IPC.favOverview, () => favorites.overview());
  h(IPC.favRecent, () => favorites.recent());
  h(IPC.favFavlists, () => favorites.favlists());
  h(IPC.favFavlistItems, (_e, favlistId: unknown, offset: unknown) =>
    v.isFavlistId(favlistId) && v.isOffset(offset) ? favorites.favlistItems(favlistId, offset) : { items: [], remote: null, remoteError: { code: 'VALIDATION_ERROR', message: '请求不合法' }, capturedAt: new Date().toISOString(), isEnd: true, nextOffset: null, total: null },
  );
  h(IPC.favLocalList, () => localFavs.list());
  h(IPC.favLocalAdd, (_e, raw: unknown) => {
    const d = v.localFavDraft(raw);
    return d ? localFavs.add(d) : { ok: false, message: '内容不合法' };
  });
  h(IPC.favLocalRemove, (_e, idOrUrl: unknown) => {
    if (typeof idOrUrl !== 'string' || !idOrUrl || idOrUrl.length > 2000) return false;
    const item = localFavs.list().find((i) => i.localId === idOrUrl || favKey(i) === idOrUrl || (i.url && favKey({ url: idOrUrl, title: '' }) === favKey(i)));
    if (!item) return false;
    favorites.dropLocalKey(favKey(item));
    return localFavs.remove(item.localId!);
  });
  h(IPC.favSavedKeys, () => localFavs.keys());
  h(IPC.favImportLater, () => localFavs.importLater(prefs.get().laterCards));
  h(IPC.favClearLocal, () => {
    localFavs.clear();
    favorites.clearSnapshot();
  });
  h(IPC.favChatContext, async (_e, question: unknown) => {
    if (typeof question !== 'string' || !question.trim() || Array.from(question).length > TEXT_LIMIT) return null;
    const { items, remote } = await favorites.chatItems();
    return buildFavoritesContext(question, items, { remote });
  });
  h(IPC.favKeyStatus, () => favorites.personalStatus());
  h(IPC.favKeySave, async (_e, secret: unknown) => {
    const s = typeof secret === 'string' ? secret.trim() : '';
    if (!PERSONAL_KEY_RE.test(s)) return { ok: false, status: favorites.personalStatus(), message: 'Access Secret 格式不对（16 位以上、不含空格）' };
    return favorites.savePersonalKey(s);
  });
  h(IPC.favKeyClear, () => favorites.clearPersonalKey());
  h(IPC.companionRecall, (_e, offset: unknown) => companion.recall(Number.isInteger(offset) && (offset as number) >= 0 && (offset as number) < 1000 ? (offset as number) : 0));
  h(IPC.companionDiscover, (_e, seeds: unknown, mode: unknown) => {
    const list = v.discoverSeeds(seeds);
    if (!list || !v.isDiscoverMode(mode)) return { opener: '', reason: '', suggestedPrompt: '', items: [], via: 'recall' };
    const c = prefs.get().companion;
    return discovery.discover({ seeds: list, focusKeywords: c.focusKeywords, excludeUrls: localFavs.list().map((i) => i.url).filter(Boolean), mode });
  });
  h(IPC.companionNudge, (_e, id: unknown) => (v.isNudgeId(id) ? companion.nudge(id) : null));
  h(IPC.companionFeedback, (_e, id: unknown, action: unknown) => {
    if (!v.isNudgeId(id) || !v.isFeedback(action)) return;
    const n = companion.feedback(id, action);
    // 「看看原帖」由主进程打开（只开知乎官方链接），渲染进程不需要拿到链接再回传
    if (n && action === 'open' && v.isZhihuUrl(n.seed.url)) void windows.openExternal(n.seed.url);
  });
  h(IPC.companionTrigger, () => companion.triggerNow());

  h(IPC.memoryList, () => memory.list());
  h(IPC.memoryCreate, (_e, raw: unknown) => {
    const d = v.memoryDraft(raw);
    return d ? memory.create(d) : { ok: false, reason: 'invalid' };
  });
  h(IPC.memoryUpdate, (_e, id: unknown, raw: unknown) => {
    if (typeof id !== 'string' || !raw || typeof raw !== 'object') return { ok: false, reason: 'invalid' };
    const p = raw as Record<string, unknown>;
    const patch: Parameters<MemoryStore['update']>[1] = {};
    for (const k of ['topic', 'choice', 'concerns', 'nextStep'] as const) if (typeof p[k] === 'string') patch[k] = p[k] as string;
    if (p.revisitAt === null || typeof p.revisitAt === 'string') patch.revisitAt = p.revisitAt as string | null;
    if (p.status === 'active' || p.status === 'muted') patch.status = p.status;
    return memory.update(id, patch);
  });
  h(IPC.memoryRemove, (_e, id: unknown) => (typeof id === 'string' ? memory.remove(id) : { ok: false, reason: 'invalid' }));
  h(IPC.memoryClear, () => memory.clear());

  // 未提交输入的本地草稿（P1）：set/clear 高频且无需回执，用 send 通道
  h(IPC.draftGet, (_e, key: unknown) => (isDraftKey(key) ? drafts.get(key) : null));
  ipcMain.on(IPC.draftSet, (_e, key: unknown, content: unknown) => {
    if (isDraftKey(key) && typeof content === 'string') drafts.set(key, content);
  });
  ipcMain.on(IPC.draftClear, (_e, key: unknown) => {
    if (isDraftKey(key)) drafts.clear(key);
  });
  h(IPC.draftClearAll, () => drafts.clearAll());
}

let lastBriefCards: LaterCard[] = [];

// ---------- 托盘（隐藏刘看山后的恢复入口，B9） ----------

function createTray(): void {
  const icon = nativeImage.createFromPath(join(app.getAppPath(), 'resources', 'tray.png'));
  if (icon.isEmpty()) return;
  if (process.platform === 'darwin') icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('刘看山');
  const menu = () =>
    Menu.buildFromTemplate([
      { label: windows.pet?.isVisible() ? '隐藏看山' : '显示看山', click: () => windows.showPet(!windows.pet?.isVisible()) },
      { label: '随手问', click: () => windows.openPanel({ route: 'quick-ask' }) },
      { label: '设置', click: () => windows.openPanel({ route: 'settings' }) },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() },
    ]);
  tray.on('click', () => windows.showPet(true));
  tray.on('right-click', () => tray?.popUpContextMenu(menu()));
  tray.setContextMenu(process.platform === 'linux' ? menu() : null);
}

// ---------- 启动 ----------

app.whenReady().then(() => {
  // Windows 任务栏分组与图标：不设 AppUserModelID 时，窗口一被聚焦就可能冒出 Electron 默认图标。
  if (process.platform === 'win32') app.setAppUserModelId('cn.kanshan.sidekick');
  const userData = app.getPath('userData');
  prefs = new PrefsStore(userData);
  deviceId = loadDeviceId(userData);
  memory = new MemoryStore(userData, {
    available: cipherAvailable,
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
  });
  drafts = new DraftStore(userData, {
    available: cipherAvailable,
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
  });
  qaHistory = new QaHistoryStore(userData, {
    available: cipherAvailable,
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
  });
  accessStore = new AccessCodeStore(userData, {
    available: cipherAvailable,
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
  });
  const sealed = {
    available: cipherAvailable,
    encrypt: (s: string) => safeStorage.encryptString(s),
    decrypt: (b: Buffer) => safeStorage.decryptString(b),
  };
  const personalKeys = new PersonalZhihuKeyStore(userData, sealed);
  const direct = new PersonalZhihuDirectClient({ secret: () => personalKeys.reveal(), fetch: (input, init) => net.fetch(input, init) });
  localFavs = new LocalFavoritesStore(userData, sealed);
  favorites = new FavoritesService({ userData, cipher: sealed, client, direct, keys: personalKeys, local: localFavs });
  discovery = new DiscoverService({ client, direct });
  if (ENV_ACCESS_CODE && ACCESS_CODE_RE.test(ENV_ACCESS_CODE)) {
    accessCode = ENV_ACCESS_CODE;
    accessSource = 'env';
  } else {
    accessCode = accessStore.load();
    accessSource = accessCode ? 'saved' : 'none';
  }
  sessionStore = new SessionStore(userData, {
    available: cipherAvailable,
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
  });
  const loaded = sessionStore.load();
  if (loaded.ok) sessionState = loaded.state;
  else console.warn('系统安全存储不可用：关闭应用后进行中的任务无法跨重启恢复（不会改用明文保存）');
  httpClient = new HttpApiClient({
    baseUrl: apiBase(),
    fetch: (input, init) => net.fetch(input, init),
    sessionRequest: () => ({ deviceId, appVersion: app.getVersion(), platform: platformName(), demoMode: false, ...(accessCode ? { accessCode } : {}) }),
    initialToken: sessionState.token,
    onToken: (token) => {
      sessionState = { ...sessionState, token };
      recorder?.setToken(token);
    },
  });
  recorder = new SessionRecorder(sessionStore, sessionState, () => runtime.persistable());

  const assetSets = resolveAssetSets();
  availableOutfits = completeOutfits(assetSets);
  handleAssetProtocol(assetSets);

  windows = new WindowManager(prefs, {
    onPanelOpenChanged: (open) => windows.sendPet({ type: 'panel', open }),
    onGameEnded: (result) => {
      if (result.best > prefs.get().juggleBest) prefs.update({ juggleBest: result.best });
    },
    onContextAction: (action) => {
      if (action === 'hide') windows.showPet(false);
      else if (action === 'toggle-animation') prefs.update({ animation: prefs.get().animation === 'off' ? 'normal' : 'off' });
      else if (action === 'settings') windows.openPanel({ route: 'settings' });
      else app.quit();
    },
    animationPaused: () => prefs.get().animation === 'off',
  });

  service = new ServiceMonitor((s: ServiceStatus) => windows.broadcast(IPC.serviceChanged, s));
  runtime = new TaskRuntime({
    client,
    onUpdate: (view) => {
      if (view.kind === 'ask' && isTerminal(view.status) && view.status !== 'cancelled') qaHistory.record(view);
      windows.broadcast(IPC.taskUpdate, view);
      persistSession();
    },
    onFinished: onTaskFinished,
  });
  // 恢复上次退出时还在进行的任务，先续期会话再查快照。
  if (sessionState.tasks.length) runtime.restore(sessionState.tasks);

  prefs.onChange((p) => windows.broadcast(IPC.prefsChanged, p));
  companion = new CompanionEngine({
    userData,
    prefs: () => prefs.get(),
    favorites,
    discover: (input) => discovery.discover(input),
    env: companionEnv,
    sendNudge: (nudge) => windows.sendPet({ type: 'companion-nudge', nudge }),
  });
  // 本地收藏变化：并入快照（回忆卡与主动陪伴能马上用到），并通知各窗口刷新「收藏 / 已收藏」状态
  localFavs.onChange(() => {
    favorites.absorb(localFavs.list());
    windows.broadcast(IPC.favChanged, null);
  });
  favorites.absorb(localFavs.list());
  registerIpc();
  windows.createPet();
  createTray();
  registerQuickAsk(prefs.get().quickAskShortcut);
  registerMenuShortcut();

  // 热榜缓存（供颠球掉落卡使用，不额外请求上游）
  const refreshBriefCache = async () => {
    const r = await client().brief(30);
    if (r.ok) lastBriefCards = r.data.items.map((i) => ({ title: i.title, url: i.url }));
  };
  void refreshBriefCache();
  setInterval(refreshBriefCache, 10 * 60_000);

  const refreshUsage = async () => service.observeUsage(await client().usage());
  void refreshUsage();
  setInterval(refreshUsage, 5 * 60_000);

  screen.on('display-metrics-changed', () => windows.onDisplaysChanged());
  screen.on('display-added', () => windows.onDisplaysChanged());
  screen.on('display-removed', () => windows.onDisplaysChanged());
  powerMonitor.on('resume', () => runtime.retryDisconnected());
  powerMonitor.on('unlock-screen', () => {
    runtime.retryDisconnected();
    checkReminders();
  });
  setInterval(pollPresence, 30_000);
  setTimeout(() => {
    const today = localDay(new Date());
    if (greetedToday !== today) {
      greetedToday = today;
      windows.sendPet({ type: 'greet' });
    }
    checkReminders();
  }, 1500);
});

app.on('second-instance', () => windows?.showPet(true));
app.on('window-all-closed', () => {
  // 桌宠应用：所有窗口关闭不代表退出；退出只通过菜单 / 托盘
});
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  persistSession(true);
  runtime?.dispose();
});
