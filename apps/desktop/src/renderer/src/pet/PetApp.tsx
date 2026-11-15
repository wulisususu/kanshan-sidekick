/**
 * 桌宠窗口（画板 03–07）。
 * - 动画状态只读任务 / 服务信号（INTERACTION_MAP 8.1），不写任何任务状态。
 * - 常驻时窗口忽略鼠标并转发移动事件；指针进入热区才关闭穿透（INTERACTION_MAP 2）。
 * - 菜单 / 预览卡打开时临时可聚焦，关闭后让出焦点（INTERACTION_MAP 5.1）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import type { PetEvent, PetLayout, Prefs } from '../../../shared/ipc';
import { DEFAULT_PREFS } from '../../../shared/ipc';
import {
  computeAnimation,
  pickBubble,
  ONESHOT_MS,
  serviceBlocked,
  type Bubble,
  type OneShot,
  type PanelRoute,
  type PetAction,
  type ServiceStatus,
} from '../../../shared/pet/animation';
import { hit, type HitMask } from '../../../shared/pet/hitmap';
import { petTaskSignal, type TaskView } from '../../../shared/task/model';
import { prepareText, type PreparedText } from '../../../shared/text/limit';
import { localDay, dueReminders, type KanshanMemory } from '../../../shared/memory';
import { bridge } from '../lib/bridge';
import { assetUrl, PetPlaceholder } from '../design-system/PetStill';
import { IconBall, IconBookmark, IconChat, IconGear, IconNews, IconScale } from '../design-system/icons';
import { BOX, fallbackMask, loadHitMaps } from './hitmaps';

const LEAVE_DELAY_MS = 80;
const FALLBACK_MS = 2000;
const HOVER_WAKE_MS = 600;
const DRAG_THRESHOLD = 4;

const STAGE_TEXT: Record<string, string> = {
  planning: '正在拆检索角度…',
  searching: '正在知乎搜索…',
  'evidence-ready': '找到一些回答了…',
  answering: '正在回答…',
};

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const inRect = (r: Rect | null, x: number, y: number) => !!r && x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h;

function rectOf(el: Element | null): Rect | null {
  if (!el) return null;
  const b = el.getBoundingClientRect();
  return { x: b.left, y: b.top, w: b.width, h: b.height };
}

const MENU_ITEMS: { route: PanelRoute; label: string; icon: ReactElement }[] = [
  { route: 'quick-ask', label: '随手问', icon: <IconChat /> },
  { route: 'decision', label: '帮我拿主意', icon: <IconScale /> },
  { route: 'daily-brief', label: '今日看山报', icon: <IconNews /> },
  { route: 'playground', label: '游乐场', icon: <IconBall /> },
  { route: 'memory', label: '看山记得', icon: <IconBookmark /> },
];

export function PetApp() {
  const [layout, setLayout] = useState<PetLayout | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [service, setService] = useState<ServiceStatus>('available');
  const [tasks, setTasks] = useState<Map<string, TaskView>>(new Map());
  const [oneShot, setOneShot] = useState<OneShot | null>(null);
  const [lastInteraction, setLastInteraction] = useState(Date.now());
  const [dragging, setDragging] = useState(false);
  const [gameActive, setGameActive] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [hidden, setHidden] = useState(document.visibilityState === 'hidden');
  const [now, setNow] = useState(Date.now());
  const [menuOpen, setMenuOpen] = useState(false);
  const [preview, setPreview] = useState<PreparedText | null>(null);
  const [dropState, setDropState] = useState<'none' | 'ok' | 'bad'>('none');
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [dueMemories, setDueMemories] = useState<KanshanMemory[]>([]);
  const [assetsOk, setAssetsOk] = useState(true);
  const masks = useRef(new Map<PetAction, HitMask>());
  const ignoring = useRef(true);
  const leaveTimer = useRef<number | null>(null);
  const lastMove = useRef(Date.now());
  const hoverTimer = useRef<number | null>(null);
  const bubbleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const frozenRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null);
  const failedBubbleFor = useRef(new Set<string>());

  // ---------- 订阅 ----------
  useEffect(() => {
    void bridge.pet.layout().then(setLayout);
    void bridge.prefs.get().then(setPrefs);
    void bridge.service.status().then(setService);
    void bridge.tasks.list().then((list) => setTasks(new Map(list.map((t) => [t.taskId, t]))));
    void bridge.app.info().then((i) => setAssetsOk(i.assetsAvailable));
    const offs = [
      bridge.pet.onLayout(setLayout),
      bridge.prefs.onChange(setPrefs),
      bridge.service.onStatus(setService),
      bridge.tasks.onUpdate((v) => setTasks((m) => new Map(m).set(v.taskId, v))),
      bridge.pet.onEvent(onPetEvent),
    ];
    const vis = () => {
      setHidden(document.visibilityState === 'hidden');
      bridge.pet.reportVisible(document.visibilityState !== 'hidden');
    };
    document.addEventListener('visibilitychange', vis);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    void loadHitMaps((a, m) => masks.current.set(a, m));
    void refreshMemories();
    return () => {
      offs.forEach((o) => o());
      document.removeEventListener('visibilitychange', vis);
      window.clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshMemories = useCallback(async () => {
    const r = await bridge.memory.list();
    if (r.ok) setDueMemories(dueReminders(r.data.map((m) => ({ ...m, lastRemindedOn: null })), localDay(new Date())));
  }, []);

  const pushBubble = useCallback((b: Bubble) => {
    setBubbles((list) => [...list.filter((x) => x.id !== b.id), b].slice(-8));
  }, []);
  const dropBubble = useCallback((id: string) => setBubbles((list) => list.filter((b) => b.id !== id)), []);

  function onPetEvent(e: PetEvent) {
    const t = Date.now();
    switch (e.type) {
      case 'bubble':
        pushBubble(e.bubble);
        break;
      case 'bubble-clear':
        dropBubble(e.id);
        break;
      case 'celebrate':
        setOneShot({ kind: 'celebrate', until: t + ONESHOT_MS, fromInteraction: false });
        break;
      case 'greet':
        setOneShot({ kind: 'greeting', until: t + ONESHOT_MS, fromInteraction: false });
        setLastInteraction(t);
        break;
      case 'game':
        setGameActive(e.active);
        // 颠球开始 / 结束都清掉进行中的按下和热区计时器，避免旧状态把桌宠卡在穿透或拖动里。
        // cancelDrag / clearPointerTimers 只读写 ref，首帧闭包里的版本一直有效。
        cancelDrag();
        clearPointerTimers();
        break;
      case 'panel':
        setPanelOpen(e.open);
        if (!e.open) void refreshMemories();
        break;
      case 'selection-preview':
        openPreview(e.text);
        break;
      case 'selection-failed':
        pushBubble({ id: 'sel-failed', kind: 'info', text: '没读到选中的文字，可以直接拖给我', createdAt: t, expiresAt: t + 6000 });
        break;
      case 'memory-due':
        setOneShot({ kind: 'greeting', until: t + ONESHOT_MS, fromInteraction: false });
        pushBubble({ id: `mem-${e.memory.memoryId}`, kind: 'info', text: `该问问了：${e.memory.topic}`, target: 'memory', createdAt: t, expiresAt: t + 6000 });
        void refreshMemories();
        break;
    }
  }

  // ---------- 动画 ----------
  const taskList = useMemo(() => [...tasks.values()], [tasks]);
  const signal = useMemo(() => petTaskSignal(taskList), [taskList]);
  const anim = computeAnimation({
    now,
    hour: new Date(now).getHours(),
    service,
    tasks: signal,
    oneShot,
    dragging,
    gameActive,
    lastInteractionAt: lastInteraction,
    wanderEnabled: prefs.wander,
    mode: prefs.animation,
    hidden,
  });

  // 拖动时定格当前帧；动画关闭 / 窗口隐藏时显示静帧
  useEffect(() => {
    if (!anim.paused) return;
    const c = frozenRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = BOX * dpr;
    c.height = BOX * dpr;
    if (dragging && imgRef.current?.complete) {
      ctx.drawImage(imgRef.current, 0, 0, c.width, c.height);
    } else {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, c.width, c.height);
      img.src = assetUrl(anim.action);
    }
  }, [anim.paused, anim.action, dragging]);

  // 任务与服务产生的气泡（进度 / 警告）
  const derivedBubbles = useMemo(() => {
    const out: Bubble[] = [];
    const t = Date.now();
    if (serviceBlocked(service)) {
      const text = service === 'quota_exhausted' ? '今天的直答次数用完了' : service === 'offline' ? '网络断开了，联网后再找我' : '服务暂时不可用，稍后再试';
      out.push({ id: `svc-${service}`, kind: 'warn', text, createdAt: t, expiresAt: null });
    }
    if (signal.unknownResult) out.push({ id: 'unknown-result', kind: 'warn', text: '连接断了，暂时拿不到这次结果，任务没有被取消', target: 'decision', createdAt: t, expiresAt: null });
    const active = taskList.find((v) => (v.status === 'running' || v.status === 'submitting') && v.stream !== 'disconnected');
    if (active) {
      const text = active.stream === 'reconnecting' ? '网络不太稳，正在重连' : (active.stage && (STAGE_TEXT[active.stage] ?? `${active.stage}…`)) || '正在想…';
      out.push({ id: `progress-${active.taskId}`, kind: 'progress', text, target: active.kind === 'decision' ? 'decision' : 'quick-ask', createdAt: Date.parse(active.createdAt), expiresAt: null });
    }
    return out;
  }, [service, signal.unknownResult, taskList]);

  // 任务失败：一次性警告气泡
  useEffect(() => {
    for (const v of taskList) {
      if (v.status === 'failed' && !failedBubbleFor.current.has(v.taskId)) {
        failedBubbleFor.current.add(v.taskId);
        pushBubble({ id: `fail-${v.taskId}`, kind: 'warn', text: v.kind === 'decision' ? '这次没整理完，找到的回答还在' : '这次没回答完，点开看看', target: v.kind === 'decision' ? 'decision' : 'quick-ask', createdAt: Date.now(), expiresAt: null });
      }
    }
  }, [taskList, pushBubble]);

  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const bubble = dragging || menuOpen || preview ? null : pickBubble([...bubbles, ...derivedBubbles].filter((b) => !dismissed.has(b.id)), now);

  // ---------- 穿透与热区 ----------
  const setIgnore = useCallback((ignore: boolean) => {
    if (ignoring.current === ignore) return;
    ignoring.current = ignore;
    bridge.pet.setIgnoreMouse(ignore);
  }, []);

  const bodyHit = useCallback(
    (x: number, y: number) => {
      if (!layout) return false;
      const mask = masks.current.get(anim.action) ?? fallbackMask();
      return hit(mask, x - layout.petX, y - layout.petY);
    },
    [layout, anim.action],
  );

  const overInteractive = useCallback(
    (x: number, y: number) => bodyHit(x, y) || inRect(rectOf(bubbleRef.current), x, y) || inRect(rectOf(menuRef.current), x, y) || inRect(rectOf(previewRef.current), x, y),
    [bodyHit],
  );

  /** 中断进行中的按下 / 拖动（指针被取消、捕获丢失、颠球开始或结束）：拖过就按松手吸附处理，没拖过不算单击。 */
  const cancelDrag = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) {
      setDragging(false);
      bridge.pet.dragEnd();
    }
  }, []);

  const clearPointerTimers = useCallback(() => {
    if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  }, []);

  useEffect(() => {
    const onMove = (e: MouseEvent) => evaluate(e.clientX, e.clientY);
    // 热区判断：系统转发的 mousemove 和主进程推送的光标位置（bridge.pet.onPointer）都走这里。
    const evaluate = (clientX: number, clientY: number) => {
      lastMove.current = Date.now();
      if (drag.current) return;
      const over = overInteractive(clientX, clientY);
      if (over) {
        if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
        leaveTimer.current = null;
        setIgnore(false);
      } else if (!leaveTimer.current && !ignoring.current) {
        leaveTimer.current = window.setTimeout(() => {
          leaveTimer.current = null;
          setIgnore(true);
        }, LEAVE_DELAY_MS);
      }
      const onBody = bodyHit(clientX, clientY);
      document.body.style.cursor = onBody ? 'pointer' : 'default';
      if (onBody && !hoverTimer.current) {
        hoverTimer.current = window.setTimeout(() => {
          hoverTimer.current = null;
          setLastInteraction(Date.now());
          if (anim.action === 'sleepy' && !serviceBlocked(service)) setOneShot({ kind: 'greeting', until: Date.now() + ONESHOT_MS, fromInteraction: true });
        }, HOVER_WAKE_MS);
      } else if (!onBody && hoverTimer.current) {
        window.clearTimeout(hoverTimer.current);
        hoverTimer.current = null;
      }
    };
    const onLeave = () => setIgnore(true);
    const offPointer = bridge.pet.onPointer((p) => {
      if (p.reset) {
        // 主进程刚把窗口重置为穿透：同步本地状态，丢掉覆盖窗口出现前留下的按下 / 计时器，再按当前光标重新判断。
        ignoring.current = true;
        cancelDrag();
        clearPointerTimers();
      }
      if (p.inside) evaluate(p.x, p.y);
      else if (!drag.current) {
        if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
        leaveTimer.current = null;
        setIgnore(true);
      }
    });
    // 兜底：任何情况下都不能让鼠标被透明窗口卡住
    const fallback = window.setInterval(() => {
      if (!ignoring.current && !drag.current && !menuOpen && !preview && Date.now() - lastMove.current > FALLBACK_MS) setIgnore(true);
    }, 500);
    window.addEventListener('mousemove', onMove);
    document.addEventListener('mouseleave', onLeave);
    return () => {
      window.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
      window.clearInterval(fallback);
      offPointer();
    };
  }, [overInteractive, bodyHit, setIgnore, anim.action, service, menuOpen, preview, cancelDrag, clearPointerTimers]);

  // ---------- 菜单 ----------
  const openMenu = useCallback(async () => {
    setLastInteraction(Date.now());
    // 用户多半马上会选一项：先在后台把面板窗口建好，选中后立即出现（菜单到面板不再等窗口创建）。
    bridge.pet.prewarmPanel();
    await bridge.pet.setExpanded(true);
    await bridge.pet.setFocusable(true);
    setMenuOpen(true);
  }, []);

  const closeMenu = useCallback(async () => {
    setMenuOpen(false);
    await bridge.pet.setFocusable(false);
    await bridge.pet.setExpanded(false);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>('button');
    first?.focus();
    const onBlur = () => void closeMenu();
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [menuOpen, closeMenu]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(i + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(i - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      void closeMenu();
    }
  };

  const choose = async (route: PanelRoute) => {
    await closeMenu();
    await bridge.pet.openPanel({ route });
  };

  // ---------- 预览卡 ----------
  const openPreview = useCallback(async (text: PreparedText) => {
    setLastInteraction(Date.now());
    bridge.pet.prewarmPanel();
    await bridge.pet.setExpanded(true);
    await bridge.pet.setFocusable(true);
    setPreview(text);
  }, []);

  const closePreview = useCallback(async () => {
    setPreview(null);
    await bridge.pet.setFocusable(false);
    await bridge.pet.setExpanded(false);
  }, []);

  useEffect(() => {
    if (!preview) return;
    previewRef.current?.querySelector<HTMLButtonElement>('[data-primary]')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && void closePreview();
    const onBlur = () => void closePreview();
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [preview, closePreview]);

  const submitPreview = async (route: 'decision' | 'quick-ask') => {
    const text = preview;
    await closePreview();
    if (text) await bridge.pet.openPanel({ route, prefill: text });
  };

  // ---------- 拖动 / 单击 ----------
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !bodyHit(e.clientX, e.clientY)) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { x: e.screenX, y: e.screenY, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.screenX - d.x;
    const dy = e.screenY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!d.moved) {
      d.moved = true;
      setDragging(true);
      if (menuOpen) void closeMenu();
    }
    d.x = e.screenX;
    d.y = e.screenY;
    bridge.pet.dragBy(dx, dy);
  };
  const onPointerUp = async () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    setLastInteraction(Date.now());
    if (d.moved) {
      setDragging(false);
      bridge.pet.dragEnd();
      return;
    }
    // 单击：菜单已开则关闭；面板可见则收起面板；否则打开菜单（面板被颠球临时隐藏时 togglePanel 返回 false）
    if (menuOpen) await closeMenu();
    else if (panelOpen && (await bridge.pet.togglePanel())) return;
    else await openMenu();
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (bodyHit(e.clientX, e.clientY)) bridge.pet.contextMenu();
  };

  // ---------- 拖放文字 ----------
  const onDragOver = (e: React.DragEvent) => {
    if (!bodyHit(e.clientX, e.clientY)) {
      if (dropState !== 'none') setDropState('none');
      return;
    }
    e.preventDefault();
    const types = [...e.dataTransfer.types];
    const ok = types.includes('text/plain') && !types.includes('Files');
    e.dataTransfer.dropEffect = ok ? 'copy' : 'none';
    setDropState(ok ? 'ok' : 'bad');
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const was = dropState;
    setDropState('none');
    if (!bodyHit(e.clientX, e.clientY)) return;
    const prepared = was === 'ok' ? prepareText(e.dataTransfer.getData('text/plain')) : null;
    if (!prepared) {
      const t = Date.now();
      setDropState('bad');
      window.setTimeout(() => setDropState('none'), 2000);
      pushBubble({ id: 'drop-bad', kind: 'info', text: '看山只认识文字', createdAt: t, expiresAt: t + 2000 });
      return;
    }
    void openPreview(prepared);
  };

  if (!layout) return null;

  const briefUnread = prefs.briefSeenAt === null || prefs.briefSeenAt.slice(0, 10) !== localDay(new Date());
  const badge = briefUnread || dueMemories.length > 0;
  const petStyle: CSSProperties = { left: layout.petX, top: layout.petY };
  const sideLeft = layout.side === 'left';
  const popX = sideLeft ? layout.petX - 12 - 240 : layout.petX + BOX + 12;
  const previewX = sideLeft ? Math.max(4, layout.petX - 304) : Math.min(layout.width - 304, layout.petX + BOX + 8);

  return (
    <div style={{ position: 'absolute', inset: 0 }} onDragOver={onDragOver} onDragLeave={() => setDropState('none')} onDrop={onDrop}>
      {bubble && (
        <button
          ref={bubbleRef}
          type="button"
          className={`bubble${bubble.kind === 'warn' ? ' bubble--warn' : ''}`}
          style={{ left: Math.max(4, layout.petX - 40), bottom: layout.height - layout.petY + 6 }}
          onClick={() => {
            if (bubble.kind === 'warn' && !bubble.target) setDismissed((s) => new Set(s).add(bubble.id));
            else if (bubble.target) {
              setDismissed((s) => new Set(s).add(bubble.id));
              void bridge.pet.openPanel({ route: bubble.target });
            } else dropBubble(bubble.id);
          }}
        >
          {bubble.text}
        </button>
      )}

      <div
        className={`pet${dropState === 'ok' ? ' pet--drop' : dropState === 'bad' ? ' pet--drop-bad' : ''}`}
        style={petStyle}
        data-action={anim.action}
        data-testid="pet"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={cancelDrag}
        onContextMenu={onContextMenu}
        role="img"
        aria-label={`刘看山（${anim.action}）`}
      >
        {!assetsOk ? <PetPlaceholder size={BOX} /> : anim.paused ? <canvas ref={frozenRef} /> : <img ref={imgRef} src={assetUrl(anim.action)} alt="" draggable={false} key={anim.action} />}
      </div>

      {badge && <span className="badge" style={{ left: layout.petX + 122, top: layout.petY + 36 }} />}
      {dropState === 'ok' && <span className="drop-label" style={{ left: layout.petX + 10, top: layout.petY - 18 }}>松手交给看山</span>}

      {menuOpen && (
        <div ref={menuRef} className="menu" role="menu" aria-label="看山快捷菜单" style={{ left: popX, top: Math.max(4, layout.petY + BOX - 300) }} onKeyDown={onMenuKey}>
          {MENU_ITEMS.map((m) => (
            <button key={m.route} type="button" role="menuitem" className="menu__item" onClick={() => void choose(m.route)}>
              {m.icon}
              {m.label}
              {m.route === 'quick-ask' && <span className="menu__hint">拖文字到我身上</span>}
              {m.route === 'daily-brief' && briefUnread && <span className="menu__dot">新</span>}
              {m.route === 'memory' && dueMemories.length > 0 && <span className="menu__hint">{dueMemories.length} 条到期</span>}
            </button>
          ))}
          <div className="menu__sep" role="separator" />
          <button type="button" role="menuitem" className="menu__item" onClick={() => void choose('settings')}>
            <IconGear />
            设置
          </button>
        </div>
      )}

      {preview && (
        <div ref={previewRef} className="preview" role="dialog" aria-labelledby="pv-title" style={{ left: previewX, top: Math.max(4, layout.petY + BOX - 230) }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <p id="pv-title" className="t-heading" style={{ flex: 1, fontSize: 14 }}>看山收到一段文字</p>
            <span className="t-meta num">{preview.originalLength} 字</span>
          </div>
          <div className="preview__text">{preview.text}</div>
          {preview.exceedsLimit ? (
            <p className="t-meta" style={{ color: 'var(--warn)' }}>原文 {preview.originalLength} 字，超过 2000 字上限，只会发送前 2000 字。确认前不会发送到任何地方。</p>
          ) : (
            <p className="t-meta">确认前不会发送到任何地方</p>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" data-primary className="btn btn--primary" onClick={() => void submitPreview('decision')}>帮我拿主意</button>
            <button type="button" className="btn" onClick={() => void submitPreview('quick-ask')}>随手问</button>
            <button type="button" className="btn btn--text" style={{ marginLeft: 'auto' }} onClick={() => void closePreview()}>取消</button>
          </div>
        </div>
      )}
    </div>
  );
}
