/**
 * 点球大战（M6 · 5 球一局）。复用草地足球场东端原木球门。
 *
 *   镜头   罚球者身后斜侧（看得清球、看山、球门、守门员和远山）
 *   瞄准   在画面上按住拖动：落点 = 指针在球门平面上的位置，拖得越远力度越大；
 *          拉出一条手绘水彩虚线弧——用和真实飞行同一套积分器算（含暴雨横风），风会把虚线肉眼可见地吹偏
 *   射门   松手后看山双腿交替助跑、起脚抽射（力度越大，落点越可能偏一点）
 *   守门员 手绘纸板木偶，插在木杆上、装在门前滑轨里：平时左右晃，射门瞬间猜方向飞身扑救
 *   结果   破门：球网在撞网点真实鼓起抖动、灯塔齐闪、星芒、看山欢呼
 *          扑出 / 中柱 / 踢飞：真实碰撞弹开、落地滚走；守门员 / 看山各有反应
 *   5 球踢完弹结算卡：本局进球 / 历史最佳 / 再来一局 / 切去颠球 / 退出球局
 */
import * as THREE from 'three';
import { PaintKit } from '../painted/kit';
import { CLS, paintMaterial, WORLD } from '../painted/materials';
import { PAL } from '../painted/palette';
import { KanshanPuppet } from '../scene/kanshanPuppet';
import { bestStore } from '../host';
import { AimLine } from './aim';
import { PuppetRig } from './rig';
import { soccerBallGeometry } from './soccerJuggle';
import type { GameServices, ParkGame, Venue } from './types';

const S = 2.0;          // 看山身高（和颠球同一只纸偶）
const R = 0.16;         // 球半径
const G = 7.2;          // 射门用的重力（比颠球更"实"）
const SUB = 1 / 240;
/** 守门员横移速度（米/秒）：M6.2 从 2.8 降下来，死角球来得及破门 */
const KEEPER_SPEED = 1.9;
/** 拖动距离（像素）→ 力度：普通一拖就有威胁，满力不用把指针拖出球门框 */
const shotPower = (dist: number) => THREE.MathUtils.clamp(dist / 190, 0.35, 1);
const SHOTS = 5;
const SPOT_BACK = 3.0;  // 罚球点离球门线（米）
const OFF = R + 0.05;

type Outcome = 'goal' | 'saved' | 'post' | 'wide' | 'over';
type State = 'idle' | 'aim' | 'runup' | 'flight' | 'after' | 'reset' | 'result';

/** 前腿转 θ 时贴地球心相对看山原点的局部位置（同颠球的算法） */
function contactCenter(theta: number) {
  const hip = KanshanPuppet.hip(S);
  const d = KanshanPuppet.footOffset(S, theta);
  const toe = hip.clone().add(d);
  const n = new THREE.Vector2(-d.y, d.x).normalize();
  if (n.y < 0) n.negate();
  return toe.add(n.multiplyScalar(R));
}
function solveTheta(h: number) {
  let lo = -0.6, hi = 1.75;
  for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (contactCenter(m).y < h) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
const THETA_KICK = solveTheta(R);
const REACH = contactCenter(THETA_KICK).x;

/** 纸板守门员：平面剪纸（朝 -x 看向罚球者），插在木杆上 */
function buildKeeper(): { root: THREE.Group; pivot: THREE.Group } {
  const root = new THREE.Group();
  const pivot = new THREE.Group();
  pivot.position.y = 0.5;
  root.add(pivot);
  const k = new PaintKit();
  const T = 0.045; // 纸板厚度
  // 身子：圆角纸板（扁圆柱拉成竖椭圆），赭黄球衣 + 两道青色条纹
  k.cyl(0.26, 0.26, T, 18, '#E0A84B', [0, 0.08, 0], { cls: CLS.detail, rot: [0, 0, Math.PI / 2], scale: [1, 1, 1.35], flat: true });
  for (const y of [-0.02, 0.16]) k.box(T + 0.006, 0.05, 0.42, PAL.teal, [0, y, 0], { cls: CLS.detail, flat: true });
  // 头：奶油圆片 + 两颗豆豆眼 + 腮红（萌态，不写字）
  k.cyl(0.17, 0.17, T, 18, '#F3E3C8', [0, 0.47, 0], { cls: CLS.detail, rot: [0, 0, Math.PI / 2], flat: true });
  for (const z of [-0.06, 0.06]) k.cyl(0.022, 0.022, T + 0.01, 8, '#3A3140', [-0.004, 0.49, z], { cls: CLS.detail, rot: [0, 0, Math.PI / 2], flat: true });
  for (const z of [-0.1, 0.1]) k.cyl(0.03, 0.03, T + 0.008, 8, PAL.rose, [-0.003, 0.43, z], { cls: CLS.detail, rot: [0, 0, Math.PI / 2], flat: true });
  k.box(T + 0.004, 0.06, 0.36, '#C0583A', [0, 0.6, 0], { cls: CLS.detail, flat: true }); // 小帽檐
  // 手臂举成 V 字 + 大手套
  for (const s of [-1, 1]) {
    k.box(T, 0.36, 0.08, '#E0A84B', [0, 0.32, s * 0.3], { cls: CLS.detail, rot: [s * 0.62, 0, 0], flat: true });
    k.cyl(0.11, 0.11, T + 0.01, 14, '#F2F0E6', [0, 0.48, s * 0.42], { cls: CLS.detail, rot: [0, 0, Math.PI / 2], flat: true });
  }
  // 腿 + 木杆（纸板插在杆上）
  for (const s of [-1, 1]) k.box(T, 0.24, 0.09, '#3F5A52', [0, -0.2, s * 0.08], { cls: CLS.detail, flat: true });
  k.cyl(0.03, 0.035, 0.5, 6, '#8E6848', [0.03, -0.3, 0], { cls: CLS.detail });
  k.finish(pivot);
  return { root, pivot };
}

interface Ball { p: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3; q: THREE.Quaternion; ground: boolean }

export function createPenalty(venue: Venue, sv: GameServices, aimScene: THREE.Scene): ParkGame & { switchTo?: () => void } {
  const group = new THREE.Group();
  const C = venue.center.clone();
  const X = venue.axisX.clone(), Z = venue.axisZ.clone();
  const gy = venue.groundY;
  const gl = venue.goals[1].clone();            // 东端球门（+x）
  const gx = gl.clone().sub(C).dot(X);
  const { halfWidth: GW, height: GH, depth: GD, post: PR } = venue.goal;
  const spot = C.clone().addScaledVector(X, gx - SPOT_BACK).setY(gy + R);
  const L = (lx: number, y: number, lz: number) => C.clone().addScaledVector(X, lx).addScaledVector(Z, lz).setY(gy + y);

  // ---- 看山 ----
  const rig = new PuppetRig(S, gy, sv);
  rig.visible = false;
  group.add(rig.puppet.mesh, rig.shadow);

  // ---- 球 ----
  const ballKit = new PaintKit();
  ballKit.add(soccerBallGeometry(R), '#FFFFFF', [0, 0, 0], { cls: CLS.wash, keepColors: true, pigment: 0.55 });
  const ballMesh = ballKit.finish();
  ballMesh.visible = false;
  group.add(ballMesh);
  const shadowMat = paintMaterial({ color: '#34304B', cls: CLS.bare, opacity: 0.3, pigment: 0.2 });
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(1, 20), shadowMat);
  ballShadow.rotation.x = -Math.PI / 2;
  ballShadow.renderOrder = 1;
  ballShadow.visible = false;
  group.add(ballShadow);
  const ball: Ball = { p: spot.clone(), v: new THREE.Vector3(), w: new THREE.Vector3(), q: new THREE.Quaternion(), ground: true };

  // ---- 守门员 + 门前滑轨 ----
  const keeper = buildKeeper();
  keeper.root.visible = false;
  group.add(keeper.root);
  const railKit = new PaintKit();
  railKit.box(0.08, 0.05, GW * 2 - 0.2, '#8E6848', [0, 0.025, 0], { cls: CLS.detail, grainKind: 1 });
  for (const z of [-GW + 0.15, GW - 0.15]) railKit.box(0.2, 0.08, 0.08, '#6E5240', [0, 0.04, z], { cls: CLS.detail });
  const rail = railKit.finish();
  rail.visible = false;
  group.add(rail);
  const keeperX = gx - 0.22;
  rail.position.copy(L(keeperX, 0, 0)).setY(gy);
  const kp = { z: 0, vz: 0, tilt: 0, hop: 0, vy: 0, targetZ: 0, targetTilt: 0, diving: false, react: 0, happy: 0 };

  // ---- 瞄准虚线 ----
  const aim = new AimLine('#FFF1D2');
  aimScene.add(aim.mesh);

  // ---- 状态 ----
  let state: State = 'idle';
  let active = false;
  let presented = false;
  let stateT = 0;
  let shot = 0;
  const results: (Outcome | null)[] = Array(SHOTS).fill(null);
  let outcome: Outcome | null = null;
  let touchedKeeper = false;
  let crossed = false;
  let power = 0.5;
  let aimTarget = L(gx, 0.6, 0);
  let dragFrom: { x: number; y: number } | null = null;
  let pendingV: THREE.Vector3 | null = null;
  let kickT = -1;
  let hitstop = 0;
  const best = bestStore('penalty');
  best.load(() => syncHud());
  const wind = () => new THREE.Vector3(0.9 * WORLD.uWind.value, 0, 0.22 * WORLD.uWind.value);

  // 看山站位：助跑起点 / 踢球站位（球在他脚前）
  const stance = () => {
    const { x, n } = rig.axes();
    return spot.clone().addScaledVector(x, -REACH).addScaledVector(n, -OFF).setY(gy);
  };
  const runupFrom = () => stance().addScaledVector(X, -1.25).addScaledVector(Z, 0.55);

  // ---------- 物理 ----------
  function step(b: Ball, dt: number, live: boolean) {
    const wa = wind();
    if (!b.ground) {
      b.v.addScaledVector(new THREE.Vector3(0, -G, 0).add(wa), dt);
      b.v.addScaledVector(new THREE.Vector3().crossVectors(b.w, b.v), 0.003 * dt);
      b.v.multiplyScalar(Math.exp(-0.05 * dt));
    } else {
      const vh = new THREE.Vector3(b.v.x, 0, b.v.z);
      const s0 = vh.length(), s1 = s0 * Math.exp(-1.25 * dt) - 0.8 * dt;
      if (s1 < 0.03 || s0 < 1e-6) vh.set(0, 0, 0); else vh.multiplyScalar(s1 / s0);
      b.v.set(vh.x, 0, vh.z);
      b.w.copy(new THREE.Vector3(0, 1, 0).cross(vh).multiplyScalar(-1 / R));
    }
    const prev = b.p.clone();
    b.p.addScaledVector(b.v, dt);
    if (b.p.y < gy + R) {
      b.p.y = gy + R;
      const sp = -b.v.y;
      if (sp > 0.9) {
        b.v.y = sp * 0.5; b.v.x *= 0.8; b.v.z *= 0.8;
        if (live) { sv.sfx.bounce(sp); sv.fx.burst({ at: b.p.clone().setY(gy + 0.03), kind: WORLD.uRain.value > 0.3 ? 'water' : 'grass', count: 6, dir: new THREE.Vector3(0, 1, 0), spread: 1, speed: [0.6, 1.5], size: [0.03, 0.05], ground: gy + 0.02, life: [0.3, 0.6] }); }
      } else { b.v.y = 0; b.ground = true; }
    }
    if (live) collide(b, prev);
    // 场边软挡板
    const lx = b.p.clone().sub(C).dot(X), lz = b.p.clone().sub(C).dot(Z);
    const limX = venue.half.x + (Math.abs(lz) < GW ? GD + 0.1 : 0.6), limZ = venue.half.y + 0.6;
    if (Math.abs(lx) > limX) { b.p.addScaledVector(X, Math.sign(lx) * limX - lx); b.v.addScaledVector(X, -1.5 * b.v.dot(X)); }
    if (Math.abs(lz) > limZ) { b.p.addScaledVector(Z, Math.sign(lz) * limZ - lz); b.v.addScaledVector(Z, -1.5 * b.v.dot(Z)); }
    const wl = b.w.length();
    if (wl > 1e-4) b.q.premultiply(new THREE.Quaternion().setFromAxisAngle(b.w.clone().divideScalar(wl), wl * dt));
  }

  /** 和球门 / 守门员 / 球网的碰撞（只在真实飞行里做；预判弧线不做，免得"剧透"守门员） */
  function collide(b: Ball, prev: THREE.Vector3) {
    const lx = b.p.clone().sub(C).dot(X), lz = b.p.clone().sub(C).dot(Z), ly = b.p.y - gy;
    const plx = prev.clone().sub(C).dot(X);
    const bounce = (n: THREE.Vector3, e: number) => {
      const vn = b.v.dot(n);
      if (vn < 0) b.v.addScaledVector(n, -(1 + e) * vn);
      b.ground = false;
    };
    // 门柱（竖）与横梁（横）：圆柱
    for (const s of [-1, 1]) {
      const d = new THREE.Vector2(lx - gx, lz - s * GW);
      if (ly < GH + PR && d.length() < R + PR) {
        const n2 = d.normalize();
        const n = X.clone().multiplyScalar(n2.x).addScaledVector(Z, n2.y);
        b.p.addScaledVector(n, R + PR - Math.hypot(lx - gx, lz - s * GW));
        bounce(n, 0.55);
        hitPost();
      }
    }
    {
      const d = new THREE.Vector2(lx - gx, ly - GH);
      if (Math.abs(lz) < GW && d.length() < R + PR) {
        const n2 = d.normalize();
        const n = X.clone().multiplyScalar(n2.x).add(new THREE.Vector3(0, n2.y, 0));
        b.p.addScaledVector(n, R + PR - Math.hypot(lx - gx, ly - GH));
        bounce(n, 0.5);
        hitPost();
      }
    }
    // 过门线：判进球
    if (!crossed && plx < gx && lx >= gx) {
      crossed = true;
      if (Math.abs(lz) < GW - R * 0.3 && ly < GH - R * 0.3) setOutcome('goal');
      else setOutcome(ly >= GH ? 'over' : 'wide');
    }
    // 进了网兜：撞到后网 / 侧网 / 顶网就被兜住，球网在撞网点鼓起
    if (outcome === 'goal' && lx > gx) {
      const bx = gx + GD * 0.45, ex = gx + GD;
      const backX = ex - (ex - bx) * Math.min(1, Math.max(0, ly) / GH);
      if (lx + R > backX) {
        const speed = b.v.length();
        venue.netHit(b.p.clone(), Math.min(1, speed / 9));
        if (debug.freezeOnNet && !debug.netAt) { debug.netAt = WORLD.uTime.value; debug.frozen = true; }
        b.p.addScaledVector(X, backX - R - lx);
        const vx = b.v.dot(X), vz = b.v.dot(Z);
        b.v.copy(X.clone().multiplyScalar(-0.12 * Math.abs(vx)).addScaledVector(Z, vz * 0.3).add(new THREE.Vector3(0, b.v.y * 0.3, 0)));
        b.w.multiplyScalar(0.3);
        if (speed > 1.5) sv.sfx.noiseHit(1800, 0.7, 0.35, 0.22, 0, 600);
      }
      if (Math.abs(lz) + R > GW) { b.p.addScaledVector(Z, Math.sign(lz) * (GW - R) - lz); b.v.addScaledVector(Z, -1.3 * b.v.dot(Z)); }
      if (ly + R > GH) { b.p.y = gy + GH - R; b.v.y = -Math.abs(b.v.y) * 0.3; }
    }
    // 守门员：身子（胶囊）+ 两只手套（球）
    if (!touchedKeeper && keeper.root.visible) {
      keeper.root.updateMatrixWorld(true);
      const m = keeper.pivot.matrixWorld;
      const pts: [THREE.Vector3, number][] = [
        // M6.2：碰撞体比画出来的纸板略窄——瞄准死角的球擦着手套过去也算进，不会"莫名撞手套"
        [new THREE.Vector3(0, -0.12, 0).applyMatrix4(m), 0.17],
        [new THREE.Vector3(0, 0.12, 0).applyMatrix4(m), 0.18],
        [new THREE.Vector3(0, 0.47, 0).applyMatrix4(m), 0.14],
        [new THREE.Vector3(0, 0.48, -0.42).applyMatrix4(m), 0.09],
        [new THREE.Vector3(0, 0.48, 0.42).applyMatrix4(m), 0.09],
      ];
      for (const [c, r] of pts) {
        const d = b.p.clone().sub(c);
        // 纸板很薄：x 方向（前后）只算一半厚，侧向用半径
        const dist = Math.hypot(d.x * 1.6, d.y, d.z);
        if (dist < R + r) {
          touchedKeeper = true;
          const n = d.normalize();
          n.addScaledVector(X, -0.6).normalize();
          bounce(n, 0.45);
          b.v.addScaledVector(new THREE.Vector3(0, 1, 0), 1.2);
          b.w.multiplyScalar(-0.5);
          sv.sfx.tone(260, 90, 0.12, 0.55);
          sv.sfx.noiseHit(1200, 1, 0.08, 0.25);
          sv.fx.burst({ at: b.p.clone(), kind: 'star', count: 5, speed: [1.2, 2.4], size: [0.06, 0.1], life: [0.2, 0.35] });
          if (!outcome) setOutcome('saved');
          break;
        }
      }
    }
  }

  let postCd = 0;
  function hitPost() {
    if (postCd > 0) return;
    postCd = 0.2;
    sv.sfx.tone(520, 300, 0.25, 0.5);
    sv.sfx.bell(880, 0.6, 0.12);
    if (!outcome && !crossed) setOutcome('post');
  }

  function setOutcome(o: Outcome) {
    if (outcome === 'goal') return;
    // 中柱 / 扑出后又弹进门里：算进球
    if (o === 'goal' || !outcome) outcome = o;
  }

  /** 解初速度：flight 秒后正好经过球门平面上的 target（不含风——风偏要靠玩家自己看虚线修正） */
  function solveV(target: THREE.Vector3, pw: number) {
    const tf = THREE.MathUtils.lerp(0.9, 0.42, pw);
    const d = target.clone().sub(ball.p);
    return new THREE.Vector3(d.x / tf, d.y / tf + 0.5 * G * tf, d.z / tf);
  }

  /** 预判弧线：和真实飞行同一套积分（含风），不做守门员碰撞 */
  function preview(v: THREE.Vector3) {
    const b: Ball = { p: ball.p.clone(), v: v.clone(), w: new THREE.Vector3(), q: new THREE.Quaternion(), ground: false };
    const pts = [b.p.clone()];
    for (let t = 0; t < 1.6; t += SUB) {
      step(b, SUB, false);
      if (Math.round(t / SUB) % 6 === 0) pts.push(b.p.clone());
      if (b.p.clone().sub(C).dot(X) > gx + 0.1 || b.ground) break;
    }
    pts.push(b.p.clone());
    return pts;
  }

  // ---------- 守门员 ----------
  function keeperReact(v: THREE.Vector3) {
    // 预判过门线的位置
    const b: Ball = { p: ball.p.clone(), v: v.clone(), w: new THREE.Vector3(), q: new THREE.Quaternion(), ground: false };
    let zc = 0, yc = 0.5, tc = 0.6;
    for (let t = 0; t < 1.6; t += SUB) {
      step(b, SUB, false);
      if (b.p.clone().sub(C).dot(X) >= keeperX) { zc = b.p.clone().sub(C).dot(Z); yc = b.p.y - gy; tc = t; break; }
    }
    // 守门员猜方向（M6.2 调低）：猜中率 22%–38%，球越快越难猜中；猜错就明确扑向另一侧（不留在门中间靠宽身子误挡）
    const forced = debug.keeperRead as boolean | null;
    const read = forced ?? Math.random() < 0.22 + 0.16 * THREE.MathUtils.clamp((tc - 0.45) / 0.4, 0, 1);
    const away = -Math.sign(zc || (Math.random() - 0.5));
    const side = read ? zc : away * (0.6 + 0.3 * Math.random());
    kp.targetZ = THREE.MathUtils.clamp(side * 0.85, -0.85, 0.85);
    kp.targetTilt = THREE.MathUtils.clamp((Math.abs(side) - 0.35) * 1.3, 0, 1.15) * Math.sign(side || 1);
    if (yc > 0.85 && Math.abs(side) < 0.9) kp.vy = 2.2; // 高球：原地起跳
    kp.react = 0.18 + 0.04 * Math.random(); // 反应 0.18–0.22 秒
    kp.diving = true;
  }

  function updateKeeper(dt: number, t: number) {
    if (!kp.diving) {
      // 平时：在门前左右轻晃，盯着球
      const want = Math.sin(t * 1.7) * 0.32 + Math.sin(t * 0.63) * 0.12;
      kp.z += (want - kp.z) * Math.min(1, dt * 3);
      kp.tilt += (Math.sin(t * 1.7 + 0.5) * 0.06 - kp.tilt) * Math.min(1, dt * 4);
    } else if (kp.react > 0) kp.react -= dt;
    else {
      const dz = kp.targetZ - kp.z;
      kp.z += THREE.MathUtils.clamp(dz, -KEEPER_SPEED * dt, KEEPER_SPEED * dt);
      kp.tilt += (kp.targetTilt - kp.tilt) * Math.min(1, dt * 9);
    }
    if (kp.vy !== 0 || kp.hop > 0) {
      kp.hop += kp.vy * dt;
      kp.vy -= 9 * dt;
      if (kp.hop <= 0) { kp.hop = 0; kp.vy = 0; }
    }
    if (kp.happy > 0) { kp.happy -= dt; kp.hop = Math.max(kp.hop, Math.abs(Math.sin(kp.happy * 9)) * 0.12); }
    keeper.root.position.copy(L(keeperX, 0, kp.z)).setY(gy + kp.hop);
    keeper.pivot.rotation.x = kp.tilt; // 绕球门线方向倒向 ±z（飞身扑）
  }

  // ---------- 流程 ----------
  const TEXT: Record<Outcome, string> = { goal: '进啦！', saved: '被扑出', post: '中柱！', wide: '偏了', over: '踢飞了' };
  function syncHud() {
    const goals = results.filter((r) => r === 'goal').length;
    sv.hud.setLabel('进球');
    sv.hud.set(goals, best.get());
    sv.hud.pips(results.map((r, i) => (r ? (r === 'goal' ? 'hit' : 'miss') : i === shot && active && state !== 'result' ? 'now' : 'pending')));
  }

  function toAim() {
    state = 'aim';
    stateT = 0;
    ball.p.copy(spot); ball.v.set(0, 0, 0); ball.w.set(0, 0, 0); ball.ground = true;
    outcome = null; touchedKeeper = false; crossed = false; pendingV = null; kickT = -1;
    kp.diving = false; kp.targetTilt = 0; kp.vy = 0;
    rig.faceTo = 1;
    sv.hud.hint(matchMedia('(pointer: coarse)').matches ? '按住拖动：拉出虚线瞄准，松手射门' : '按住拖动：拉出虚线瞄准，松手射门（拖得越远力度越大）');
    syncHud();
  }

  function release() {
    if (state !== 'aim' || !pendingV) return;
    aim.opacity = 0;
    sv.hud.hint('');
    // 力度越大越难控：落点随机偏一点
    const scatter = 0.08 * power * power; // M6.2：大力射门只轻微偏离，基本打向虚线瞄的位置
    const target = aimTarget.clone().addScaledVector(Z, (Math.random() - 0.5) * 2 * scatter).add(new THREE.Vector3(0, (Math.random() - 0.5) * scatter, 0));
    pendingV = solveV(target, power);
    state = 'runup';
    stateT = 0;
    rig.faceTo = 1;
  }

  function kick() {
    if (!pendingV) return;
    ball.v.copy(pendingV);
    ball.ground = false;
    const fwd = new THREE.Vector3(ball.v.x, 0, ball.v.z);
    const axis = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), fwd).normalize();
    ball.w.copy(axis.multiplyScalar(-(8 + power * 10))).add(new THREE.Vector3(0, (Math.random() - 0.5) * 4, 0));
    hitstop = 0.03;
    rig.pulse();
    sv.sfx.kick(0.6 + power * 0.4, 'perfect');
    sv.fx.burst({ at: ball.p.clone(), kind: 'star', count: 6, speed: [1.4, 2.8], size: [0.06, 0.12], life: [0.2, 0.36] });
    sv.fx.burst({ at: ball.p.clone().setY(gy + 0.05), kind: WORLD.uRain.value > 0.3 ? 'water' : 'grass', count: 8, dir: new THREE.Vector3(0, 1, 0).addScaledVector(X, 0.5), spread: 0.9, speed: [0.9, 2.0], size: [0.02, 0.045], ground: gy + 0.02, life: [0.35, 0.7] });
    keeperReact(ball.v.clone());
    state = 'flight';
    stateT = 0;
    debug.lastKick = { power: +power.toFixed(2), v: ball.v.toArray().map((x) => +x.toFixed(2)) };
  }

  function resolve() {
    const o = outcome ?? 'wide';
    results[shot] = o;
    state = 'after';
    stateT = 0;
    const head = rig.headTop().add(new THREE.Vector3(0, 0.4, 0));
    const sc = head.clone().project(sv.camera);
    sv.hud.pop(TEXT[o], o === 'goal' ? 'perfect' : o === 'post' ? 'save' : 'good', (sc.x * 0.5 + 0.5) * innerWidth, (-sc.y * 0.5 + 0.5) * innerHeight);
    if (o === 'goal') {
      venue.flash(1);
      rig.cheer(1.2);
      sv.sfx.milestone();
      sv.fx.burst({ at: L(gx + 0.4, 0.8, ball.p.clone().sub(C).dot(Z)), kind: 'star', count: 14, speed: [1.6, 3.4], size: [0.08, 0.16], life: [0.3, 0.55] });
    } else {
      rig.slump();
      if (o === 'saved') kp.happy = 0.9;
      sv.sfx.whiff();
    }
    debug.lastOutcome = o;
    syncHud();
  }

  function finish() {
    state = 'result';
    const goals = results.filter((r) => r === 'goal').length;
    const rec = best.save(goals);
    syncHud();
    sv.hud.hint('');
    sv.hud.showCard({
      title: '点球大战',
      lines: [['本局进球', `${goals} / ${SHOTS}`], ['历史最佳', `${best.get()} / ${SHOTS}`]],
      record: rec ? '新纪录！看山记住了' : goals === SHOTS ? '五发全中！' : null,
      actions: [{ act: 'again', label: '再来一局' }, { act: 'switch', label: '切去颠球' }, { act: 'exit', label: '退出球局' }],
    });
    sv.result({ game: 'penalty', score: goals, best: best.get(), isRecord: rec });
  }

  function newRound() {
    shot = 0;
    results.fill(null);
    sv.hud.hideResult();
    rig.place(runupFrom(), 1);
    toAim();
  }

  // ---------- 每帧 ----------
  function substep(dt: number, t: number) {
    if (hitstop > 0) { hitstop -= dt; return; }
    stateT += dt;
    postCd = Math.max(0, postCd - dt);
    if (state === 'runup') {
      const d = rig.moveToward(stance(), 3.0, dt);
      if (d < 0.18 && kickT < 0) { kickT = 0; rig.kick(THETA_KICK + 0.75, 0.13, 0.3); }
      if (kickT >= 0) { kickT += dt; if (kickT >= 0.07) kick(); }
    } else if (state === 'aim') rig.moveToward(runupFrom(), 1.6, dt);
    else if (state === 'flight' || state === 'after') rig.brake(dt);
    else if (state === 'reset') {
      const d = rig.moveToward(runupFrom(), 2.2, dt);
      if (d < 0.05 && stateT > 0.5) toAim();
    }
    if (state === 'flight' || state === 'after' || state === 'reset' || state === 'result' || state === 'idle') step(ball, dt, state === 'flight' || state === 'after');
    if (state === 'flight') {
      const settled = ball.ground && ball.v.length() < 0.15;
      if (outcome === 'goal' && stateT > 0.5) resolve();
      else if (outcome && outcome !== 'goal' && (stateT > 1.2 || settled)) resolve();
      else if (stateT > 2.6 || (settled && stateT > 0.8)) resolve();
    } else if (state === 'after' && stateT > 1.6) {
      shot++;
      if (shot >= SHOTS) finish();
      else { state = 'reset'; stateT = 0; ball.p.copy(spot); ball.v.set(0, 0, 0); ball.ground = true; kp.diving = false; kp.targetTilt = 0; syncHud(); }
    }
    updateKeeper(dt, t);
  }

  function sync() {
    ballMesh.position.copy(ball.p);
    ballMesh.quaternion.copy(ball.q);
    const h = ball.p.y - gy - R;
    ballShadow.position.copy(ball.p).setY(gy + 0.03);
    ballShadow.scale.setScalar(R * (1.05 + h * 0.16));
    shadowMat.uniforms.uOpacity.value = 0.34 * Math.max(0.25, 1 - h / 4.5);
    rig.sync(sv.camera, venue.lampK());
  }

  // 镜头：罚球者身后斜侧
  const camDir = new THREE.Vector3().addScaledVector(X, -3.4).addScaledVector(Z, 3.0).add(new THREE.Vector3(0, 2.3, 0)).normalize();
  const widePts = () => [
    L(gx - SPOT_BACK - 1.9, 0, 1.2), L(gx - SPOT_BACK - 1.6, 2.2, 0.9), L(gx - SPOT_BACK + 0.4, 0, -0.6),
    L(gx, GH + 0.45, -GW - 0.5), L(gx, GH + 0.45, GW + 0.5), L(gx + GD, 0, -GW - 0.4), L(gx + GD, 0, GW + 0.4), L(gx, 0, -GW - 0.6), L(gx, 0, GW + 0.6),
  ];

  const debug: Record<string, unknown> = {
    state: () => ({ state, shot, results: [...results], outcome, keeper: { z: +kp.z.toFixed(2), tilt: +kp.tilt.toFixed(2) }, ball: ball.p.clone().sub(C).toArray().map((v) => +v.toFixed(2)) }),
    /** 脚本用：直接按"球门平面上的落点 + 力度"射门（跳过拖动） */
    shoot: (z: number, y: number, pw = 0.6) => {
      if (state !== 'aim') return false;
      aimTarget = L(gx, y, z); power = pw; pendingV = solveV(aimTarget, power); release(); return true;
    },
    /** 脚本用：守门员这一脚必定扑错 / 扑对（null = 正常随机） */
    keeperRead: null as null | boolean,
    lastKick: null, lastOutcome: null,
    /** 脚本截图用：球撞网那一刻冻住玩法（世界时间另由 __stage.freeze 控制，好拍到球网鼓起） */
    freezeOnNet: false, netAt: 0, frozen: false,
  };

  function setVisible(on: boolean) {
    rig.visible = on; ballMesh.visible = on; ballShadow.visible = on; keeper.root.visible = on; rail.visible = on;
  }

  return {
    id: 'penalty',
    title: '点球大战',
    group,
    debug,
    get active() { return active; },
    present(on: boolean) {
      presented = on;
      setVisible(on);
      if (on) { rig.place(runupFrom(), 1); ball.p.copy(spot); ball.v.set(0, 0, 0); ball.ground = true; kp.diving = false; state = 'idle'; }
      sync();
    },
    start() {
      active = true;
      presented = true;
      setVisible(true);
      sv.hud.show(true);
      newRound();
    },
    stop() {
      active = false;
      state = 'idle';
      aim.opacity = 0;
      dragFrom = null;
      sv.hud.show(false);
      sv.hud.pips(null);
    },
    tap() { /* 点球用拖动 */ },
    restart: () => newRound(),
    pointer(type, ray, screen) {
      if (!active) return;
      if (state === 'result') return;
      if (type === 'down') {
        if (state !== 'aim') return;
        sv.sfx.unlock();
        dragFrom = { ...screen };
      }
      if (!dragFrom || state !== 'aim') return;
      if (type === 'move' || type === 'down') {
        // 落点：指针在球门平面（x = 球门线）上的位置
        const nX = X.clone();
        const plane = new THREE.Plane(nX, -nX.dot(gl));
        const hit = ray.intersectPlane(plane, new THREE.Vector3());
        if (hit) {
          const lz = THREE.MathUtils.clamp(hit.clone().sub(C).dot(Z), -GW - 1.0, GW + 1.0);
          const y = THREE.MathUtils.clamp(hit.y - gy, R, GH + 1.0);
          aimTarget = L(gx, y, lz);
        }
        const dist = Math.hypot(screen.x - dragFrom.x, screen.y - dragFrom.y);
        power = shotPower(dist);
        pendingV = solveV(aimTarget, power);
        aim.set(preview(pendingV));
        aim.opacity = dist > 8 ? 1 : 0.35;
        aim.width = 0.05 + 0.05 * power;
      }
      if (type === 'up') {
        const dist = Math.hypot(screen.x - dragFrom.x, screen.y - dragFrom.y);
        dragFrom = null;
        if (dist < 12) { aim.opacity = 0; sv.hud.hint('按住拖动：拉出虚线瞄准，松手射门'); return; }
        release();
      }
    },
    update(dt: number, now: number) {
      if (!presented || debug.frozen) { sync(); return; }
      const n = Math.max(1, Math.round(dt / SUB));
      for (let i = 0; i < n; i++) substep(dt / n, now / 1000);
      rig.update(dt, now / 1000);
      if (state === 'aim' && dragFrom && pendingV) aim.set(preview(pendingV)); // 风在变：虚线跟着动
      sv.fx.update(dt);
      sync();
    },
    view() {
      const pts = widePts();
      return { dir: camDir.clone(), wide: pts, focus: [...pts, ball.p.clone()], zoom: 'wide' as const };
    },
  };
}
