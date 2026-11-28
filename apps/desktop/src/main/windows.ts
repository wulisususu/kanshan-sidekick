/**
 * 窗口（F0_DECISIONS A1）：桌宠窗口 + 面板窗口 + 颠球覆盖窗口 + 「谢邀·入戏」水彩小岛窗口。
 * 桌宠常驻不可聚焦；面板按需创建，关闭即销毁（任务在主进程继续）；覆盖窗口只在颠球时存在；
 * 小岛是独立的不透明普通窗口（V3.0 1.2：WebGL 后期管线绝不放进透明窗口），可拖边缩放、记住几何。
 */
import { join } from 'node:path';
import { BrowserWindow, Menu, screen, shell, type Rectangle } from 'electron';
import { IPC, type JuggleResult, type PanelOpenRequest, type PetEvent, type PetLayout, type StageState } from '../shared/ipc';
import { clampIntoWorkArea, placePanel, type Rect } from '../shared/geometry/panel';
import { expandedStageBounds, restoreStageBounds, STAGE_MIN } from '../shared/geometry/stage';
import { BOX, BOX_X, BOX_Y, EXP_EXTRA_H, EXP_EXTRA_W, PET_H, PET_W } from '../shared/pet/window-geometry';
import type { PrefsStore } from './store/prefs';
import { PetPointerWatch } from './pet-pointer';

const here = import.meta.dirname;
const EDGE = 24;
/** 主进程读取光标位置的周期（毫秒）。 */
const POINTER_MS = 50;
/** 预热的面板没被打开时多久销毁（毫秒）。 */
const PREWARM_MS = 12_000;

type Page = 'pet' | 'panel' | 'game' | 'stage';

function rendererUrl(page: Page): { url?: string; file?: string } {
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev) return { url: `${dev}/${page}.html` };
  return { file: join(here, '../renderer', `${page}.html`) };
}

function secureWebPreferences(): Electron.WebPreferences {
  return {
    preload: join(here, '../preload/index.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    spellcheck: false,
    backgroundThrottling: false,
  };
}

function harden(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    const dev = process.env.ELECTRON_RENDERER_URL;
    if (!(dev && url.startsWith(dev))) e.preventDefault();
  });
}

function load(win: BrowserWindow, page: Page): void {
  const target = rendererUrl(page);
  if (target.url) void win.loadURL(target.url);
  else void win.loadFile(target.file!);
}

export interface WindowHooks {
  onPanelOpenChanged(open: boolean): void;
  onGameEnded(result: JuggleResult): void;
  onContextAction(action: 'hide' | 'toggle-animation' | 'settings' | 'quit'): void;
  animationPaused(): boolean;
}

export class WindowManager {
  pet: BrowserWindow | null = null;
  panel: BrowserWindow | null = null;
  game: BrowserWindow | null = null;
  stage: BrowserWindow | null = null;
  private stageExpanded = false;
  /** 展开大窗前的矩形：缩回时回到这里。 */
  private stageSmall: Rect | null = null;
  private stageSaveTimer: NodeJS.Timeout | null = null;
  private taskbarOwner: BrowserWindow | null = null;
  private expanded = false;
  private side: 'left' | 'right' = 'left';
  /** 角色方框在屏幕上的位置（DIP）。 */
  private box: Rect = { x: 0, y: 0, width: BOX, height: BOX };
  private pendingOpen: PanelOpenRequest | null = null;
  private panelReady = false;
  private panelWasOpenBeforeGame = false;
  /** 面板加载完成后是否立即显示（预热的面板不显示）。 */
  private showWhenReady = false;
  private panelShown = false;
  private prewarmTimer: NodeJS.Timeout | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private pointerTimer: NodeJS.Timeout | null = null;
  private readonly pointer = new PetPointerWatch({
    cursor: () => screen.getCursorScreenPoint(),
    bounds: () => (this.pet && !this.pet.isDestroyed() && this.pet.isVisible() ? this.pet.getBounds() : null),
    active: () => !this.game,
    send: (p) => {
      if (this.pet && !this.pet.isDestroyed()) this.pet.webContents.send(IPC.petPointer, p);
    },
  });

  constructor(private readonly prefs: PrefsStore, private readonly hooks: WindowHooks) {}

  // ---------- 桌宠 ----------

  createPet(): BrowserWindow {
    this.box = this.initialBox();
    this.side = this.sideForBox();
    if (process.platform === 'win32' && !this.taskbarOwner) {
      // Windows 不为有 owner 的顶层窗口创建任务栏按钮；隐藏 owner 不参与界面显示。
      this.taskbarOwner = new BrowserWindow({ show: false, skipTaskbar: true, focusable: false, width: 1, height: 1, webPreferences: secureWebPreferences() });
    }
    const win = new BrowserWindow({
      ...this.petWindowRect(),
      ...(this.taskbarOwner ? { parent: this.taskbarOwner } : {}),
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      show: false,
      alwaysOnTop: this.prefs.get().alwaysOnTop,
      backgroundColor: '#00000000',
      webPreferences: secureWebPreferences(),
    });
    harden(win);
    win.setIgnoreMouseEvents(true, { forward: true });
    if (this.prefs.get().alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
    win.once('ready-to-show', () => win.showInactive());
    load(win, 'pet');
    this.pet = win;
    this.pointerTimer = setInterval(() => this.pointer.tick(), POINTER_MS);
    win.on('closed', () => {
      this.pet = null;
      if (this.pointerTimer) clearInterval(this.pointerTimer);
      this.pointerTimer = null;
    });
    return win;
  }

  layout(): PetLayout {
    const r = this.petWindowRect();
    return {
      width: r.width,
      height: r.height,
      petX: this.box.x - r.x,
      petY: this.box.y - r.y,
      side: this.side,
      expanded: this.expanded,
      bubbleBelow: false,
    };
  }

  private workAreaFor(rect: Rect): Rect {
    return screen.getDisplayMatching(rect as Rectangle).workArea;
  }

  private initialBox(): Rect {
    const saved = this.prefs.get().petPosition;
    if (saved) {
      const display = screen.getAllDisplays().find((d) => d.id === saved.displayId);
      if (display) {
        const wa = display.workArea;
        return clampIntoWorkArea(
          { x: wa.x + saved.rx * (wa.width - BOX), y: wa.y + saved.ry * (wa.height - BOX), width: BOX, height: BOX },
          wa,
        );
      }
    }
    const wa = screen.getPrimaryDisplay().workArea;
    return { x: wa.x + wa.width - BOX - EDGE, y: wa.y + wa.height - BOX - EDGE, width: BOX, height: BOX };
  }

  private petWindowRect(): Rect {
    const x = this.side === 'left' ? this.box.x - BOX_X - EXP_EXTRA_W : this.box.x - BOX_X;
    return { x: Math.round(x), y: Math.round(this.box.y - BOX_Y - EXP_EXTRA_H), width: PET_W + EXP_EXTRA_W, height: PET_H + EXP_EXTRA_H };
  }

  private sideForBox(): 'left' | 'right' {
    const wa = this.workAreaFor(this.box);
    return this.box.x + BOX / 2 > wa.x + wa.width / 2 ? 'left' : 'right';
  }

  private applyPetBounds(): void {
    if (!this.pet) return;
    this.pet.setBounds(this.petWindowRect() as Rectangle);
    this.pet.webContents.send(IPC.petLayoutChanged, this.layout());
  }

  /** 菜单 / 预览卡的可见状态；原生窗口始终预留空间，不在开合时移动或缩放。 */
  setExpanded(expanded: boolean): PetLayout {
    this.expanded = expanded;
    if (this.pet && !this.pet.isDestroyed()) this.pet.webContents.send(IPC.petLayoutChanged, this.layout());
    return this.layout();
  }

  /** INTERACTION_MAP 5.1：只在用户点开菜单 / 预览卡时可聚焦。 */
  setPetFocusable(focusable: boolean): void {
    if (!this.pet) return;
    this.pet.setFocusable(focusable);
    if (focusable) {
      this.pet.focus();
      // Windows 上窗口第一次拿到焦点会把“从任务栏移除”的状态冲掉，任务栏就又冒出一个图标
      this.pet.setSkipTaskbar(true);
    } else {
      this.pet.blur();
      // 失焦路径同样重申：焦点状态变化期间 Windows 可能短暂恢复任务栏按钮
      this.pet.setSkipTaskbar(true);
    }
  }

  setIgnoreMouse(win: BrowserWindow | null, ignore: boolean): void {
    if (!win || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(ignore, ignore ? { forward: true } : undefined);
  }

  dragBy(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.box = { ...this.box, x: this.box.x + dx, y: this.box.y + dy };
    const r = this.petWindowRect();
    this.pet?.setPosition(r.x, r.y);
  }

  /** 松手吸附回工作区，并按“显示器 + 工作区相对坐标”保存。 */
  dragEnd(): void {
    const display = screen.getDisplayMatching(this.box as Rectangle);
    this.box = clampIntoWorkArea(this.box, display.workArea);
    this.side = this.sideForBox();
    this.applyPetBounds();
    this.savePosition(display.id, display.workArea);
    this.repositionPanel();
  }

  private savePosition(displayId: number, wa: Rect): void {
    const rx = wa.width > BOX ? (this.box.x - wa.x) / (wa.width - BOX) : 0;
    const ry = wa.height > BOX ? (this.box.y - wa.y) / (wa.height - BOX) : 0;
    this.prefs.update({ petPosition: { displayId, rx, ry } });
  }

  resetPetPosition(): void {
    const wa = screen.getPrimaryDisplay().workArea;
    this.box = { x: wa.x + wa.width - BOX - EDGE, y: wa.y + wa.height - BOX - EDGE, width: BOX, height: BOX };
    this.side = this.sideForBox();
    this.applyPetBounds();
    this.prefs.update({ petPosition: null });
    this.repositionPanel();
  }

  /** 显示器拓扑或工作区变化：位置无效时回到主屏右下角。 */
  onDisplaysChanged(): void {
    const valid = screen.getAllDisplays().some((d) => {
      const wa = d.workArea;
      return this.box.x + BOX / 2 >= wa.x && this.box.x + BOX / 2 <= wa.x + wa.width && this.box.y + BOX / 2 >= wa.y && this.box.y + BOX / 2 <= wa.y + wa.height;
    });
    if (!valid) this.resetPetPosition();
    else {
      this.box = clampIntoWorkArea(this.box, this.workAreaFor(this.box));
      this.side = this.sideForBox();
      this.applyPetBounds();
      this.repositionPanel();
    }
    if (this.game && !this.game.isDestroyed()) {
      this.game.setBounds(this.gameArena() as Rectangle);
      this.game.webContents.send(IPC.gamePause);
    }
  }

  setAlwaysOnTop(on: boolean): void {
    if (!this.pet) return;
    this.pet.setAlwaysOnTop(on, on ? 'floating' : undefined);
  }

  showPet(show: boolean): void {
    if (!this.pet) return;
    if (show) this.pet.showInactive();
    else this.pet.hide();
  }

  sendPet(event: PetEvent): void {
    if (this.pet && !this.pet.isDestroyed()) this.pet.webContents.send(IPC.petEvent, event);
  }

  popupContextMenu(): void {
    if (!this.pet) return;
    Menu.buildFromTemplate([
      { label: '隐藏看山', click: () => this.hooks.onContextAction('hide') },
      { label: this.hooks.animationPaused() ? '恢复动画' : '暂停动画', click: () => this.hooks.onContextAction('toggle-animation') },
      { type: 'separator' },
      { label: '设置', click: () => this.hooks.onContextAction('settings') },
      { label: '退出', click: () => this.hooks.onContextAction('quit') },
    ]).popup({ window: this.pet });
  }

  // ---------- 面板 ----------

  isPanelOpen(): boolean {
    return !!this.panel && !this.panel.isDestroyed() && this.panel.isVisible();
  }

  /** 「空闲才弹」判断（首次引导等）：面板没开、菜单没展开、不在颠球、桌宠可见。 */
  isIdle(): boolean {
    return !this.isPanelOpen() && !this.expanded && !this.game && !!this.pet && !this.pet.isDestroyed() && this.pet.isVisible();
  }

  /**
   * 打开面板。面板已可见：直接导航（页面内前进动画）。面板不存在或在后台（预热 / 颠球时隐藏）：
   * 先按桌宠位置摆好，再显示，并告诉页面从桌宠那一侧进入（enterFrom）。
   */
  openPanel(req: PanelOpenRequest): void {
    if (this.panel && !this.panel.isDestroyed()) {
      if (this.panel.isVisible()) {
        this.panel.focus();
        if (this.panelReady) this.panel.webContents.send(IPC.panelOpen, req);
        else this.pendingOpen = req;
        return;
      }
      this.clearPrewarmTimer();
      this.repositionPanel();
      const withEnter = { ...req, enterFrom: this.enterSide() };
      if (this.panelReady) {
        this.panel.webContents.send(IPC.panelOpen, withEnter);
        this.revealPanel();
      } else {
        this.pendingOpen = withEnter;
        this.showWhenReady = true;
      }
      return;
    }
    this.createPanel();
    this.pendingOpen = { ...req, enterFrom: this.enterSide() };
    this.showWhenReady = true;
  }

  /** 桌宠菜单打开时预热：在后台创建面板窗口并加载页面，但不显示；PREWARM_MS 内没有打开就销毁。 */
  prewarmPanel(): void {
    if (this.panel && !this.panel.isDestroyed()) return;
    this.createPanel();
    this.showWhenReady = false;
    this.clearPrewarmTimer();
    this.prewarmTimer = setTimeout(() => {
      this.prewarmTimer = null;
      if (this.panel && !this.panel.isDestroyed() && !this.panel.isVisible()) this.panel.destroy();
    }, PREWARM_MS);
  }

  private clearPrewarmTimer(): void {
    if (this.prewarmTimer) clearTimeout(this.prewarmTimer);
    this.prewarmTimer = null;
  }

  /** 桌宠在面板的哪一侧（面板从这一侧进入）。 */
  private enterSide(): 'left' | 'right' {
    const b = this.panel && !this.panel.isDestroyed() ? this.panel.getBounds() : placePanel({ workArea: this.workAreaFor(this.box), pet: this.box, saved: this.prefs.get().panelSize }).bounds;
    return this.box.x + BOX / 2 >= b.x + b.width / 2 ? 'right' : 'left';
  }

  /**
   * 等渲染进程把下一帧真正画出来再加显示。
   * React 收到 panel:open 之后要提交一次、再画一帧，直接 show() 会先露出一个空白白板（实测约 40–100ms）。
   */
  private async afterPaint(win: BrowserWindow, timeoutMs = 250): Promise<void> {
    const js = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))';
    await Promise.race([
      win.webContents.executeJavaScript(js, true).catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  }

  private revealPanel(): void {
    if (!this.panel || this.panel.isDestroyed()) return;
    const win = this.panel;
    if (win.isVisible()) {
      win.focus();
      return;
    }
    // 先在完全透明状态下显示：内容没好之前用户看不到白板；画好后淡入。
    // Windows 上 show 之后要重新声明一次 skipTaskbar，否则窗口首次拿到焦点后任务栏会再给它一个图标。
    win.setOpacity(0);
    win.show();
    win.focus();
    win.setSkipTaskbar(true);
    this.hooks.onPanelOpenChanged(true);
    void this.afterPaint(win).then(() => {
      if (!win.isDestroyed()) win.setOpacity(1);
    });
  }

  private createPanel(): void {
    const placement = placePanel({ workArea: this.workAreaFor(this.box), pet: this.box, saved: this.prefs.get().panelSize });
    const win = new BrowserWindow({
      ...placement.bounds,
      ...(this.taskbarOwner ? { parent: this.taskbarOwner } : {}),
      minWidth: placement.min.width,
      minHeight: placement.min.height,
      maxWidth: placement.max.width,
      maxHeight: placement.max.height,
      frame: false,
      transparent: true,
      resizable: true,
      maximizable: false,
      fullscreenable: false,
      minimizable: false,
      skipTaskbar: true,
      show: false,
      alwaysOnTop: this.prefs.get().alwaysOnTop,
      backgroundColor: '#00000000',
      title: '刘看山',
      webPreferences: secureWebPreferences(),
    });
    harden(win);
    // 面板是“先建好、后显示”的（预热），创建即透明，显示时再淡入，避免露出空白白板
    win.setOpacity(0);
    this.panel = win;
    this.panelReady = false;
    this.pendingOpen = null;
    win.on('resize', () => this.queueSaveSize());
    win.on('closed', () => {
      if (this.panel !== win) return;
      const wasShown = this.panelShown;
      this.panel = null;
      this.panelReady = false;
      this.panelShown = false;
      this.clearPrewarmTimer();
      if (wasShown) this.hooks.onPanelOpenChanged(false);
      // 面板关闭（常见：单击桌宠收起面板）后按当前光标重新同步桌宠热区，光标停在角色上不动也能马上再点。
      if (wasShown) {
        this.resetPetInteraction();
        this.pointer.sync();
      }
    });
    win.on('show', () => (this.panelShown = true));
    load(win, 'panel');
  }

  /** 面板页面加载完成（渲染进程 ready）：有待打开的请求就先送达再显示，避免先露出空白窗口。 */
  panelDidLoad(): void {
    this.panelReady = true;
    if (!this.panel || this.panel.isDestroyed()) return;
    if (this.pendingOpen) {
      this.panel.webContents.send(IPC.panelOpen, this.pendingOpen);
      this.pendingOpen = null;
    }
    if (this.showWhenReady) {
      this.showWhenReady = false;
      this.revealPanel();
    }
  }

  closePanel(): void {
    if (this.panel && !this.panel.isDestroyed()) this.panel.close();
  }

  returnToMenu(): void {
    this.closePanel();
    this.sendPet({ type: 'open-menu' });
  }

  /** 面板可见时收起并返回 true；面板不可见（不存在或被颠球临时隐藏）时返回 false，由桌宠改为打开菜单。 */
  togglePanel(): boolean {
    if (this.isPanelOpen()) {
      this.closePanel();
      return true;
    }
    return false;
  }

  private queueSaveSize(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      if (!this.panel || this.panel.isDestroyed()) return;
      const [width, height] = this.panel.getSize();
      this.prefs.update({ panelSize: { width, height } });
    }, 400);
  }

  /** 工作区变化或桌宠移动后重新约束面板（INTERACTION_MAP 1.1）。 */
  repositionPanel(): void {
    if (!this.panel || this.panel.isDestroyed()) return;
    const [width, height] = this.panel.getSize();
    const p = placePanel({ workArea: this.workAreaFor(this.box), pet: this.box, saved: { width, height } });
    this.panel.setMinimumSize(p.min.width, p.min.height);
    this.panel.setMaximumSize(p.max.width, p.max.height);
    this.panel.setBounds(p.bounds as Rectangle);
  }

  // ---------- 颠球覆盖窗口 ----------

  gameArena(): Rect {
    return this.workAreaFor(this.box);
  }

  startGame(): void {
    if (this.game) return;
    const wa = this.gameArena();
    this.panelWasOpenBeforeGame = this.isPanelOpen();
    if (this.panelWasOpenBeforeGame) this.panel!.hide();
    const win = new BrowserWindow({
      ...wa,
      ...(this.taskbarOwner ? { parent: this.taskbarOwner } : {}),
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      fullscreenable: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: secureWebPreferences(),
    });
    harden(win);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true, { forward: true });
    win.once('ready-to-show', () => {
      // 显示后按工作区再校正一次：Windows 上跨显示器（不同缩放比例）创建窗口时，初始尺寸可能按另一块屏的 DPI 换算，
      // 窗口会比工作区高，底部雪堆和漏接线就落到任务栏下面。
      win.setBounds(wa as Rectangle);
      win.show();
      win.focus();
      // 同上：显示后重新声明一次，避免任务栏多出图标
      win.setSkipTaskbar(true);
    });
    // 覆盖窗口被系统或其他途径关闭（没有走 endGame）时也要恢复桌宠和面板，不能留下穿透状态。
    win.on('closed', () => {
      if (this.game === win) this.finishGame(null);
    });
    load(win, 'game');
    this.game = win;
    this.sendPet({ type: 'game', active: true });
  }

  /** 退出顺序见 INTERACTION_MAP 11：恢复桌宠 → 销毁覆盖窗口 → 焦点交还面板或系统。 */
  endGame(result: JuggleResult): void {
    this.finishGame(result);
  }

  private finishGame(result: JuggleResult | null): void {
    const win = this.game;
    this.game = null;
    // INTERACTION_MAP 11 的顺序：先恢复桌宠穿透，再销毁覆盖窗口。
    this.resetPetInteraction();
    if (win && !win.isDestroyed()) win.destroy();
    this.sendPet({ type: 'game', active: false });
    if (this.panelWasOpenBeforeGame && this.panel && !this.panel.isDestroyed()) {
      this.panel.show();
      this.panel.focus();
    }
    this.panelWasOpenBeforeGame = false;
    if (result) this.hooks.onGameEnded(result);
    // 覆盖窗口销毁后立刻按当前光标重新判断桌宠热区：光标正停在角色身上时不用再动鼠标就能点。
    this.pointer.sync();
  }

  /**
   * 把桌宠窗口显式恢复为“穿透 + 转发”。先关再开：在 Windows 上会重新登记转发窗口、必要时重新安装鼠标钩子，
   * 不依赖覆盖窗口出现前的状态。渲染进程收到 reset 指针事件后同步自己的状态。
   */
  private resetPetInteraction(): void {
    const pet = this.pet;
    if (!pet || pet.isDestroyed()) return;
    pet.setIgnoreMouseEvents(false);
    pet.setIgnoreMouseEvents(true, { forward: true });
  }

  // ---------- 「谢邀·入戏」水彩小岛窗口 ----------

  /** 打开小岛；已经打开就还原并聚焦（不重复创建）。 */
  openStage(): void {
    const existing = this.stage;
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return;
    }
    const bounds = restoreStageBounds(this.prefs.get().stageBounds, this.workAreaFor(this.box), this.box);
    const win = new BrowserWindow({
      ...bounds,
      minWidth: STAGE_MIN.width,
      minHeight: STAGE_MIN.height,
      // 不透明、无边框、可拖边缩放（Windows / macOS 的原生缩放边框，四边四角都有缩放光标）
      frame: false,
      transparent: false,
      resizable: true,
      maximizable: false,
      fullscreenable: false,
      minimizable: true,
      show: false,
      title: '谢邀·入戏',
      backgroundColor: '#f3ebdc',
      // 小岛被最小化 / 遮住时让 Chromium 照常节流，不在后台白白画水彩
      webPreferences: { ...secureWebPreferences(), backgroundThrottling: true },
    });
    harden(win);
    this.stage = win;
    this.stageExpanded = false;
    this.stageSmall = null;
    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });
    const queueSave = () => {
      if (this.stageSaveTimer) clearTimeout(this.stageSaveTimer);
      this.stageSaveTimer = setTimeout(() => {
        // 展开大窗时不覆盖记住的小窗几何
        if (this.stage === win && !win.isDestroyed() && !this.stageExpanded && !win.isMinimized()) this.prefs.update({ stageBounds: win.getBounds() });
      }, 400);
    };
    win.on('resize', queueSave);
    win.on('move', queueSave);
    // 最小化 / 隐藏 / 恢复：告诉小岛，环境音和轻音乐跟着淡出 / 淡回（不在后台偷放声音）
    for (const ev of ['minimize', 'restore', 'hide', 'show'] as const) win.on(ev as 'show', () => this.pushStageState());
    // WebGL 渲染进程意外退出（显卡驱动重置、内存紧张）：自动重新加载一次，不留一扇空窗；一分钟内连续崩溃就不再重试
    let lastCrash = 0;
    win.webContents.on('render-process-gone', (_e, d) => {
      if (d.reason === 'clean-exit' || win.isDestroyed()) return;
      const now = Date.now();
      if (now - lastCrash < 60_000) return;
      lastCrash = now;
      win.webContents.reload();
    });
    win.on('closed', () => {
      if (this.stage !== win) return;
      this.stage = null;
      this.stageExpanded = false;
      if (this.stageSaveTimer) clearTimeout(this.stageSaveTimer);
      this.stageSaveTimer = null;
    });
    load(win, 'stage');
  }

  stageState(): StageState {
    const w = this.stage;
    return { expanded: this.stageExpanded, visible: !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized() };
  }

  private pushStageState(): void {
    const w = this.stage;
    if (w && !w.isDestroyed()) w.webContents.send(IPC.stageStateChanged, this.stageState());
  }

  /** 展开大窗（当前屏工作区约 86%，居中）/ 缩回展开前的小窗。 */
  toggleStageSize(): StageState {
    const win = this.stage;
    if (!win || win.isDestroyed()) return this.stageState();
    const wa = screen.getDisplayMatching(win.getBounds()).workArea;
    if (this.stageExpanded) {
      this.stageExpanded = false;
      win.setBounds(restoreStageBounds(this.stageSmall ?? this.prefs.get().stageBounds, wa, null) as Rectangle, true);
      this.stageSmall = null;
    } else {
      this.stageSmall = win.getBounds();
      this.prefs.update({ stageBounds: this.stageSmall });
      this.stageExpanded = true;
      win.setBounds(expandedStageBounds(wa) as Rectangle, true);
    }
    this.pushStageState();
    return this.stageState();
  }

  minimizeStage(): void {
    if (this.stage && !this.stage.isDestroyed()) this.stage.minimize();
  }

  closeStage(): void {
    if (this.stage && !this.stage.isDestroyed()) this.stage.close();
  }

  openExternal(url: string): Promise<boolean> {
    return shell.openExternal(url).then(() => true, () => false);
  }

  broadcast(channel: string, payload: unknown): void {
    for (const w of [this.pet, this.panel, this.game, this.stage]) {
      if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
    }
  }
}
