/**
 * 回归：颠球结束后桌宠点击无反应。
 * 桌宠窗口的“穿透 / 可点击”原来只靠系统转发的鼠标移动来恢复；覆盖窗口销毁后没有任何显式恢复。
 * 这里用假的 Electron 窗口验证：每条退出路径都把桌宠重置为“穿透 + 转发”、通知渲染进程同步状态，
 * 并按当前光标推送一次位置（光标停在角色身上时不用再动鼠标）；面板被临时隐藏时单击桌宠改为打开菜单。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PetPointerWatch, type Bounds } from '../pet-pointer';
import type { PetPointer } from '../../shared/ipc';

// ---------- 假的 Electron ----------
const cursor = { x: 0, y: 0 };
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
/** 可变显示器列表：默认单屏，多显示器用例往里加（测完弹出）。 */
const displays: { id: number; workArea: typeof WORK_AREA }[] = [{ id: 1, workArea: WORK_AREA }];
/** 与真实 screen.getDisplayMatching 同语义：取矩形中心最近的显示器。 */
const displayFor = (rect: { x: number; y: number; width: number; height: number }) => {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  let best = displays[0]!;
  let bestDist = Infinity;
  for (const d of displays) {
    const wa = d.workArea;
    const dx = cx < wa.x ? wa.x - cx : cx > wa.x + wa.width ? cx - (wa.x + wa.width) : 0;
    const dy = cy < wa.y ? wa.y - cy : cy > wa.y + wa.height ? cy - (wa.y + wa.height) : 0;
    if (dx + dy < bestDist) {
      bestDist = dx + dy;
      best = d;
    }
  }
  return best;
};

class FakeWindow {
  static all: FakeWindow[] = [];
  options: { parent?: FakeWindow; x?: number; y?: number; width?: number; height?: number };
  bounds: Bounds;
  visible = false;
  destroyed = false;
  url = '';
  ignoreCalls: unknown[][] = [];
  sent: { channel: string; payload: unknown }[] = [];
  private handlers = new Map<string, (() => void)[]>();
  webContents = {
    id: 0,
    send: (channel: string, payload: unknown) => this.sent.push({ channel, payload }),
    setWindowOpenHandler: () => undefined,
    on: () => undefined,
    // 面板“先透明显示、画好再淡入”要在渲染进程里等一帧：替身直接当作已经画好
    executeJavaScript: () => Promise.resolve(true),
  };
  constructor(opts: { parent?: FakeWindow; x?: number; y?: number; width?: number; height?: number }) {
    this.options = opts;
    this.bounds = { x: opts.x ?? 0, y: opts.y ?? 0, width: opts.width ?? 100, height: opts.height ?? 100 };
    FakeWindow.all.push(this);
  }
  setIgnoreMouseEvents(...args: unknown[]) { this.ignoreCalls.push(args); }
  setAlwaysOnTop() {}
  once(ev: string, cb: () => void) { this.on(ev, cb); }
  on(ev: string, cb: () => void) { this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), cb]); }
  emit(ev: string) { for (const cb of this.handlers.get(ev) ?? []) cb(); }
  loadFile(file: string) { this.url = file; return Promise.resolve(); }
  loadURL(url: string) { this.url = url; return Promise.resolve(); }
  show() { this.visible = true; this.emit('show'); }
  showInactive() { this.visible = true; this.emit('show'); }
  hide() { this.visible = false; }
  focus() {}
  blur() {}
  isVisible() { return this.visible; }
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; this.visible = false; this.emit('closed'); }
  close() { this.destroy(); }
  getBounds() { return { ...this.bounds }; }
  setBounds(b: Bounds) { this.bounds = { ...b }; }
  setPosition(x: number, y: number) { this.bounds = { ...this.bounds, x, y }; }
  getSize() { return [this.bounds.width, this.bounds.height]; }
  setMinimumSize() {}
  setMaximumSize() {}
  setFocusable() {}
  setSkipTaskbar() {}
  private opacity = 1;
  setOpacity(v: number) { this.opacity = v; }
  getOpacity() { return this.opacity; }
}

vi.mock('electron', () => ({
  BrowserWindow: FakeWindow,
  Menu: { buildFromTemplate: () => ({ popup: () => undefined }) },
  shell: { openExternal: () => Promise.resolve() },
  screen: {
    getCursorScreenPoint: () => ({ ...cursor }),
    getDisplayMatching: (rect: { x: number; y: number; width: number; height: number }) => displayFor(rect),
    getPrimaryDisplay: () => displays[0]!,
    getAllDisplays: () => displays,
  },
}));

const { WindowManager } = await import('../windows');
const { IPC } = await import('../../shared/ipc');

function setup() {
  FakeWindow.all = [];
  let prefs = { alwaysOnTop: true, petPosition: null, panelSize: null } as Record<string, unknown>;
  const store = { get: () => prefs, update: (p: Record<string, unknown>) => (prefs = { ...prefs, ...p }) };
  const ended: unknown[] = [];
  const panelChanges: boolean[] = [];
  const wm = new WindowManager(store as never, {
    onPanelOpenChanged: (open) => panelChanges.push(open),
    onGameEnded: (r) => ended.push(r),
    onContextAction: () => undefined,
    animationPaused: () => false,
  });
  const pet = wm.createPet() as unknown as FakeWindow;
  pet.emit('ready-to-show');
  return { wm, pet, ended, panelChanges };
}

const petEvents = (w: FakeWindow) => w.sent.filter((s) => s.channel === IPC.petEvent).map((s) => s.payload);
const pointers = (w: FakeWindow) => w.sent.filter((s) => s.channel === IPC.petPointer).map((s) => s.payload as PetPointer);
const bodyOf = (pet: FakeWindow) => ({ x: pet.bounds.x + 140, y: pet.bounds.y + 208 });

function openPanelAndStartGame(wm: InstanceType<typeof WindowManager>) {
  wm.openPanel({ route: 'playground' });
  const panel = wm.panel as unknown as FakeWindow;
  wm.panelDidLoad();
  wm.startGame();
  const game = wm.game as unknown as FakeWindow;
  game.emit('ready-to-show');
  return { panel, game };
}

describe('颠球结束后桌宠交互恢复', () => {
  beforeEach(() => {
    cursor.x = 5;
    cursor.y = 5;
  });

  for (const path of ['正常结束 / 暂停后结束（gameEnd）', 'Esc 退出（gameEnd）'] as const) {
    it(`${path}：桌宠重置为穿透 + 转发，渲染进程收到 game:false 和带 reset 的指针状态，面板恢复`, () => {
      const { wm, pet, ended } = setup();
      const { panel, game } = openPanelAndStartGame(wm);
      expect(panel.visible).toBe(false); // 游戏期间面板临时隐藏
      Object.assign(cursor, bodyOf(pet)); // 结束时光标正停在角色身上
      pet.ignoreCalls = [];
      pet.sent = [];

      wm.endGame({ best: 12, combo: 12, drops: 1 });

      expect(game.destroyed).toBe(true);
      expect(wm.game).toBeNull();
      // 先关再开：重新登记转发，不沿用覆盖窗口出现前的状态
      expect(pet.ignoreCalls).toEqual([[false], [true, { forward: true }]]);
      expect(petEvents(pet)).toContainEqual({ type: 'game', active: false });
      expect(pointers(pet).at(-1)).toEqual({ inside: true, x: 140, y: 208, reset: true });
      expect(panel.visible).toBe(true);
      expect(ended).toEqual([{ best: 12, combo: 12, drops: 1 }]);
    });
  }

  it('重新开始后再结束：第二局结束同样恢复（每局都重置）', () => {
    const { wm, pet } = setup();
    openPanelAndStartGame(wm);
    wm.endGame({ best: 1, combo: 1, drops: 0 });
    wm.startGame();
    (wm.game as unknown as FakeWindow).emit('ready-to-show');
    pet.ignoreCalls = [];
    wm.endGame({ best: 2, combo: 2, drops: 0 });
    expect(pet.ignoreCalls).toEqual([[false], [true, { forward: true }]]);
    expect(wm.game).toBeNull();
  });

  it('覆盖窗口被系统关闭（没有走 gameEnd）：同样恢复桌宠和面板，不计成绩', () => {
    const { wm, pet, ended } = setup();
    const { panel, game } = openPanelAndStartGame(wm);
    pet.ignoreCalls = [];
    pet.sent = [];
    game.destroy(); // 触发 closed
    expect(wm.game).toBeNull();
    expect(pet.ignoreCalls).toEqual([[false], [true, { forward: true }]]);
    expect(petEvents(pet)).toContainEqual({ type: 'game', active: false });
    expect(pointers(pet).at(-1)).toEqual({ inside: false, reset: true });
    expect(panel.visible).toBe(true);
    expect(ended).toEqual([]);
  });

  it('游戏期间不推送指针（覆盖窗口负责输入）；结束后光标移动又能推送', () => {
    const { wm, pet } = setup();
    openPanelAndStartGame(wm);
    Object.assign(cursor, bodyOf(pet));
    pet.sent = [];
    const watch = (wm as unknown as { pointer: PetPointerWatch }).pointer;
    watch.tick();
    watch.tick();
    expect(pointers(pet).filter((p) => p.inside)).toEqual([]);
    wm.endGame({ best: 0, combo: 0, drops: 0 });
    expect(pointers(pet).at(-1)).toMatchObject({ inside: true, reset: true });
  });

  it('面板关闭后立即按当前光标同步桌宠指针状态（单击桌宠收起面板后原地再点也能响应）', () => {
    const { wm, pet } = setup();
    wm.openPanel({ route: 'settings' });
    const panel = wm.panel as unknown as FakeWindow;
    wm.panelDidLoad();
    Object.assign(cursor, bodyOf(pet));
    pet.sent = [];
    panel.close();
    expect(pointers(pet).at(-1)).toEqual({ inside: true, x: 140, y: 208, reset: true });
  });

  it('面板被临时隐藏时 togglePanel 返回 false（桌宠改为打开菜单）；面板可见时收起并返回 true', () => {
    const { wm, panelChanges } = setup();
    wm.openPanel({ route: 'playground' });
    const panel = wm.panel as unknown as FakeWindow;
    wm.panelDidLoad();
    panel.hide();
    expect(wm.togglePanel()).toBe(false);
    panel.show();
    expect(wm.togglePanel()).toBe(true);
    expect(panel.destroyed).toBe(true);
    expect(panelChanges.at(-1)).toBe(false); // 真正显示过的面板关闭时通知桌宠
  });
});

describe('PetPointerWatch（主进程光标推送）', () => {
  const make = () => {
    const sent: PetPointer[] = [];
    const st = { cur: { x: 0, y: 0 }, bounds: { x: 100, y: 100, width: 280, height: 300 } as Bounds | null, active: true };
    const w = new PetPointerWatch({ cursor: () => st.cur, bounds: () => st.bounds, active: () => st.active, send: (p) => sent.push(p) });
    return { w, sent, st };
  };

  it('光标在窗口内移动才推送窗口坐标，不动不重复推送；离开时只推一次 inside=false', () => {
    const { w, sent, st } = make();
    st.cur = { x: 50, y: 50 };
    w.tick();
    expect(sent).toEqual([]);
    st.cur = { x: 240, y: 308 };
    w.tick();
    w.tick();
    st.cur = { x: 241, y: 308 };
    w.tick();
    st.cur = { x: 10, y: 10 };
    w.tick();
    w.tick();
    expect(sent).toEqual([{ inside: true, x: 140, y: 208 }, { inside: true, x: 141, y: 208 }, { inside: false }]);
  });

  it('光标停在窗口内不动：每 500ms 重发一次当前位置（心跳），渲染进程据此纠正被兜底改成的穿透', () => {
    let now = 0;
    const sent: PetPointer[] = [];
    const w = new PetPointerWatch({ cursor: () => ({ x: 240, y: 308 }), bounds: () => ({ x: 100, y: 100, width: 280, height: 300 }), active: () => true, send: (p) => sent.push(p), now: () => now });
    w.tick();
    for (let i = 0; i < 20; i++) {
      now += 50;
      w.tick();
    }
    expect(sent.length).toBe(3); // 0ms 首次 + 500ms + 1000ms 两次心跳
    expect(sent.every((p) => p.inside && p.x === 140 && p.y === 208)).toBe(true);
  });

  it('暂停（颠球中）或桌宠隐藏时停止推送；sync 强制推送当前状态并带 reset', () => {
    const { w, sent, st } = make();
    st.cur = { x: 240, y: 308 };
    w.tick();
    st.active = false;
    w.tick();
    w.tick();
    expect(sent).toEqual([{ inside: true, x: 140, y: 208 }, { inside: false }]);
    st.active = true;
    w.sync();
    expect(sent.at(-1)).toEqual({ inside: true, x: 140, y: 208, reset: true });
    w.sync();
    expect(sent.at(-1)).toEqual({ inside: true, x: 140, y: 208, reset: true }); // 位置没变也推
    st.bounds = null;
    w.tick();
    expect(sent.at(-1)).toEqual({ inside: false });
  });
});

describe('空闲判断（首次引导“空闲才弹”）', () => {
  it('默认空闲；面板打开 / 菜单展开 / 颠球中 / 桌宠隐藏时不算空闲', () => {
    const { wm, pet } = setup();
    expect(wm.isIdle()).toBe(true);

    wm.setExpanded(true);
    expect(wm.isIdle()).toBe(false);
    wm.setExpanded(false);
    expect(wm.isIdle()).toBe(true);

    const { panel, game } = openPanelAndStartGame(wm);
    expect(wm.isIdle()).toBe(false);
    game.emit('closed');
    expect(wm.isIdle()).toBe(false); // 面板还开着（被颠球临时隐藏也算忙）
    panel.emit('closed');
    expect(wm.isIdle()).toBe(true);

    wm.showPet(false);
    expect(wm.isIdle()).toBe(false);
    wm.showPet(true);
    expect(wm.isIdle()).toBe(true);
    pet.destroy();
  });
});

describe('多显示器拖拽（Windows 回归）', () => {
  it('拖到第二块屏后落到其工作区、菜单方向按新屏重算、开合菜单仍不动窗口', () => {
    displays.push({ id: 2, workArea: { x: 1920, y: 0, width: 1680, height: 950 } });
    try {
      const { wm, pet } = setup();
      wm.dragBy(900, 0); // 主屏右下角 → 第二屏左半区
      wm.dragEnd();
      const b = pet.getBounds();
      expect(b.x + b.width / 2).toBeGreaterThan(1920); // 窗口主体已到第二屏
      expect(wm.layout().side).toBe('right'); // 新屏中央在角色右侧 → 菜单向右展开
      wm.setExpanded(true);
      expect(pet.getBounds()).toEqual(b);
      wm.setExpanded(false);
      expect(pet.getBounds()).toEqual(b);
      pet.destroy();
    } finally {
      displays.pop();
    }
  });
});

describe('菜单到面板的衔接', () => {
  it('返回菜单会关闭面板并通知桌宠重新打开快捷菜单', () => {
    const { wm, pet } = setup();
    wm.openPanel({ route: 'quick-ask' });
    const panel = wm.panel as unknown as FakeWindow;
    wm.panelDidLoad();
    wm.returnToMenu();
    expect(panel.destroyed).toBe(true);
    expect(petEvents(pet)).toContainEqual({ type: 'open-menu' });
    pet.destroy();
  });

  it('菜单开合不移动或缩放桌宠原生窗口，避免系统合成旧帧闪现', () => {
    const { wm, pet } = setup();
    const before = pet.getBounds();
    const position = wm.layout();
    wm.setExpanded(true);
    expect(pet.getBounds()).toEqual(before);
    expect(wm.layout().petX).toBe(position.petX);
    expect(wm.layout().petY).toBe(position.petY);
    wm.setExpanded(false);
    expect(pet.getBounds()).toEqual(before);
    pet.destroy();
  });

  it('拖到屏幕另一侧后，菜单开合仍不移动窗口', () => {
    const { wm, pet } = setup();
    wm.dragBy(-1600, 0);
    wm.dragEnd();
    expect(wm.layout().side).toBe('right');
    const before = pet.getBounds();
    wm.setExpanded(true);
    expect(pet.getBounds()).toEqual(before);
    wm.setExpanded(false);
    expect(pet.getBounds()).toEqual(before);
    pet.destroy();
  });

  it('Windows 桌宠、面板和游戏窗口都由隐藏窗口持有', () => {
    // 隐藏 owner 只在 win32 创建；在 Linux / macOS 跑测试时模拟平台，否则这条永远失败。
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    try {
      const { wm, pet } = setup();
      wm.openPanel({ route: 'settings' });
      const panel = wm.panel as unknown as FakeWindow;
      wm.startGame();
      const game = wm.game as unknown as FakeWindow;
      expect(pet.options.parent).toBeDefined();
      expect(pet.options.parent!.isVisible()).toBe(false);
      expect(panel.options.parent).toBe(pet.options.parent);
      expect(game.options.parent).toBe(pet.options.parent);
      game.destroy();
      panel.destroy();
      pet.destroy();
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('非 Windows 平台不创建隐藏 owner', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
    try {
      const { pet } = setup();
      expect(pet.options.parent).toBeUndefined();
      pet.destroy();
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  it('菜单打开时预热：后台创建面板但不显示；选中菜单项后立即显示，并带上桌宠所在一侧', () => {
    const { wm, panelChanges } = setup();
    wm.prewarmPanel();
    const panel = wm.panel as unknown as FakeWindow;
    wm.panelDidLoad();
    expect(panel.visible).toBe(false);
    expect(panel.sent.filter((x) => x.channel === IPC.panelOpen)).toEqual([]);
    wm.openPanel({ route: 'daily-brief' });
    expect(panel.visible).toBe(true);
    expect(panelChanges).toEqual([true]);
    expect(wm.panel).toBe(panel as never); // 复用预热的窗口，没有新建
    const open = panel.sent.filter((x) => x.channel === IPC.panelOpen).at(-1)?.payload as { route: string; enterFrom?: string };
    expect(open.route).toBe('daily-brief');
    expect(open.enterFrom).toBe('right'); // 桌宠在右下角，面板在它左边：从右侧长出来
  });

  it('面板已可见时再打开只导航，不带 enterFrom', () => {
    const { wm } = setup();
    wm.openPanel({ route: 'settings' });
    const panel = wm.panel as unknown as FakeWindow;
    wm.panelDidLoad();
    panel.sent = [];
    wm.openPanel({ route: 'memory' });
    expect(panel.sent.at(-1)?.payload).toEqual({ route: 'memory' });
  });

  it('预热后没有打开：超时自动销毁，不通知桌宠“面板关闭”', () => {
    vi.useFakeTimers();
    try {
      const { wm, panelChanges } = setup();
      wm.prewarmPanel();
      const panel = wm.panel as unknown as FakeWindow;
      wm.panelDidLoad();
      vi.advanceTimersByTime(13_000);
      expect(panel.destroyed).toBe(true);
      expect(wm.panel).toBeNull();
      expect(panelChanges).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
