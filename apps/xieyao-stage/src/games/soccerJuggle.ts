/**
 * 看山足球颠球（M4 核心）。
 *
 * 一切动作都由物理状态驱动，不循环播放任何"自带球"的动画：
 *   1. 球：240 Hz 定步长积分（重力 + 旋转马格努斯 + 风偏 + 空气阻力），落地弹两下、滚开、停住。
 *   2. 预判：每次出脚后用同一个积分器把球"快进"到可击球高度，得到确切落点 → 看山按需要的速度跑过去
 *      （纸偶两条腿反相正弦迈步，步频跟着跑速走 + 轻微前倾 + 落脚小颠，起跑急停平滑过渡，不切序列帧），
 *      提前站定、微蹲、把脚往后收（蓄力）。落点圈同时泛起提示环。
 *   2b. 开球前：看山先跑到球边，一脚一脚把球拨回中圈开球点，站定后才提示"挑球开颠"——人和球永远在画面中央。
 *   3. 触球：玩家按下那一刻（按事件时间戳落到对应的子步，不受帧率影响），解出前腿该转的角度，
 *      让"脚背 + 球半径"正好落在球心上——球心严格从脚尖的世界坐标起飞。随后 35 ms 顿帧、球压扁回弹、
 *      看山微微拉伸、星芒 + 碎草（雨天水花）+ 合成踢球声。
 *   4. 时机分层：完美（球在膝前，高而稳，连击里程碑触发起跳头球 + 场边灯塔微闪）/ 刚好 / 擦边救球
 *      （贴地救起，球带大角度飞向另一侧，下一拍得冲刺）。太早挥空，太晚漏接——球真的砸在草上弹走。
 */
import * as THREE from 'three';
import { PaintKit } from '../painted/kit';
import { CLS, paintMaterial, WORLD } from '../painted/materials';
import { KanshanPuppet } from '../scene/kanshanPuppet';
import { host } from '../host';
import type { GameResult, GameServices, SportGame, Venue } from './types';

// ---------- 尺寸与物理参数 ----------
const S = 2.0;          // 看山身高（米，纸偶画幅边长）
const R = 0.16;         // 球半径
const G = 5.4;          // 重力：比真实小，球飘一点，颠起来有节奏
const SUB = 1 / 240;    // 物理子步
const H_IDEAL = 0.5;    // 最佳触球高度（球心离地）：膝前
const H_TOP = 0.74;     // 脚够得着的最高球心
const PERFECT: [number, number] = [0.36, 0.64];
const GOOD_LO = 0.25;   // 低于它就是"擦边救球"
const OFF = R + 0.05;   // 球在看山立牌前方多远（球在脚前，不和纸片相交）
const HITSTOP = 0.035;
const BUFFER = 0.1;     // 早按缓冲：球 0.1 秒内就进可踢区时，先记下这一下
const BEST_KEY = 'xieyao.juggleBest';
const JUMP_H = 0.42, JUMP_T = 0.3;
const HEAD_H = S * (1 - 82 / 320) + JUMP_H + R; // 起跳到最高时，头顶顶到的球心高度
const HEAD_EARLY = 0.55; // 头球彩蛋：球到头顶前这么多秒内点一下就算数（看山自己算好时间起跳）
const ROLL_K = 1.25;    // 草上滚动：和速度成正比的阻力（v' = -k·v - c）
const ROLL_C = 0.8;     //          + 恒定的滚动摩擦，球在有限时间里停稳（纯指数衰减尾巴太长）
const ROLL_STOP = 0.03; // 低于这个速度球就停了
/** 以 v0 在草上滚，能滚多远（上面那条阻力方程的解析解） */
const rollDist = (v0: number) => v0 / ROLL_K - (ROLL_C / (ROLL_K * ROLL_K)) * Math.log(1 + (v0 * ROLL_K) / ROLL_C);
/** 想让球正好滚 d 米停住，该给多大初速度（二分反解） */
function rollSpeedFor(d: number) {
  let lo = 0, hi = 8;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (rollDist(m) < d) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
const KICKOFF_R = 0.3;  // 球停在开球点这么近就算"带回中圈"了

type Tier = 'perfect' | 'good' | 'save';
type State = 'idle' | 'fetch' | 'ready' | 'play' | 'miss' | 'result';

/** 前腿转 θ 时，球心（贴在脚背上）相对看山原点的局部位置（素材朝右、未形变） */
function contactCenter(theta: number) {
  const hip = KanshanPuppet.hip(S);
  const d = KanshanPuppet.footOffset(S, theta);
  const toe = hip.clone().add(d);
  const n = new THREE.Vector2(-d.y, d.x).normalize();
  if (n.y < 0) n.negate();
  return toe.add(n.multiplyScalar(R));
}
/** 给定球心高度，解前腿角（-0.6..1.75 区间内单调） */
function solveTheta(h: number) {
  let lo = -0.6, hi = 1.75;
  for (let i = 0; i < 26; i++) {
    const m = (lo + hi) / 2;
    if (contactCenter(m).y < h) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}
const THETA_IDEAL = solveTheta(H_IDEAL);
const REACH_IDEAL = contactCenter(THETA_IDEAL).x;
const THETA_SERVE = solveTheta(R);
const REACH_SERVE = contactCenter(THETA_SERVE).x;

export function soccerBallGeometry(r = R): THREE.BufferGeometry {
  // 截角二十面体的配色：12 块深色五边形（二十面体顶点方向），其余奶油色；顶点色插值出水彩的软边
  const g = new THREE.IcosahedronGeometry(r, 3);
  const ico = new THREE.IcosahedronGeometry(1, 0);
  const ip = ico.getAttribute('position') as THREE.BufferAttribute;
  const dirs: THREE.Vector3[] = [];
  for (let i = 0; i < ip.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(ip, i).normalize();
    if (!dirs.some((d) => d.distanceTo(v) < 1e-3)) dirs.push(v);
  }
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const cols = new Float32Array(p.count * 3);
  const dark = new THREE.Color('#3B3446'), light = new THREE.Color('#F2EADB');
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i).normalize();
    let best = -1;
    for (const d of dirs) best = Math.max(best, v.dot(d));
    const c = light.clone().lerp(dark, THREE.MathUtils.smoothstep(best, 0.905, 0.94));
    cols.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

/** 落点提示环：一圈带毛边的水彩环（不描墨线） */
function ringMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uK: { value: 0 }, uHot: { value: 0 }, uTime: WORLD.uTime },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform float uK, uHot, uTime;
      varying vec2 vP;
      void main() {
        float r = length(vP);
        float ang = atan(vP.y, vP.x);
        float wob = 0.035 * sin(ang * 5.0 + 1.3) + 0.02 * sin(ang * 11.0 + uTime * 0.5);
        float ring = smoothstep(0.16, 0.04, abs(r - 0.78 - wob));
        float pulse = 0.5 + 0.5 * sin(uTime * 9.0);
        float a = ring * uK * (0.42 + uHot * (0.3 + 0.28 * pulse));
        // 外圈一圈更淡的水痕
        a += smoothstep(0.2, 0.0, abs(r - 1.05 - wob * 1.4)) * uHot * uK * 0.16;
        if (a < 0.01) discard;
        vec3 col = mix(vec3(0.96, 0.92, 0.80), vec3(1.0, 0.86, 0.55), uHot);
        gl_FragColor = vec4(col, a);
      }
    `,
  });
}

interface Ball { p: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3; q: THREE.Quaternion; ground: boolean }

export function createSoccerJuggle(venue: Venue, sv: GameServices): SportGame & { puppet: KanshanPuppet; debug: Record<string, unknown>; focus(): THREE.Vector3; bounds(): THREE.Vector2; present(on: boolean): void; framing(): { pts: THREE.Vector3[]; wide: boolean }; showBall(on: boolean): void; restart(): void } {
  const group = new THREE.Group();
  const puppet = new KanshanPuppet(S);
  void puppet.load();
  puppet.mesh.visible = false;
  group.add(puppet.mesh);

  // ---- 球：压扁层（朝接触法线）→ 自转层 ----
  const kit = new PaintKit();
  kit.add(soccerBallGeometry(), '#FFFFFF', [0, 0, 0], { cls: CLS.wash, keepColors: true, pigment: 0.55 });
  const ballSpin = kit.finish();
  const ballSquash = new THREE.Group();
  ballSquash.add(ballSpin);
  group.add(ballSquash);

  const shadowMat = paintMaterial({ color: '#34304B', cls: CLS.bare, opacity: 0.3, pigment: 0.2 });
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(1, 24), shadowMat);
  ballShadow.rotation.x = -Math.PI / 2;
  ballShadow.renderOrder = 1;
  group.add(ballShadow);
  const ksShadow = new THREE.Mesh(new THREE.CircleGeometry(1, 24), paintMaterial({ color: '#34304B', cls: CLS.bare, opacity: 0.22, pigment: 0.2 }));
  ksShadow.rotation.x = -Math.PI / 2;
  ksShadow.renderOrder = 1;
  ksShadow.visible = false;
  group.add(ksShadow);
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), ringMaterial());
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 2;
  ring.scale.setScalar(0.42);
  group.add(ring);

  const C = venue.center.clone();
  const gy = venue.groundY;
  const X = venue.axisX.clone(), Z = venue.axisZ.clone();
  const rest = C.clone().setY(gy + R);
  /** 球的活动边界（相对场心）：球门口里能滚进网兜，其余边线外只留半米 */
  function ballLimit(lz: number) {
    return new THREE.Vector2(venue.half.x + (Math.abs(lz) < 1.45 ? 0.62 : 0.45), venue.half.y + 0.45);
  }

  const ball: Ball = { p: rest.clone(), v: new THREE.Vector3(), w: new THREE.Vector3(), q: new THREE.Quaternion(), ground: true };

  // ---- 状态 ----
  let state: State = 'idle';
  let active = false;
  let combo = 0;
  let best = 0;
  try { best = Number(localStorage.getItem(BEST_KEY)) || 0; } catch { /* 隐私模式 */ }
  // 桌面端：最高分存在 prefs.juggleBest（和桌宠颠球共用），取两边较大的那个
  void host.juggleBest?.load().then((v) => { if (Number.isFinite(v) && v > best) { best = v; sv.hud.set(combo, best); } }).catch(() => undefined);
  let headerNext = false;          // 下一球是"起跳头球"彩蛋
  let stateT = 0;
  let hitstop = 0;
  let cooldown = 0;
  let buffered = -1;               // 早按缓冲的剩余时间
  let squashT = 9, stretchT = 9;
  const squashN = new THREE.Vector3(0, 1, 0);
  let legAnim: { t: number; from: number; to: number; dur: number; back: number } | null = null;
  let cheerT = 0, oopsT = 0;
  const taps: number[] = [];
  let lastWall = performance.now();

  // 看山（立牌根部，地面）
  // runK：跑动权重（0 站 → 1 跑，平滑起跑 / 急停）；turn：立牌朝向的连续值（转身像纸片翻个面）
  const ks = { p: C.clone().setY(gy), v: new THREE.Vector3(), facing: 1 as 1 | -1, phase: 0, hop: 0, vy: 0, air: false, stepAcc: 0, runK: 0, turn: 1 };
  let presented = false;
  let ballDecor = true;           // 看山在不在运动岛上（漫游时就站在中圈等你）
  let pushCd = 0;                  // 带球：两次拨球之间的间隔
  let target = ks.p.clone();
  let plan: { t: number; p: THREE.Vector3; header: boolean } | null = null; // 预判：多久后、球在哪儿到达可击高度
  let planAge = 0;

  const axes = () => puppet.axes();
  const wind = () => {
    const k = WORLD.uWind.value;
    return new THREE.Vector3(0.9 * k, 0, 0.22 * k); // 和雨丝同一个风向（+x 斜落）
  };

  /** 球一步积分（预判与真实共用同一套，保证预判 = 实际） */
  function step(b: Ball, dt: number, windA: THREE.Vector3, live: boolean) {
    if (!b.ground) {
      const a = new THREE.Vector3(0, -G, 0).add(windA);
      a.add(new THREE.Vector3().crossVectors(b.w, b.v).multiplyScalar(0.0035)); // 马格努斯：旋转让球微微拐弯
      b.v.addScaledVector(a, dt);
      b.v.multiplyScalar(Math.exp(-0.06 * dt));
      b.p.addScaledVector(b.v, dt);
      if (b.p.y <= gy + R) {
        b.p.y = gy + R;
        if (live) onGround(b);
        else { b.v.set(0, 0, 0); b.ground = true; }
      }
    } else {
      // 草上滚：摩擦减速，转速跟上滚动
      const vh = new THREE.Vector3(b.v.x, 0, b.v.z);
      const sp0 = vh.length();
      const sp1 = sp0 * Math.exp(-ROLL_K * dt) - ROLL_C * dt;
      if (sp1 < ROLL_STOP || sp0 < 1e-6) vh.set(0, 0, 0); else vh.multiplyScalar(sp1 / sp0);
      b.v.set(vh.x, 0, vh.z);
      b.p.addScaledVector(b.v, dt);
      b.w.copy(new THREE.Vector3(0, 1, 0).cross(vh).multiplyScalar(-1 / R));
    }
    // 不滚出观赛画面：球门里停在网上，边线外半米就像撞上场边的软挡板（观赛机位按这个范围取景）
    const lx = b.p.clone().sub(C).dot(X), lz = b.p.clone().sub(C).dot(Z);
    const lim = ballLimit(lz);
    if (Math.abs(lx) > lim.x) { b.p.addScaledVector(X, (Math.sign(lx) * lim.x - lx)); b.v.addScaledVector(X, -1.45 * b.v.dot(X)); }
    if (Math.abs(lz) > lim.y) { b.p.addScaledVector(Z, (Math.sign(lz) * lim.y - lz)); b.v.addScaledVector(Z, -1.45 * b.v.dot(Z)); }
    // 自转
    const wl = b.w.length();
    if (wl > 1e-4) b.q.premultiply(new THREE.Quaternion().setFromAxisAngle(b.w.clone().divideScalar(wl), wl * dt));
  }

  function onGround(b: Ball) {
    const sp = -b.v.y;
    if (state === 'play') {
      // 漏接：第一次落地，往最近的边线或球门方向弹走
      state = 'miss';
      stateT = 0;
      oopsT = 0;
      plan = null;
      const lx = b.p.clone().sub(C).dot(X), lz = b.p.clone().sub(C).dot(Z);
      const toGoal = (venue.half.x - Math.abs(lx)) < (venue.half.y - Math.abs(lz)) * 1.6;
      const dir = toGoal ? X.clone().multiplyScalar(Math.sign(lx) || 1) : Z.clone().multiplyScalar(Math.sign(lz) || 1);
      const vh = new THREE.Vector3(b.v.x, 0, b.v.z).multiplyScalar(0.4).addScaledVector(dir, 1.6);
      b.v.set(vh.x, sp, vh.z);
    }
    if (sp > 0.9) {
      b.v.y = sp * 0.5;
      b.v.x *= 0.82; b.v.z *= 0.82;
      sv.sfx.bounce(sp);
      const wet = WORLD.uRain.value > 0.3;
      sv.fx.burst({ at: b.p.clone().setY(gy + 0.03), kind: wet ? 'water' : 'grass', count: wet ? 10 : 7, dir: new THREE.Vector3(0, 1, 0), spread: 1.1, speed: [0.8, 1.8], size: [0.03, 0.06], ground: gy + 0.02, life: [0.35, 0.7] });
      if (wet) sv.sfx.splash();
    } else {
      b.v.y = 0;
      b.ground = true;
    }
  }

  /** 把一颗球快进到"下落穿过 h"的那一刻（或落地） */
  function predict(h: number): { t: number; p: THREE.Vector3 } | null {
    const b: Ball = { p: ball.p.clone(), v: ball.v.clone(), w: ball.w.clone(), q: new THREE.Quaternion(), ground: ball.ground };
    if (b.ground) return null;
    const wa = wind();
    for (let t = 0; t < 4; t += SUB) {
      const prevY = b.p.y;
      step(b, SUB, wa, false);
      if (b.v.y < 0 && prevY >= gy + h && b.p.y < gy + h) return { t, p: b.p.clone() };
      if (b.ground) return { t, p: b.p.clone() };
    }
    return null;
  }

  /** 选站位：球在可击点 → 看山该站在哪（球在脚前方、立牌前一点） */
  /**
   * 选站位。keep = 这一球已经选过朝向（飞行途中隔一会儿重算落点）：除非另一侧近得多，否则不换边。
   * 以前拿"看山此刻的朝向"做比较——跑起来朝向跟着速度变，最优站位就在球两侧来回翻，看山左右横跳。
   */
  function standFor(p: THREE.Vector3, header: boolean, keep: 1 | -1 | null) {
    const { x, n } = axes();
    const base = keep ?? plannedFacing;
    const opts: (1 | -1)[] = header ? [base] : [1, -1];
    let bestPos = ks.p.clone(), bestF = base, bestD = 1e9;
    for (const f of opts) {
      const reach = header ? 0 : REACH_IDEAL;
      const q = p.clone().addScaledVector(x, -f * reach).addScaledVector(n, -OFF).setY(gy);
      const d = q.distanceTo(ks.p) + (f === base ? 0 : keep ? 1.2 : 0.35);
      if (d < bestD) { bestD = d; bestPos = q; bestF = f; }
    }
    return { pos: bestPos, facing: bestF };
  }

  function replan(midFlight = false) {
    const header = headerNext;
    const h = header ? HEAD_H : H_IDEAL;
    const pr = predict(h);
    if (!pr) { plan = null; return; }
    const keep = midFlight && plan && plan.header === header ? plannedFacing : null;
    plan = { t: pr.t, p: pr.p, header };
    const st = standFor(pr.p, header, keep);
    target = st.pos;
    plannedFacing = st.facing;
    planAge = 0;
  }
  let plannedFacing: 1 | -1 = 1;
  let headArmed = false;
  function headerMissed() {
    headArmed = false;
    headerNext = false;
    if (plan) plan.header = false;
    sv.hud.hint('');
    replan();
  }

  /** 发球 / 续球：解初速度，让球在 T 秒后正好以 h 高度到达 dest */
  function launch(dest: THREE.Vector3, apex: number, tier: Tier | 'serve' | 'header') {
    const y0 = ball.p.y - gy;
    const ya = Math.max(y0 + 0.3, H_IDEAL + apex);
    const vy0 = Math.sqrt(2 * G * (ya - y0));
    const tDown = Math.sqrt((2 * (ya - H_IDEAL)) / G);
    const T = vy0 / G + tDown;
    const wa = wind();
    const dh = dest.clone().sub(ball.p).setY(0);
    const vh = dh.addScaledVector(wa, -0.5 * T * T).divideScalar(T);
    ball.v.set(vh.x, vy0, vh.z);
    ball.ground = false;
    // 旋转：顺着飞行方向的上旋 + 一点侧旋（救球侧旋更大，飞得更歪）
    const fwd = new THREE.Vector3(vh.x, 0, vh.z);
    const axis = fwd.lengthSq() > 1e-4 ? new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), fwd).normalize() : X.clone();
    const side = tier === 'save' ? 7 : 2.5;
    ball.w.copy(axis.multiplyScalar(-(5 + Math.random() * 6))).add(new THREE.Vector3(0, (Math.random() - 0.5) * 2 * side, 0));
  }

  /** 在颠球区里挑下一个落点 */
  function pickDest(tier: Tier | 'serve' | 'header') {
    const lx = ks.p.clone().sub(C).dot(X), lz = ks.p.clone().sub(C).dot(Z);
    const zone = { x: 3.4, z0: -1.5, z1: 1.3 };
    let dx: number, dz: number;
    const r = Math.random();
    if (tier === 'save') {
      // 擦边救球：大角度飞向另一侧，逼看山冲刺
      const side = lx > 0 ? -1 : 1;
      dx = side * (2.4 + r * 0.9);
      dz = (Math.random() - 0.5) * 1.4;
    } else {
      const far = tier === 'perfect' || tier === 'header' ? 0.35 + r * 0.6 : tier === 'serve' ? 0.2 + r * 0.3 : 0.9 + r * 0.9;
      const a = Math.random() * Math.PI * 2;
      dx = Math.cos(a) * far * 1.4;
      dz = Math.sin(a) * far * 0.55;
      // 往场心收一点，别越颠越偏
      dx -= lx * 0.18;
      dz -= lz * 0.25;
    }
    const nx = THREE.MathUtils.clamp(lx + REACH_IDEAL * ks.facing + dx, -zone.x, zone.x);
    const nz = THREE.MathUtils.clamp(lz + OFF + dz, zone.z0, zone.z1);
    return C.clone().addScaledVector(X, nx).addScaledVector(Z, nz);
  }

  // ---- 判定与触球 ----
  const TIER_TEXT: Record<Tier | 'header', string> = { perfect: '完美！', good: '刚好', save: '擦边救球！', header: '头球！' };

  function screenOf(p: THREE.Vector3) {
    const v = p.clone().project(sv.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  }

  function contactFx(at: THREE.Vector3, normal: THREE.Vector3, tier: Tier | 'serve' | 'header') {
    const wet = WORLD.uRain.value > 0.3;
    sv.fx.burst({ at, kind: 'star', count: tier === 'perfect' || tier === 'header' ? 9 : 6, speed: [1.6, 3.2], size: [0.07, tier === 'perfect' ? 0.16 : 0.12], life: [0.22, 0.42] });
    if (wet) sv.fx.burst({ at, kind: 'water', count: 12, dir: normal.clone().add(new THREE.Vector3(0, 0.6, 0)), spread: 1.2, speed: [1.2, 2.6], size: [0.025, 0.05], ground: gy + 0.02, life: [0.3, 0.6] });
    else sv.fx.burst({ at: at.clone().setY(Math.min(at.y, gy + 0.25)), kind: 'grass', count: tier === 'save' || tier === 'serve' ? 10 : 5, dir: new THREE.Vector3(0, 1, 0).addScaledVector(normal, 0.4), spread: 0.9, speed: [0.9, 2.0], size: [0.02, 0.045], ground: gy + 0.02, life: [0.35, 0.7] });
  }

  /** 立牌局部（含朝向）里球的位置：lx = 沿面朝方向，ly = 离地，ld = 离立牌平面（朝镜头为正） */
  function local(p: THREE.Vector3) {
    const { x, n } = axes();
    const rel = p.clone().sub(ks.p);
    return { lx: rel.dot(x) * ks.facing, ly: p.y - gy, ld: rel.dot(n) };
  }

  /** 尝试用脚触球；成功返回 true（球已贴到脚背上并重新发出去） */
  function tryFoot(serve: boolean): boolean {
    // 看山可能还在跑（朝向跟着速度），而球在他"身后"那一侧：两个朝向都试，取对得上的那个（顿帧里转身）
    if (!serve) {
      const cur = ks.facing;
      const err = (f: 1 | -1) => { ks.facing = f; const L0 = local(ball.p); const c0 = contactCenter(solveTheta(Math.max(L0.ly, R))); return Math.abs(L0.lx - c0.x); };
      const e1 = err(cur), e2 = err(cur === 1 ? -1 : 1);
      ks.facing = e2 + 0.05 < e1 ? (cur === 1 ? -1 : 1) : cur;
    }
    const L = local(ball.p);
    if (L.ly > H_TOP) return false;
    const theta = serve ? THETA_SERVE : solveTheta(Math.max(L.ly, R));
    const cc = contactCenter(theta);
    const ex = L.lx - cc.x, ed = L.ld - OFF;
    if (Math.abs(ex) > 0.5 || Math.abs(ed) > 0.55) return false;
    // 看山顺势一小步对正（顿帧里完成），球心严格贴到脚背：从脚尖世界坐标起飞
    const { x, n } = axes();
    ks.p.addScaledVector(x, ex * ks.facing).addScaledVector(n, ed);
    puppet.mesh.position.copy(ks.p);
    puppet.pose.mode = 'puppet';
    puppet.pose.legFront = theta;
    puppet.pose.legBack = -0.08;
    puppet.pose.hop = 0;
    puppet.pose.lean = 0;
    puppet.pose.sx = 1;
    puppet.pose.sy = 1;
    puppet.pose.facing = ks.turn = ks.facing; // 击球那一刻立牌一定是正面（不在翻面途中）
    puppet.face(sv.camera);
    puppet.apply();
    const foot = puppet.footContact(theta);
    ball.p.copy(foot.point).addScaledVector(foot.normal, R).addScaledVector(axes().n, OFF);
    const tier: Tier = serve ? 'good' : L.ly >= PERFECT[0] && L.ly <= PERFECT[1] ? 'perfect' : L.ly >= GOOD_LO ? 'good' : 'save';
    hit(serve ? 'serve' : tier, foot.point, foot.normal, theta);
    return true;
  }

  function tryHead(): boolean {
    puppet.pose.hop = ks.hop;
    const head = puppet.headContact().addScaledVector(axes().n, OFF);
    const d = ball.p.clone().sub(head);
    const dy = d.y - R;
    if (Math.abs(dy) > 0.38 || Math.hypot(d.x, d.z) > 0.55) return false;
    ks.p.add(new THREE.Vector3(d.x, 0, d.z));
    puppet.mesh.position.copy(ks.p).setY(gy);
    puppet.pose.hop = ks.hop;
    puppet.pose.sx = puppet.pose.sy = 1;
    puppet.pose.lean = 0;
    puppet.pose.facing = ks.turn = ks.facing;
    puppet.apply();
    const h2 = puppet.headContact().addScaledVector(axes().n, OFF);
    ball.p.copy(h2).add(new THREE.Vector3(0, R, 0));
    hit('header', h2, new THREE.Vector3(0, 1, 0), puppet.pose.legFront, Math.abs(dy) < 0.16 ? 'perfect' : 'good');
    return true;
  }

  function hit(kind: Tier | 'serve' | 'header', at: THREE.Vector3, normal: THREE.Vector3, theta: number, headTier?: Tier) {
    const tier: Tier = kind === 'serve' ? 'good' : kind === 'header' ? (headTier ?? 'good') : kind;
    hitstop = HITSTOP;
    squashT = 0;
    stretchT = 0;
    squashN.copy(normal);
    legAnim = { t: 0, from: theta, to: theta + (kind === 'header' ? 0 : 0.38), dur: 0.1, back: 0.26 };
    if (kind !== 'serve') combo++;
    else sv.hud.hint('');
    state = 'play';
    stateT = 0;
    const milestone = combo > 0 && combo % 10 === 0 && kind !== 'serve';
    const willHeader = milestone && tier === 'perfect' && kind !== 'header';
    const apex = kind === 'save' ? 1.15 : willHeader ? 2.05 : Math.max(1.2, 1.6 - combo * 0.01);
    headerNext = willHeader;
    headArmed = false;
    if (willHeader) sv.hud.hint('头球彩蛋！球落到头顶时点一下');
    else if (kind === 'header') sv.hud.hint('');
    launch(pickDest(kind === 'header' ? 'header' : kind), apex, kind);
    replan();
    sv.sfx.kick(kind === 'save' ? 0.6 : 0.85, kind === 'serve' ? 'serve' : kind === 'header' ? 'header' : tier);
    contactFx(at, normal, kind);
    if (kind !== 'serve') {
      const s = screenOf(puppet.headContact().add(new THREE.Vector3(0, 0.35, 0)));
      sv.hud.pop(kind === 'header' ? TIER_TEXT.header : TIER_TEXT[tier], kind === 'header' ? 'perfect' : tier, s.x, s.y);
    }
    if (milestone) { sv.sfx.milestone(); venue.flash(1); cheerT = ks.p.distanceTo(target) < 0.2 ? 0.75 : 0; } // 要跑位就不挥手，免得跑起来切帧
    if (kind === 'header') venue.flash(0.8);
    sv.hud.set(combo, Math.max(best, combo));
    const sc = screenOf(at), sb = screenOf(ball.p);
    // contactGap：球心到脚背接触点的距离（= 球半径 + 球在立牌前的偏移，恒定即"贴脚"）；screenGap：屏幕上球的边缘离脚背的像素
    debug.lastHit = { kind, tier, height: +(at.y - gy).toFixed(3), contactGap: +ball.p.distanceTo(at).toFixed(4), foot: [Math.round(sc.x), Math.round(sc.y)], ball: [Math.round(sb.x), Math.round(sb.y)] };
    if (debug.freezeOnHit) debug.frozen = true;
  }

  function onTap() {
    sv.sfx.unlock();
    if (state === 'result') return;
    if (state === 'ready') { if (!tryFoot(true)) whiff(); return; }
    if (state !== 'play' || cooldown > 0) return;
    const L = local(ball.p);
    const descending = ball.v.y < 0;
    // 头球彩蛋：球到头顶前 HEAD_EARLY 秒内（或看山已经跳起来）点一下就记下，碰头那一刻自动顶
    if (plan?.header) {
      if (ks.air || plan.t <= HEAD_EARLY) { headArmed = true; return; }
      buffered = -1;
      return; // 还早：不挥空、不惩罚
    }
    if (descending && L.ly <= H_TOP && !ks.air) { if (tryFoot(false)) return; whiff(); return; }
    // 早了一点点：0.1 秒内就会进可踢区 → 记下，等它进来那一刻出脚
    if (descending && !ks.air && (L.ly - H_TOP) / Math.max(0.1, -ball.v.y) < BUFFER) { buffered = BUFFER + 0.02; return; }
    whiff();
  }

  function whiff() {
    cooldown = 0.28;
    legAnim = { t: 0, from: puppet.pose.legFront, to: 1.15, dur: 0.11, back: 0.22 };
    sv.sfx.whiff();
  }

  // ---- 看山的动作（由状态推出来，不播放循环） ----
  function animate(dt: number, t: number) {
    const p = puppet.pose;
    // 顿帧：整只看山停在触球那一帧（脚背贴着球）
    if (hitstop > 0) { p.facing = ks.turn = ks.facing; return; }
    const speed = Math.hypot(ks.v.x, ks.v.z);
    const { x } = axes();
    // 朝向：横向速度够大才转身（纵深方向跑时 x 分量很小，不能来回翻）
    const vx = ks.v.dot(x);
    if (!ks.air && Math.abs(vx) > 0.3) ks.facing = vx > 0 ? 1 : -1;
    // 跑动权重：平滑起跑 / 急停，全程都是纸偶模式，不切序列帧
    const runWant = speed > 0.25 && !ks.air ? 1 : 0;
    ks.runK += (runWant - ks.runK) * Math.min(1, dt * (runWant ? 10 : 7));
    const running = ks.runK > 0.5;

    // ---- 站姿（不跑时的样子） ----
    p.mode = 'puppet';
    p.frame = t * 10; // 身子用官方待机帧慢慢呼吸
    p.sx = 1; p.sy = 1; p.lean = 0; p.legBack = 0;
    p.legFront = 0;
    p.hop = ks.hop;
    if (speed < 0.25) {
      if (state === 'play') ks.facing = plannedFacing;
      if (state === 'fetch') ks.facing = fetchFacing;
    }
    // 球快到了：微蹲、前腿往后收（蓄力）
    const tc = plan ? plan.t : 9;
    if (state === 'play' && !plan?.header && tc < 0.5 && !legAnim) {
      const k = 1 - tc / 0.5;
      p.sy = 1 - 0.045 * k;
      p.sx = 1 + 0.025 * k;
      p.legFront = -0.22 * k;
      p.legBack = 0.06 * k;
      p.lean = 0.03 * k;
    }
    if (state === 'ready') { p.sy = 0.985 + 0.01 * Math.sin(t * 3); p.legFront = -0.1; }
    if (state === 'idle') p.sy = 1 + 0.008 * Math.sin(t * 2.2);
    if (ks.air) { p.legBack = 0.35; p.legFront = Math.max(p.legFront, 0.55); }
    if (state === 'miss' || state === 'result') {
      // 漏接：停住、身子一塌、轻轻摇两下头（纸偶自己做，不切帧）
      oopsT += dt;
      p.sy = 0.955; p.sx = 1.02;
      p.lean = -0.04 + Math.sin(oopsT * 11) * 0.025 * Math.max(0, 1 - oopsT / 0.9);
    }

    // ---- 跑：两条腿反相正弦交替迈步，步频跟跑速，落脚时身子轻轻一沉 ----
    if (ks.runK > 0.002) {
      const cadence = THREE.MathUtils.clamp(2.6 + speed * 1.1, 3.2, 7.0); // 每秒迈几步
      ks.phase += cadence * 0.5 * dt;                                      // 一个周期 = 左右各一步
      const ph = ks.phase * Math.PI * 2;
      const amp = THREE.MathUtils.clamp(0.34 + speed * 0.09, 0.4, 0.62);
      const sw = Math.sin(ph);
      const k = ks.runK;
      const sp = Math.min(1, speed / 2.2);
      p.legFront = THREE.MathUtils.lerp(p.legFront, sw * amp, k);
      p.legBack = THREE.MathUtils.lerp(p.legBack, -sw * amp, k);
      p.lean = THREE.MathUtils.lerp(p.lean, 0.05 + 0.07 * sp, k);
      const mid = 0.5 + 0.5 * Math.cos(ph * 2); // 1 = 两腿并拢（腾起最高），0 = 迈开落脚
      p.hop = ks.hop + 0.03 * k * (0.4 + 0.6 * sp) * mid;
      p.sy *= 1 - 0.018 * k * (1 - mid);
      p.sx *= 1 + 0.01 * k * (1 - mid);
      // 脚下碎草 / 水花：每落一脚溅一点
      ks.stepAcc += cadence * dt * k;
      if (ks.stepAcc > 2) {
        ks.stepAcc = 0;
        const wet = WORLD.uRain.value > 0.3;
        sv.fx.burst({ at: ks.p.clone().setY(gy + 0.03), kind: wet ? 'water' : 'grass', count: 3, dir: new THREE.Vector3(-ks.v.x, 1.2, -ks.v.z), spread: 0.7, speed: [0.5, 1.1], size: [0.018, 0.035], ground: gy + 0.02, life: [0.25, 0.45] });
      }
    }
    // 欢呼：只在站定时挥挥手（起跑前就收住，不在跑动里切帧）
    if (cheerT > 0 && ks.runK < 0.05 && !ks.air && !legAnim && puppet.has('greet')) {
      p.mode = 'frame'; p.sheet = 'greet';
      p.frame = 14 + (0.75 - cheerT) * 22;
    } else if (running) cheerT = 0;
    // 出脚：从接触角继续抽上去，再收回
    // 收腿时回到"这一帧本来的腿位"（站姿或跑步摆腿），不跳回 0 再接跑步
    if (legAnim) {
      const a = legAnim;
      const base = p.legFront;
      a.t += dt;
      if (a.t < a.dur) p.legFront = THREE.MathUtils.lerp(a.from, a.to, a.t / a.dur);
      else if (a.t < a.dur + a.back) p.legFront = THREE.MathUtils.lerp(a.to, base, THREE.MathUtils.smoothstep(a.t - a.dur, 0, a.back));
      else legAnim = null;
      p.mode = 'puppet';
    }
    // 触球时整只看山微微拉伸
    if (stretchT < 0.5) {
      const k = Math.exp(-stretchT * 13) * Math.cos(stretchT * 34);
      p.sy *= 1 + 0.065 * k;
      p.sx *= 1 - 0.04 * k;
    }
    // 转身：立牌像纸片一样翻个面（约 0.12 秒），不瞬间镜像
    ks.turn += (ks.facing - ks.turn) * Math.min(1, dt * 22);
    if (Math.abs(ks.turn - ks.facing) < 0.02) ks.turn = ks.facing;
    p.facing = Math.abs(ks.turn) < 0.08 ? Math.sign(ks.turn || ks.facing) * 0.08 : ks.turn;
  }

  function moveKanshan(dt: number) {
    const to = target.clone().sub(ks.p).setY(0);
    const dist = to.length();
    let want = new THREE.Vector3();
    if (state === 'play' || state === 'fetch') {
      const tLeft = plan ? Math.max(0.12, plan.t - 0.18) : 0.6;
      const need = dist / tLeft;
      const sp = state === 'fetch' ? Math.min(2.6, Math.max(dist / 0.4, 1.7)) : Math.min(5.8, Math.max(need, dist > 0.08 ? 1.5 : 0));
      if (dist > 0.03) want = to.clone().normalize().multiplyScalar(Math.min(sp, dist / Math.max(dt, 1e-3)));
    }
    if (state === 'miss' || state === 'result' || ks.air) want.set(0, 0, 0);
    const dv = want.sub(ks.v);
    const acc = 16 * dt;
    if (dv.length() > acc) dv.setLength(acc);
    ks.v.add(dv);
    ks.p.addScaledVector(ks.v, dt);
    // 跳（头球彩蛋）
    if (ks.air) {
      ks.vy -= (2 * JUMP_H / (JUMP_T * JUMP_T)) * dt;
      ks.hop += ks.vy * dt;
      if (ks.hop <= 0) { ks.hop = 0; ks.air = false; ks.vy = 0; stretchT = 0.12; }
    }
  }

  // ---- 每个子步 ----
  function substep(dt: number, t: number) {
    if (hitstop > 0) { hitstop -= dt; return; }
    stateT += dt;
    cooldown = Math.max(0, cooldown - dt);
    squashT += dt; stretchT += dt;
    cheerT = Math.max(0, cheerT - dt);
    const wa = wind();
    step(ball, dt, wa, true);
    if (plan) {
      plan.t -= dt;
      planAge += dt;
      if (planAge > 0.25 && plan.t > 0.3) replan(true); // 天气变了风也变：隔一会儿重算（不换边）
      // 头球：算好时间起跳，在球到头顶时正好跳到最高
      if (plan.header && !ks.air && plan.t <= JUMP_T && plan.t > JUMP_T - 0.1) { ks.air = true; ks.vy = 2 * JUMP_H / JUMP_T; }
      // 头球：玩家提前点过 → 跳到球正好碰头那一刻自动顶出去
      if (plan.header && headArmed && ks.air && ball.v.y < 0) {
        puppet.pose.hop = ks.hop;
        if (ball.p.y - (puppet.headContact().y + R) < 0.02) { headArmed = false; if (!tryHead()) headerMissed(); }
      }
      // 没点（或没顶到）：球一过头顶立刻改成脚下接球，别让玩家白白等
      if (plan && plan.header && plan.t < -0.04) headerMissed();
    }
    if (buffered > 0) {
      buffered -= dt;
      if (local(ball.p).ly <= H_TOP && ball.v.y < 0) { buffered = 0; if (!tryFoot(false)) whiff(); }
    }
    if (debug.auto && state === 'play' && ball.v.y < 0 && cooldown <= 0) {
      const L = local(ball.p);
      if (plan?.header) puppet.pose.hop = ks.hop;
      if (plan?.header ? ks.air && Math.abs(ball.p.y - puppet.headContact().y - R) < 0.04 : L.ly <= (debug.autoH as number) && !ks.air) onTap();
    }
    if (debug.auto && state === 'ready' && stateT > 0.6) onTap();
    if (state === 'fetch') fetchStep(dt);
    moveKanshan(dt);
    if (state === 'miss' && ball.ground && ball.v.length() < 0.05 && stateT > 1.4) finish();
    void t;
  }

  // ---- 开球前：捡球 → 一脚一脚拨回中圈 → 站定 ----
  let fetchFacing: 1 | -1 = 1;
  function fetch() {
    plan = null;
    state = 'fetch';
    stateT = 0;
    pushCd = 0;
    sv.hud.hint('');
    fetchStep(0);
  }
  /** 球离开球点多远、往哪拨；看山站到球的"后侧"（面朝开球点），球在他脚前 */
  function fetchStep(dt: number) {
    pushCd = Math.max(0, pushCd - dt);
    const { x, n } = axes();
    const toSpot = rest.clone().sub(ball.p).setY(0);
    const d = toSpot.length();
    const home = d < KICKOFF_R;
    if (home) fetchFacing = 1; // 开球：面朝右挑球
    else {
      const sx = toSpot.dot(x);
      if (Math.abs(sx) > 0.25 * d || stateT < 1e-6) fetchFacing = sx >= 0 ? 1 : -1; // 拨球方向基本是纵深时别来回翻身
    }
    target = ball.p.clone().addScaledVector(x, -fetchFacing * REACH_SERVE).addScaledVector(n, -OFF).setY(gy);
    const ballSpeed = Math.hypot(ball.v.x, ball.v.z);
    const still = ball.ground && ballSpeed < 0.2;
    const ksSpeed = Math.hypot(ks.v.x, ks.v.z);
    // 远处：边跑边趁球还在慢慢滚时再补一脚（像带球）；最后一脚要等球停稳，才拨得准
    const last = d < 1.0;
    const canPush = ball.ground && (last ? still : ballSpeed < 0.6);
    const atBall = ks.p.distanceTo(target) < (last ? 0.14 : 0.2) && ksSpeed < (last ? 0.9 : 2.0);
    if (!home && canPush && atBall && pushCd <= 0) {
      // 拨一脚：初速度按草地阻力反解成"正好滚到开球点停住"，一脚最多滚 1.6 米，远了就边跑边多拨几脚
      const roll = Math.min(d, 1.6);
      const v0 = rollSpeedFor(roll);
      ball.v.copy(toSpot.normalize().multiplyScalar(v0));
      ball.ground = true;
      pushCd = 0.3;
      ks.facing = fetchFacing;
      legAnim = { t: 0, from: puppet.pose.legFront, to: 0.62, dur: 0.09, back: 0.22 };
      sv.sfx.bounce(1.0);
      const wet = WORLD.uRain.value > 0.3;
      sv.fx.burst({ at: ball.p.clone().setY(gy + 0.03), kind: wet ? 'water' : 'grass', count: 4, dir: new THREE.Vector3(0, 1, 0), spread: 0.8, speed: [0.5, 1.2], size: [0.018, 0.035], ground: gy + 0.02, life: [0.25, 0.45] });
      debug.pushes = (debug.pushes as number) + 1;
    }
    if (home && still && ks.p.distanceTo(target) < 0.06 && ksSpeed < 0.3) {
      ball.v.set(0, 0, 0);
      ks.facing = fetchFacing;
      state = active ? 'ready' : 'idle';
      stateT = 0;
      if (active) sv.hud.hint(matchMedia('(pointer: coarse)').matches ? '轻点屏幕：挑球开颠' : '点击 / 空格：挑球开颠');
    }
  }

  function finish() {
    state = 'result';
    const isRecord = combo > best;
    if (isRecord) {
      best = combo;
      try { localStorage.setItem(BEST_KEY, String(best)); } catch { /* 隐私模式 */ }
      host.juggleBest?.save(best);
    }
    const r: GameResult = { game: 'soccerJuggle', score: combo, best, isRecord };
    sv.hud.result(combo, best, isRecord);
    sv.result(r);
  }

  function again() {
    sv.hud.hideResult();
    combo = 0;
    headerNext = false;
    sv.hud.set(0, best);
    fetch();
  }

  // ---- 渲染同步 ----
  function sync(t: number) {
    // 球
    ballSquash.position.copy(ball.p);
    const sq = squashT < 0.4 ? 1 - 0.3 * Math.exp(-squashT * 26) * Math.cos(squashT * 48) : 1;
    ballSquash.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), squashN);
    ballSquash.scale.set(1 + (1 - sq) * 0.55, sq, 1 + (1 - sq) * 0.55);
    ballSpin.quaternion.copy(ballSquash.quaternion.clone().invert().multiply(ball.q));
    const h = ball.p.y - gy - R;
    ballShadow.position.copy(ball.p).setY(gy + 0.03);
    ballShadow.scale.setScalar(R * (1.05 + h * 0.16));
    shadowMat.uniforms.uOpacity.value = 0.34 * Math.max(0.25, 1 - h / 4.5);
    // 落点提示环：在下落时出现，进可踢区时泛起暖色
    const rm = ring.material as THREE.ShaderMaterial;
    const show = active && state === 'play' && plan && ball.v.y < 0 ? 1 : 0;
    rm.uniforms.uK.value += (show - rm.uniforms.uK.value) * 0.18;
    rm.uniforms.uHot.value += ((plan && plan.t < 0.35 ? 1 : 0) - rm.uniforms.uHot.value) * 0.25;
    if (plan) ring.position.copy(plan.p).setY(gy + 0.035);
    ring.scale.setScalar(plan?.header ? 0.6 : 0.42);
    // 看山
    puppet.mesh.position.copy(ks.p).setY(gy);
    puppet.face(sv.camera);
    puppet.apply();
    puppet.lamp = venue.lampK();
    ksShadow.position.copy(ks.p).setY(gy + 0.025);
    ksShadow.scale.set(0.55 * (1 - ks.hop * 0.5), 0.3 * (1 - ks.hop * 0.5), 1);
    void t;
  }

  let stepping = false;
  const debug: Record<string, unknown> = {
    /** 脚本用：按固定 dt 手动推进 n 帧（模拟真机 60fps），返回每帧的姿态采样 */
    manual: false,
    step: (dt: number, n: number) => {
      const out: unknown[] = [];
      stepping = true;
      let now = lastWall;
      for (let i = 0; i < n; i++) { now += dt * 1000; self.update(dt, now); out.push((debug.where as () => unknown)()); }
      stepping = false;
      return out;
    },
    auto: false, autoH: H_IDEAL, freezeOnHit: false, frozen: false, lastHit: null,
    state: () => ({ state, combo, best, ballH: +(ball.p.y - gy).toFixed(3), plan: plan ? +plan.t.toFixed(3) : null, ks: ks.p.toArray().map((v) => +v.toFixed(2)) }),
    THETA_IDEAL, REACH_IDEAL, pushes: 0,
    /** 脚本用：球、看山头顶、球的活动边界四角在屏幕上的像素位置 */
    screen: () => {
      const lim = [ballLimit(0).x, ballLimit(9).y];
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => screenOf(C.clone().addScaledVector(X, a * lim[0]).addScaledVector(Z, b * lim[1]).setY(gy)));
      return { ball: screenOf(ball.p), head: screenOf(puppet.headContact()), feet: screenOf(ks.p), corners };
    },
    /** 脚本用：看山和球离开场心多远（米，场地坐标） */
    where: () => ({ ks: [+ks.p.clone().sub(C).dot(X).toFixed(2), +ks.p.clone().sub(C).dot(Z).toFixed(2)], ball: [+ball.p.clone().sub(C).dot(X).toFixed(2), +ball.p.clone().sub(C).dot(Z).toFixed(2)], runK: +ks.runK.toFixed(2), legs: [+puppet.pose.legBack.toFixed(3), +puppet.pose.legFront.toFixed(3)], mode: puppet.pose.mode, facing: +puppet.pose.facing.toFixed(2), hop: +puppet.pose.hop.toFixed(3), lean: +puppet.pose.lean.toFixed(3), spd: +Math.hypot(ks.v.x, ks.v.z).toFixed(2), vx: +ks.v.dot(axes().x).toFixed(2), air: ks.air, combo, header: !!plan?.header, armed: headArmed, planT: plan ? +plan.t.toFixed(3) : null, ballH: +(ball.p.y - gy).toFixed(2), state }),
  };

  sv.hud.onAgain = again;

  const self = {
    id: 'soccerJuggle',
    title: '看山足球颠球',
    group,
    puppet,
    debug,
    get active() { return active; },
    /** 镜头该看着谁：平时跟看山，漏接后跟着滚走的球 */
    focus() { return state === 'miss' || state === 'result' ? ks.p.clone().lerp(ball.p, 0.65) : ks.p.clone(); },
    /**
     * 镜头该装下的东西（动态推拉用）：看山脚底和头顶、球和它的影子、下一个落点。
     * wide = 捡球 / 漏接 / 结算这类"球可能在远处"的阶段，镜头放宽到整片球场。
     */
    framing() {
      const pts = [ks.p.clone().setY(gy), ks.p.clone().setY(gy + S * 1.05 + ks.hop), ball.p.clone(), ball.p.clone().setY(gy)];
      if (plan) pts.push(plan.p.clone().setY(gy), plan.p.clone());
      if (state === 'fetch') pts.push(rest.clone());
      return { pts, wide: state === 'fetch' || state === 'miss' || state === 'result' || state === 'idle' };
    },
    /** 球能滚到的最远处（相对场心，含球门网兜）：观赛机位按它取景 */
    bounds() { return new THREE.Vector2(ballLimit(0).x, ballLimit(9).y); },
    /** 上岛 / 离岛：漫游时看山就站在中圈开球点旁边，脚边是球 */
    present(on: boolean) {
      presented = on;
      puppet.mesh.visible = on;
      ksShadow.visible = on;
      ballSquash.visible = on || ballDecor;
      ballShadow.visible = on || ballDecor;
      if (on) {
        ball.p.copy(rest); ball.v.set(0, 0, 0); ball.w.set(0, 0, 0); ball.ground = true;
        const { x, n } = axes();
        ks.p.copy(rest).addScaledVector(x, -REACH_SERVE).addScaledVector(n, -OFF).setY(gy);
        ks.v.set(0, 0, 0);
        ks.facing = 1; ks.turn = 1; ks.runK = 0; ks.hop = 0; ks.air = false;
        state = 'idle';
        legAnim = null;
      }
      sync(0);
    },
    /** 场上的那颗球当静物摆着（主岛远远看过来也有）；切去点球大战时收起，免得场上两颗球 */
    showBall(on: boolean) {
      ballDecor = on;
      ballSquash.visible = on || presented;
      ballShadow.visible = on || presented;
    },
    restart: () => again(),
    start() {
      active = true;
      presented = true;
      puppet.mesh.visible = true;
      ksShadow.visible = true;
      ballSquash.visible = true;
      ballShadow.visible = true;
      sv.hud.setLabel('连击');
      sv.hud.pips(null);
      combo = 0;
      headerNext = false;
      cheerT = 0;
      sv.hud.hideResult();
      sv.hud.show(true);
      sv.hud.set(0, best);
      // 球在哪都一样：看山先把它带回中圈开球点，站定了才提示开颠
      fetch();
    },
    /** 退出球局：看山和球留在原地（回到漫游，镜头还看得见），不瞬移 */
    stop() {
      active = false;
      state = 'idle';
      plan = null;
      headerNext = false;
      buffered = -1;
      taps.length = 0;
      sv.hud.show(false);
      debug.frozen = false;
    },
    tap(at: number) { if (active) taps.push(at); },
    update(dt: number, now: number) {
      if (debug.manual && !stepping) { sync(now / 1000); return; } // 脚本按固定步长手动推进时，主循环只渲染
      if (!presented) { lastWall = now; sync(now / 1000); return; }
      if (debug.frozen) { sync(now / 1000); return; }
      // 子步与墙钟对齐：按下的时间戳落到对应子步里判定（低帧率也准）
      const start = Math.max(lastWall, now - dt * 1000);
      let wall = start;
      const n = Math.max(1, Math.round(dt / SUB));
      const sub = dt / n;
      taps.sort((a, b) => a - b);
      for (let i = 0; i < n; i++) {
        wall += sub * 1000;
        while (taps.length && taps[0] <= wall) { taps.shift(); onTap(); }
        substep(sub, now / 1000);
        if (debug.frozen) break;
      }
      while (taps.length) { taps.shift(); onTap(); }
      lastWall = now;
      animate(dt, now / 1000);
      sv.fx.update(debug.frozen ? 0 : dt);
      sync(now / 1000);
    },
  };
  return self;
}
