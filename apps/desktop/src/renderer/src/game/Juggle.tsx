/**
 * 看山颠球覆盖窗口（画板 11）。窗口 = 当前显示器工作区；只有球体、HUD 和卡片接收鼠标（几何命中），
 * 其余区域穿透到下层应用。断网可玩，不发任何网络请求；掉落卡只取已缓存的热榜条目。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isNearBall, kick, serve, step, type Arena, type JuggleState } from '../../../shared/game/juggle';
import type { LaterCard } from '../../../shared/ipc';
import { bridge } from '../lib/bridge';
import { applyAppearance, decorativeMotion, motionBlocker } from '../lib/appearance';
import { clearFx, createFx, drawScene, onBounceFx, onKickFx, onMissFx, seedSnow, updateFx, type Look } from './effects';

type Phase = 'playing' | 'paused' | 'over';

const BLOCKER_TEXT = {
  system: '系统关闭了动画效果，雪景和踢球特效不显示。可在 Windows 设置 › 辅助功能 › 视觉效果 › 动画效果 中打开。',
  app: '设置里“动画”不是“正常”，雪景和踢球特效不显示。',
} as const;

export function Juggle() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hudRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const qRef = useRef<HTMLDivElement>(null);
  const arena = useRef<Arena>({ width: window.innerWidth, height: window.innerHeight });
  const workArea = useRef<{ width: number; height: number } | null>(null);
  const [arenaBox, setArenaBox] = useState<Arena>({ width: window.innerWidth, height: window.innerHeight });
  const game = useRef<JuggleState | null>(null);
  const [phase, setPhase] = useState<Phase>('playing');
  const phaseRef = useRef<Phase>('playing');
  const [hud, setHud] = useState({ combo: 0, best: 0, roundBest: 0, wind: 0 });
  const [burst, setBurst] = useState<{ id: number; n: number } | null>(null);
  /** 装饰动效被系统或应用设置关闭时的提示（开局显示 6 秒，暂停卡里一直显示）。 */
  const [blocker, setBlocker] = useState<'system' | 'app' | null>(null);
  const [blockerShown, setBlockerShown] = useState(true);
  const fx = useRef(createFx());
  const look = useRef<Look>({ decor: true, winter: true });
  const [drops, setDrops] = useState(0);
  const [card, setCard] = useState<(LaterCard & { cached: boolean }) | null>(null);
  const [pluses, setPluses] = useState<{ id: number; x: number; y: number }[]>([]);
  const cards = useRef<LaterCard[]>([]);
  const ignoring = useRef(true);
  const blurTimer = useRef<number | null>(null);
  const roundBest = useRef(0);

  const setIgnore = useCallback((v: boolean) => {
    if (ignoring.current === v) return;
    ignoring.current = v;
    bridge.game.setIgnoreMouse(v);
  }, []);

  const setPhaseBoth = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const origin = () => ({ x: arena.current.width - 140, y: arena.current.height - 120 });

  const restart = useCallback(async () => {
    const prefs = await bridge.prefs.get();
    applyAppearance(prefs);
    look.current = { decor: decorativeMotion(prefs), winter: prefs.theme === 'winter' };
    setBlocker(motionBlocker(prefs));
    setBlockerShown(true);
    window.setTimeout(() => setBlockerShown(false), 6000);
    clearFx(fx.current);
    if (look.current.decor && look.current.winter) seedSnow(fx.current, arena.current);
    game.current = serve(arena.current, origin(), prefs.juggleBest);
    roundBest.current = 0;
    setHud({ combo: 0, best: prefs.juggleBest, roundBest: 0, wind: 0 });
    setDrops(0);
    setCard(null);
    setPhaseBoth('playing');
  }, []);

  useEffect(() => {
    void restart();
    void bridge.game.laterCards().then((c) => (cards.current = c));
    const off = bridge.game.onPause(() => phaseRef.current === 'playing' && setPhaseBoth('paused'));
    // 游戏区 = 主进程给出的显示器工作区（不含任务栏）。窗口实际尺寸偶尔会比工作区大（Windows 跨 DPI），
    // 这时按工作区绘制，保证雪堆、漏接线和卡片都在任务栏上方。
    const fit = () => {
      const wa = workArea.current;
      const w = wa ? Math.min(window.innerWidth, wa.width) : window.innerWidth;
      const h = wa ? Math.min(window.innerHeight, wa.height) : window.innerHeight;
      if (wa && (window.innerHeight > wa.height + 1 || window.innerWidth > wa.width + 1)) {
        console.warn(`颠球窗口比工作区大：窗口 ${window.innerWidth}×${window.innerHeight}，工作区 ${wa.width}×${wa.height}，按工作区绘制`);
      }
      arena.current = { width: w, height: h };
      setArenaBox({ width: w, height: h });
    };
    const onResize = () => fit();
    void bridge.game.arena().then((wa) => {
      workArea.current = wa;
      fit();
    });
    window.addEventListener('resize', onResize);
    // 失焦超过 3 秒自动暂停
    const onBlur = () => {
      blurTimer.current = window.setTimeout(() => phaseRef.current === 'playing' && setPhaseBoth('paused'), 3000);
    };
    const onFocus = () => blurTimer.current && window.clearTimeout(blurTimer.current);
    const onVis = () => document.visibilityState === 'hidden' && phaseRef.current === 'playing' && setPhaseBoth('paused');
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      off();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [restart]);

  const end = useCallback(() => {
    const g = game.current;
    setIgnore(false);
    setPhaseBoth('over');
    if (g) setHud((h) => ({ ...h, best: Math.max(h.best, g.best) }));
  }, [setIgnore]);

  const leave = useCallback(() => {
    const g = game.current;
    bridge.game.end({ best: g?.best ?? 0, combo: roundBest.current, drops });
  }, [drops]);

  // 物理循环：只在游戏进行中运行
  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = performance.now();
    const loop = (t: number) => {
      const dt = Math.min(0.033, (t - last) / 1000);
      last = t;
      const g = game.current;
      if (g) {
        const r = step(g, arena.current, dt);
        if (r.bounced) {
          const b = r.state.ball;
          onBounceFx(fx.current, b.x - b.r <= 1 || b.x + b.r >= arena.current.width - 1 ? 'x' : 'y');
        }
        game.current = r.missed ? { ...serve(arena.current, origin(), r.state.best), misses: r.state.misses } : r.state;
        if (r.missed) {
          if (look.current.decor) onMissFx(fx.current, r.state.ball.x, arena.current);
          setHud((h) => ({ ...h, combo: 0, wind: 0 }));
        }
        updateFx(fx.current, dt, arena.current, game.current.ball, look.current, { combo: game.current.combo, wind: game.current.wind });
        draw();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  function draw() {
    const c = canvasRef.current;
    const g = game.current;
    if (!c || !g) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== arena.current.width * dpr) {
      c.width = arena.current.width * dpr;
      c.height = arena.current.height * dpr;
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene(ctx, arena.current, g.ball, fx.current, look.current, { combo: g.combo, wind: g.wind });
  }

  // 穿透：只有球附近、HUD、卡片接收鼠标
  useEffect(() => {
    const inside = (el: HTMLElement | null, x: number, y: number) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const onMove = (e: MouseEvent) => {
      if (phaseRef.current !== 'playing') return setIgnore(false);
      const g = game.current;
      const over = (g && isNearBall(g.ball, e.clientX, e.clientY)) || inside(hudRef.current, e.clientX, e.clientY) || inside(qRef.current, e.clientX, e.clientY);
      setIgnore(!over);
    };
    window.addEventListener('mousemove', onMove);
    return () => window.removeEventListener('mousemove', onMove);
  }, [setIgnore]);

  useEffect(() => {
    if (phase !== 'playing') setIgnore(false);
  }, [phase, setIgnore]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (phaseRef.current !== 'playing' || !game.current) return;
    const r = kick(game.current, e.clientX, e.clientY);
    if (!r.hit) return;
    game.current = r.state;
    if (look.current.decor) onKickFx(fx.current, r.state.ball, r.milestone !== null);
    roundBest.current = Math.max(roundBest.current, r.state.combo);
    setHud({ combo: r.state.combo, best: r.state.best, roundBest: roundBest.current, wind: r.state.wind });
    if (r.milestone) {
      const bid = Date.now();
      setBurst({ id: bid, n: r.milestone });
      window.setTimeout(() => setBurst((b) => (b?.id === bid ? null : b)), 1200);
    }
    const id = Date.now() + Math.random();
    setPluses((p) => [...p.slice(-6), { id, x: e.clientX + 12, y: e.clientY - 20 }]);
    window.setTimeout(() => setPluses((p) => p.filter((x) => x.id !== id)), 650);
    if (r.milestone) {
      const pool = cards.current;
      if (pool.length > 0) {
        const pick = pool[(r.milestone / 10 - 1) % pool.length];
        setCard({ ...pick, cached: true });
        setDrops((d) => d + 1);
      }
    }
  };

  // 问题卡不暂停游戏，5 秒后自动收进“稍后看”
  useEffect(() => {
    if (!card) return;
    const t = window.setTimeout(() => {
      void bridge.game.saveLater({ title: card.title, url: card.url });
      setCard(null);
    }, 5000);
    return () => window.clearTimeout(t);
  }, [card]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (phaseRef.current === 'playing') setPhaseBoth('paused');
        else if (phaseRef.current === 'paused') setPhaseBoth('playing');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        leave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leave]);

  return (
    <div style={{ position: 'absolute', left: 0, top: 0, width: arenaBox.width, height: arenaBox.height }} onPointerDown={onPointerDown}>
      <canvas ref={canvasRef} className="arena" aria-label="颠球游戏区域" />
      {phase === 'playing' && (
        <div ref={hudRef} className="hud" role="toolbar" aria-label="颠球">
          <span className="hud__combo num">连击 {hud.combo}</span>
          <span className="t-meta num">最佳 {hud.best}</span>
          {hud.wind !== 0 && <span className="hud__wind" aria-label={hud.wind < 0 ? '起风了，风往左吹' : '起风了，风往右吹'}>起风 {hud.wind < 0 ? '←' : '→'}</span>}
          <button type="button" className="btn btn--sm" onClick={() => setPhaseBoth('paused')}>暂停</button>
          <button type="button" className="btn btn--sm" onClick={end}>结束</button>
        </div>
      )}
      {blocker && blockerShown && phase === 'playing' && <p className="hud-note" role="status">{BLOCKER_TEXT[blocker]}</p>}
      {burst && phase === 'playing' && (
        <div key={burst.id} className="milestone" role="status">
          {burst.n} 连击！
        </div>
      )}
      {pluses.map((p) => (
        <span key={p.id} className="plus" style={{ left: p.x, top: p.y }}>+1</span>
      ))}
      {card && phase === 'playing' && (
        <div ref={qRef} className="q-card" role="status">
          <span className="tag tag--cache" style={{ alignSelf: 'flex-start' }}>缓存 · 热榜</span>
          <p className="clamp-2" style={{ margin: 0, fontSize: 13, fontWeight: 700, lineHeight: '20px' }}>{card.title}</p>
          <div className="row" style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn--sm" onClick={() => { void bridge.game.saveLater({ title: card.title, url: card.url }); setCard(null); }}>稍后看</button>
            <button type="button" className="btn btn--sm btn--link" onClick={() => setCard(null)}>收起</button>
          </div>
        </div>
      )}
      {phase === 'paused' && (
        <div ref={cardRef} className="card-center" role="dialog" aria-label="已暂停">
          <p className="t-heading">已暂停</p>
          <p className="t-meta num">连击 {hud.combo} · 球停在原地</p>
          {blocker && <p className="t-meta" style={{ textAlign: 'center', maxWidth: 230 }}>{BLOCKER_TEXT[blocker]}</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn--play" autoFocus onClick={() => setPhaseBoth('playing')}>继续</button>
            <button type="button" className="btn" onClick={end}>结束</button>
          </div>
        </div>
      )}
      {phase === 'over' && (
        <div ref={cardRef} className="card-center" role="dialog" aria-label="本局结束">
          <p className="t-meta">本局最高连击</p>
          <p className="t-display num" style={{ color: 'var(--play-text)', fontSize: 40, lineHeight: '48px' }}>{roundBest.current}</p>
          <p className="t-meta num">最佳 {Math.max(hud.best, game.current?.best ?? 0)} · 掉落问题卡 {drops} 张</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn--play" autoFocus onClick={() => void restart()}>再来一局</button>
            <button type="button" className="btn" onClick={leave}>回到桌面</button>
          </div>
        </div>
      )}
    </div>
  );
}
