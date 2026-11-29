/**
 * 红土篮球半场 · 弧线投篮（M6 · 不限时 · 3 颗心 · 投进换点）。
 *
 *   规则   没有倒计时；每局 3 颗小爱心，投丢扣一颗，投进不扣；心用完结算
 *   换点   罚球线起投；每投进一球，看山双腿交替跑到下一个点（罚球线 → 左底角 → 右底角 → 左 45° → 弧顶 → 右 45° → …），
 *          镜头平滑跟过去，篮筐和看山始终完整入画
 *   瞄准   按住拖动：拖得越远出手越有劲，左右拖微调方向；拉出一条手绘虚线抛物线（只给前半段，
 *          和真实飞行同一套积分，暴雨横风会让它偏过去——看角旗和雨丝斜度自己修正）
 *   出手   松手 → 看山微蹲、纵身起跳，跳到最高点举球出手
 *   物理   3D 篮球受重力、回旋、横风；篮板与篮筐真实弹性碰撞（擦板进、弹框进、弹出）；进网时篮网被拽长抖动
 *   计分   进球 +1；空心入网（不碰板不碰框）双倍 +2，刷网声 + 灯塔闪 + 飘字「空心！」
 *   投丢   球真实弹飞落地滚停，扣一颗心，看山原地接下一球
 */
import * as THREE from 'three';
import { PaintKit } from '../painted/kit';
import { CLS, paintMaterial, WORLD } from '../painted/materials';
import { bestStore } from '../host';
import { AimLine } from './aim';
import { PuppetRig } from './rig';
import type { CourtVenue, GameServices, ParkGame } from './types';

const S = 2.0;
const R = 0.12;           // 篮球半径
const G = 7.6;
const SUB = 1 / 240;
const HEARTS = 3;
/** 两种玩法：轻松换点（每个投篮点 3 颗心，换点回满）/ 一命挑战（全程 1 颗心，投丢就结算） */
export type HoopMode = 'easy' | 'one';
const HOOP_MODES: { id: HoopMode; label: string; title: string }[] = [
  { id: 'easy', label: '轻松换点', title: '红土篮球 · 轻松换点' },
  { id: 'one', label: '一命挑战', title: '红土篮球 · 一命挑战' },
];
/** 横向拖动死区（像素）：只想拉远近调力度时，手抖一点不会把球拉偏 */
const YAW_DEAD = 18;
const ANGLE = (54 * Math.PI) / 180;
const JUMP_H = 0.34, JUMP_T = 0.27;

type State = 'idle' | 'ready' | 'windup' | 'flight' | 'after' | 'move' | 'result';
interface Ball { p: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3; q: THREE.Quaternion; ground: boolean }

/** 水彩篮球：暖橙球皮 + 深色缝线（顶点色画出两条大圆缝和两条弧缝） */
function basketballGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(R, 3);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const cols = new Float32Array(p.count * 3);
  const skin = new THREE.Color('#D9743F'), seam = new THREE.Color('#5A3A30');
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i).normalize();
    const curve = Math.abs(Math.abs(v.x) - 0.62 * (1 - v.y * v.y * 0.4));
    const d = Math.min(Math.abs(v.y), Math.abs(v.z), curve);
    const c = skin.clone().multiplyScalar(0.95 + 0.1 * v.y).lerp(seam, THREE.MathUtils.smoothstep(0.09, 0.03, d));
    cols.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

export function createHoop(court: CourtVenue, sv: GameServices, aimScene: THREE.Scene): ParkGame {
  const group = new THREE.Group();
  const gy = court.groundY;
  const rim = court.rim;
  const board = court.board;

  const rig = new PuppetRig(S, gy, sv);
  rig.visible = false;
  group.add(rig.puppet.mesh, rig.shadow);

  const kit = new PaintKit();
  kit.add(basketballGeometry(), '#FFFFFF', [0, 0, 0], { cls: CLS.wash, keepColors: true, pigment: 0.6 });
  const ballMesh = kit.finish();
  ballMesh.visible = false;
  group.add(ballMesh);
  const shadowMat = paintMaterial({ color: '#34304B', cls: CLS.bare, opacity: 0.3, pigment: 0.2 });
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(1, 20), shadowMat);
  ballShadow.rotation.x = -Math.PI / 2;
  ballShadow.renderOrder = 1;
  ballShadow.visible = false;
  group.add(ballShadow);
  const ball: Ball = { p: new THREE.Vector3(), v: new THREE.Vector3(), w: new THREE.Vector3(), q: new THREE.Quaternion(), ground: true };

  const aim = new AimLine('#FFE9C8');
  aimScene.add(aim.mesh);

  let state: State = 'idle';
  let active = false;
  let presented = false;
  let stateT = 0;
  let spotIdx = 0;
  let mode: HoopMode = 'easy';
  const maxHearts = () => (mode === 'one' ? 1 : HEARTS);
  let hearts = HEARTS;
  let score = 0;
  let streak = 0;
  let bestStreak = 0;
  let touched: 'none' | 'board' | 'rim' | 'both' = 'none';
  let scored = false;
  let below = false;
  let dragFrom: { x: number; y: number } | null = null;
  let power = 0.5, yaw = 0;
  let pendingV: THREE.Vector3 | null = null;
  let netT = -1;
  let clankCd = 0;
  let jumped = false;
  const bests: Record<HoopMode, ReturnType<typeof bestStore>> = { easy: bestStore('hoop'), one: bestStore('hoopOne') };
  bests.easy.load(() => syncHud());
  bests.one.load(() => syncHud());
  const best = () => bests[mode];
  const wind = () => new THREE.Vector3(0.9 * WORLD.uWind.value, 0, 0.22 * WORLD.uWind.value);
  const spot = () => court.spots[spotIdx].at.clone().setY(gy);

  // ---------- 出手点与初速度 ----------
  /** 跳到最高点时球的位置（举过头顶、略朝篮筐） */
  function releasePoint() {
    const head = rig.headTop();
    const to = rim.center.clone().sub(rig.p).setY(0).normalize();
    return head.add(new THREE.Vector3(0, JUMP_H + 0.1 - rig.hop, 0)).addScaledVector(to, 0.12);
  }
  /** 给定出手点，54° 仰角正好落进圈心需要的速度（不含风） */
  function perfectSpeed(from: THREE.Vector3) {
    const d = Math.hypot(rim.center.x - from.x, rim.center.z - from.z);
    const h = rim.center.y - from.y;
    const c = Math.cos(ANGLE);
    const den = 2 * c * c * (d * Math.tan(ANGLE) - h);
    return den > 0 ? Math.sqrt((G * d * d) / den) : 6;
  }
  function shotVelocity(from: THREE.Vector3) {
    const dir = rim.center.clone().sub(from).setY(0).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const v = perfectSpeed(from) * (0.8 + 0.4 * power);
    return dir.multiplyScalar(v * Math.cos(ANGLE)).add(new THREE.Vector3(0, v * Math.sin(ANGLE), 0));
  }

  // ---------- 物理 ----------
  function step(b: Ball, dt: number, live: boolean) {
    if (!b.ground) {
      b.v.addScaledVector(new THREE.Vector3(0, -G, 0).add(wind()), dt);
      b.v.addScaledVector(new THREE.Vector3().crossVectors(b.w, b.v), 0.0025 * dt);
      b.v.multiplyScalar(Math.exp(-0.04 * dt));
    } else {
      const vh = new THREE.Vector3(b.v.x, 0, b.v.z);
      const s0 = vh.length(), s1 = s0 * Math.exp(-0.9 * dt) - 0.6 * dt;
      if (s1 < 0.03 || s0 < 1e-6) vh.set(0, 0, 0); else vh.multiplyScalar(s1 / s0);
      b.v.set(vh.x, 0, vh.z);
      b.w.copy(new THREE.Vector3(0, 1, 0).cross(vh).multiplyScalar(-1 / R));
    }
    const prev = b.p.clone();
    b.p.addScaledVector(b.v, dt);
    if (b.p.y < gy + R) {
      b.p.y = gy + R;
      const sp = -b.v.y;
      if (sp > 0.6) {
        b.v.y = sp * 0.66; b.v.x *= 0.86; b.v.z *= 0.86;
        if (live) { sv.sfx.tone(140, 70, 0.1, Math.min(0.5, sp * 0.1)); if (sp > 2) sv.fx.burst({ at: b.p.clone().setY(gy + 0.03), kind: WORLD.uRain.value > 0.3 ? 'water' : 'dust', count: 5, dir: new THREE.Vector3(0, 1, 0), spread: 1, speed: [0.5, 1.2], size: [0.025, 0.045], ground: gy + 0.02, life: [0.3, 0.55] }); }
      } else { b.v.y = 0; b.ground = true; }
    }
    if (live) collide(b, prev);
    // 场边木栏：滚到边上被挡回来
    const { min, max } = court.bounds;
    if (b.p.x < min.x || b.p.x > max.x) { b.p.x = THREE.MathUtils.clamp(b.p.x, min.x, max.x); b.v.x *= -0.4; }
    if (b.p.z < min.y || b.p.z > max.y) { b.p.z = THREE.MathUtils.clamp(b.p.z, min.y, max.y); b.v.z *= -0.4; }
    const wl = b.w.length();
    if (wl > 1e-4) b.q.premultiply(new THREE.Quaternion().setFromAxisAngle(b.w.clone().divideScalar(wl), wl * dt));
  }

  function touch(k: 'board' | 'rim') {
    touched = touched === 'none' ? k : touched === k ? k : 'both';
  }

  function collide(b: Ball, prev: THREE.Vector3) {
    // 篮板：一块有厚度的平板
    const rel = b.p.clone().sub(board.center);
    const dn = rel.dot(board.normal);
    if (Math.abs(rel.x) < board.halfW + R * 0.3 && Math.abs(rel.y) < board.halfH + R * 0.3 && dn < R && dn > -0.08) {
      b.p.addScaledVector(board.normal, R - dn);
      const vn = b.v.dot(board.normal);
      if (vn < 0) {
        b.v.addScaledVector(board.normal, -1.62 * vn);
        b.v.multiplyScalar(0.92);
        if (!scored) touch('board');
        if (Math.abs(vn) > 0.8) { sv.sfx.tone(180, 110, 0.09, 0.4); sv.sfx.noiseHit(900, 1.2, 0.06, 0.15); }
      }
    }
    // 篮筐：圆环（离球心最近的圈上一点）
    const q = b.p.clone().sub(rim.center);
    const rh = Math.hypot(q.x, q.z);
    if (rh > 1e-4) {
      const closest = rim.center.clone().add(new THREE.Vector3((q.x / rh) * rim.radius, 0, (q.z / rh) * rim.radius));
      const d = b.p.clone().sub(closest);
      const dl = d.length();
      if (dl < R + rim.tube) {
        const n = d.divideScalar(dl || 1);
        b.p.copy(closest).addScaledVector(n, R + rim.tube);
        const vn = b.v.dot(n);
        if (vn < 0) {
          // 篮筐偏"软"一点（M6.2）：法向回弹 0.38、整体再耗一点能量，擦框球更容易滚进去，不会明明很准却弹飞
          b.v.addScaledVector(n, -1.38 * vn);
          b.v.multiplyScalar(0.84);
          b.w.multiplyScalar(-0.6);
          if (!scored) touch('rim');
          if (clankCd <= 0 && Math.abs(vn) > 0.4) { clankCd = 0.12; sv.sfx.bell(620, 0.35, 0.09); sv.sfx.tone(330, 200, 0.12, 0.3); }
        }
      }
    }
    // 进球：从上往下穿过圈面，而且在圈内
    if (!scored && prev.y > rim.center.y && b.p.y <= rim.center.y && b.v.y < 0 && rh < rim.radius - R * 0.3) {
      scored = true;
      netT = 0;
      court.netKick(touched === 'none' ? 1 : 0.6);
      if (debug.freezeOnScore) { debug.netAt = WORLD.uTime.value; debug.frozen = true; }
      if (touched === 'none') sv.sfx.noiseHit(4200, 0.5, 0.42, 0.28, 0, 1600); // 刷网声
      else sv.sfx.noiseHit(3200, 0.7, 0.3, 0.2, 0, 1400);
    }
    // 网兜：进球后穿网时被网拖慢一下，从网底掉出来
    if (scored && netT >= 0 && b.p.y < rim.center.y && b.p.y > rim.center.y - 0.5 && rh < rim.radius + 0.05) {
      b.v.x *= Math.exp(-9 * SUB); b.v.z *= Math.exp(-9 * SUB);
      b.v.y *= Math.exp(-3 * SUB);
      b.p.x += (rim.center.x - b.p.x) * 0.02; b.p.z += (rim.center.z - b.p.z) * 0.02;
    }
    if (prev.y > rim.center.y - 0.1 && b.p.y <= rim.center.y - 0.1) below = true;
  }

  // ---------- 流程 ----------
  function syncHud() {
    sv.hud.setLabel('得分');
    sv.hud.set(score, Math.max(best().get(), score));
    sv.hud.hearts(hearts, maxHearts());
  }

  function holdBall() {
    ball.ground = false;
    ball.v.set(0, 0, 0);
    ball.w.set(0, 0, 0);
    ball.p.copy(rig.headTop()).add(new THREE.Vector3(0, 0.14, 0)).addScaledVector(rim.center.clone().sub(rig.p).setY(0).normalize(), 0.06);
  }

  function faceHoop() {
    const x = rig.axes().x;
    rig.faceTo = rim.center.clone().sub(rig.p).dot(x) >= 0 ? 1 : -1;
  }

  function toReady() {
    state = 'ready';
    stateT = 0;
    touched = 'none'; scored = false; below = false; pendingV = null; netT = -1;
    faceHoop();
    holdBall();
    sv.hud.hint(`${court.spots[spotIdx].name} · 按住拖动拉出弧线，松手起跳投篮`);
    syncHud();
  }

  function release() {
    if (state !== 'ready') return;
    aim.opacity = 0;
    sv.hud.hint('');
    state = 'windup';
    stateT = 0;
    jumped = false;
    rig.crouch(1);
  }

  function launch() {
    const from = releasePoint();
    ball.p.copy(from);
    ball.v.copy(shotVelocity(from));
    ball.ground = false;
    // 出手带一点后旋（手腕一压）
    const fwd = new THREE.Vector3(ball.v.x, 0, ball.v.z).normalize();
    ball.w.copy(new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), fwd).multiplyScalar(9));
    sv.sfx.noiseHit(700, 1, 0.12, 0.18, 0, 1500);
    state = 'flight';
    stateT = 0;
    debug.lastShot = { power: +power.toFixed(2), yaw: +yaw.toFixed(3), spot: court.spots[spotIdx].name, v: +ball.v.length().toFixed(2), perfect: +perfectSpeed(from).toFixed(2) };
  }

  function popText(text: string, tier: string) {
    const sc = rig.headTop().add(new THREE.Vector3(0, 0.45, 0)).project(sv.camera);
    sv.hud.pop(text, tier, (sc.x * 0.5 + 0.5) * innerWidth, (-sc.y * 0.5 + 0.5) * innerHeight);
  }

  function resolve(made: boolean) {
    state = 'after';
    stateT = 0;
    if (made) {
      const swish = touched === 'none';
      score += swish ? 2 : 1;
      streak++;
      bestStreak = Math.max(bestStreak, streak);
      popText(swish ? '空心！+2' : touched === 'board' ? '擦板进！' : touched === 'rim' ? '弹框进！' : '进！', swish ? 'perfect' : 'good');
      rig.cheer(1.0);
      if (swish) { court.flash(1); sv.sfx.milestone(); }
      else sv.sfx.bell(1046, 0.5, 0.12);
      sv.fx.burst({ at: rim.center.clone().add(new THREE.Vector3(0, -0.2, 0)), kind: 'star', count: swish ? 14 : 8, speed: [1.2, 2.8], size: [0.06, 0.13], life: [0.25, 0.5] });
    } else {
      hearts--;
      streak = 0;
      popText(hearts > 0 ? '没进…' : '心用完啦', 'save');
      rig.slump();
      sv.sfx.whiff();
    }
    debug.lastResult = { made, touched, score, hearts, spot: court.spots[spotIdx].name };
    syncHud();
  }

  function finish() {
    state = 'result';
    const rec = best().save(score);
    sv.hud.hint('');
    syncHud();
    sv.hud.showCard({
      title: HOOP_MODES.find((m) => m.id === mode)!.title,
      lines: [['本局得分', score], ['最多连中', bestStreak], ['投到第几个点', `${spotIdx + 1} / ${court.spots.length}`], ['历史最高', best().get()]],
      record: rec ? '新纪录！看山记住了' : null,
      actions: [{ act: 'again', label: '再来一局' }, mode === 'easy' ? { act: 'mode:one', label: '试试一命挑战' } : { act: 'mode:easy', label: '回到轻松换点' }, { act: 'exit', label: '退出球场' }],
    });
    sv.result({ game: 'hoop', mode, score, best: best().get(), isRecord: rec });
  }

  function newRound() {
    hearts = maxHearts(); score = 0; streak = 0; bestStreak = 0; spotIdx = 0;
    sv.hud.hideResult();
    state = 'move';
    stateT = 0;
  }

  function substep(dt: number) {
    stateT += dt;
    clankCd = Math.max(0, clankCd - dt);
    if (netT >= 0) netT += dt;
    if (state === 'move') {
      const d = rig.moveToward(spot(), 2.8, dt);
      if (d < 0.04 && Math.hypot(rig.v.x, rig.v.z) < 0.2) toReady();
    } else if (state === 'ready') {
      rig.brake(dt);
      holdBall();
    } else if (state === 'windup') {
      rig.brake(dt);
      // 微蹲 0.12 秒 → 起跳 → 跳到最高点出手
      if (stateT > 0.12 && !jumped) { jumped = true; rig.crouch(0); rig.jump(JUMP_H, JUMP_T); rig.armUp = 1; }
      if (rig.air) {
        ball.p.copy(releasePoint()).add(new THREE.Vector3(0, rig.hop - JUMP_H, 0));
        if (stateT > 0.12 + JUMP_T - 0.01) { rig.armUp = 0; launch(); }
      } else holdBall();
    } else if (state === 'flight' || state === 'after') rig.brake(dt);
    if (state === 'flight' || state === 'after' || state === 'idle' || state === 'result' || state === 'move') step(ball, dt, state === 'flight' || state === 'after');
    if (state === 'flight') {
      const settled = ball.ground && Math.hypot(ball.v.x, ball.v.z) < 0.25;
      if (scored && (ball.p.y < rim.center.y - 0.55 || stateT > 2.5)) resolve(true);
      else if (!scored && ((below && ball.p.y < gy + R + 0.02) || settled || stateT > 3.6)) resolve(false);
    } else if (state === 'after' && stateT > 1.3) {
      if (hearts <= 0) finish();
      else if (debug.lastResult && (debug.lastResult as { made: boolean }).made) {
        spotIdx = (spotIdx + 1) % court.spots.length; state = 'move'; stateT = 0;
        // 轻松换点：到新的点心回满（一命挑战不回心）
        const refill = mode === 'easy' && hearts < maxHearts();
        if (refill) { hearts = maxHearts(); syncHud(); popText('换点 · 回满心', 'good'); sv.sfx.bell(784, 0.4, 0.08); }
        sv.hud.hint(`下一个点：${court.spots[spotIdx].name}${refill ? ' · 心回满啦' : ''}`);
      }
      else toReady();
    }
  }

  function sync() {
    ballMesh.position.copy(ball.p);
    ballMesh.quaternion.copy(ball.q);
    const h = ball.p.y - gy - R;
    ballShadow.position.copy(ball.p).setY(gy + 0.02);
    ballShadow.scale.setScalar(R * (1.1 + h * 0.18));
    shadowMat.uniforms.uOpacity.value = 0.34 * Math.max(0.2, 1 - h / 4);
    rig.sync(sv.camera, court.lampK());
  }

  /** 预判弧线：同一套积分（含风），只给出前一段（落点靠手感） */
  function preview(v: THREE.Vector3) {
    const b: Ball = { p: releasePoint(), v: v.clone(), w: new THREE.Vector3(), q: new THREE.Quaternion(), ground: false };
    const pts = [b.p.clone()];
    const total = (2 * v.y) / G;
    for (let t = 0; t < total * 0.68; t += SUB) { // 虚线给到前 68%：落点要靠手感，但抛物线够长、好建立感觉
      step(b, SUB, false);
      if (Math.round(t / SUB) % 5 === 0) pts.push(b.p.clone());
    }
    return pts;
  }

  /**
   * 镜头：站在投篮者身后抬高，再往"球场里侧"偏一点——
   * 底角 / 45° 如果往场外偏，镜头就落到场边灯塔、凉棚的头顶上，灯杆和棚顶会切进画面挡住看山。
   * 往场心偏，场边设施都落在画面后方当背景。罚球线 / 弧顶正对篮筐，偏向东侧（西侧是凉棚）。
   */
  function camDir() {
    const back = spot().sub(rim.center).setY(0).normalize();
    const side = new THREE.Vector3(-back.z, 0, back.x);
    const toMid = court.center.clone().sub(spot()).setY(0);
    const k = side.dot(toMid);
    if (k < -0.3 || (Math.abs(k) <= 0.3 && side.x < 0)) side.negate();
    const lean = Math.abs(back.x) > 0.9 ? 0.72 : Math.abs(back.x) > 0.5 ? 0.45 : 0.32; // 底角 / 45°：多往场里偏，斜着看篮筐
    return back.addScaledVector(side, lean).add(new THREE.Vector3(0, 0.62, 0)).normalize();
  }
  function framePts() {
    const at = state === 'move' ? rig.p.clone() : spot();
    const up = new THREE.Vector3(0, 1, 0);
    return [
      at.clone(), at.clone().addScaledVector(up, S + 0.45), at.clone().add(new THREE.Vector3(0.6, 0, 0.6)), at.clone().add(new THREE.Vector3(-0.6, 0, -0.6)),
      board.center.clone().add(new THREE.Vector3(-board.halfW, board.halfH + 0.2, 0)), board.center.clone().add(new THREE.Vector3(board.halfW, board.halfH + 0.2, 0)),
      rim.center.clone().setY(gy), rim.center.clone().add(new THREE.Vector3(0, -0.5, 0)),
    ];
  }

  const debug: Record<string, unknown> = {
    state: () => ({ state, mode, spot: court.spots[spotIdx].name, spotIdx, hearts, maxHearts: maxHearts(), score, streak, touched, scored, ball: ball.p.toArray().map((v) => +v.toFixed(2)) }),
    /** 脚本用：直接按力度 / 偏角投篮（跳过拖动）；power 0.5 ≈ 无风时正好进 */
    shoot: (pw = 0.5, yw = 0) => { if (state !== 'ready') return false; power = pw; yaw = yw; release(); return true; },
    perfectPower: () => {
      // 在当前风下二分出"正好落进圈心"的力度（脚本验证用）
      const from = releasePoint();
      let lo = 0, hi = 1;
      for (let i = 0; i < 20; i++) {
        const m = (lo + hi) / 2;
        power = m; yaw = 0;
        const b: Ball = { p: from.clone(), v: shotVelocity(from), w: new THREE.Vector3(), q: new THREE.Quaternion(), ground: false };
        let dist = 9;
        for (let t = 0; t < 3; t += SUB) {
          const py = b.p.y;
          step(b, SUB, false);
          if (py > rim.center.y && b.p.y <= rim.center.y) { dist = (b.p.clone().sub(rim.center).dot(rim.center.clone().sub(from).setY(0).normalize())); break; }
        }
        if (dist < 0) lo = m; else hi = m;
      }
      return +((lo + hi) / 2).toFixed(3);
    },
    /** 脚本用：直接站到第 i 个投篮点准备出手（遮挡检查 / 截图） */
    spot: (i: number) => { if (!active) return false; spotIdx = ((i % court.spots.length) + court.spots.length) % court.spots.length; rig.place(spot(), 1); toReady(); return true; },
    /** 脚本用：观赛时必须看得见的几个点（看山头顶 / 身子、篮筐、篮板上沿两角），公园 group 坐标 */
    sightPts: () => [
      rig.headTop(), rig.p.clone().setY(gy + S * 0.45), rim.center.clone(),
      board.center.clone().add(new THREE.Vector3(-board.halfW * 0.9, board.halfH * 0.9, 0)), board.center.clone().add(new THREE.Vector3(board.halfW * 0.9, board.halfH * 0.9, 0)),
    ],
    lastShot: null, lastResult: null,
    /** 脚本截图用：球穿过篮圈那一刻冻住玩法 */
    freezeOnScore: false, netAt: 0, frozen: false,
  };

  function setVisible(on: boolean) { rig.visible = on; ballMesh.visible = on; ballShadow.visible = on; }

  return {
    id: 'hoop',
    title: '红土篮球',
    group,
    debug,
    get active() { return active; },
    present(on: boolean) {
      presented = on;
      setVisible(on);
      if (on) { spotIdx = 0; rig.place(spot().add(new THREE.Vector3(1.2, 0, 1.4)), 1); state = 'idle'; ball.p.copy(spot().add(new THREE.Vector3(1.5, 0, 1.6))).setY(gy + R); ball.v.set(0, 0, 0); ball.ground = true; }
      sync();
    },
    start() {
      active = true;
      presented = true;
      setVisible(true);
      sv.hud.show(true);
      newRound();
      syncHud();
    },
    stop() {
      active = false;
      state = 'idle';
      aim.opacity = 0;
      dragFrom = null;
      rig.crouch(0);
      ball.ground = false;
      sv.hud.show(false);
      sv.hud.pips(null);
    },
    tap() { /* 篮球用拖动 */ },
    restart: () => { newRound(); syncHud(); },
    get modes() { return HOOP_MODES.map(({ id, label }) => ({ id, label })); },
    get mode() { return mode; },
    /** 切玩法：立刻按新玩法重开一局 */
    setMode(id: string) {
      if ((id !== 'easy' && id !== 'one') || id === mode) return;
      mode = id;
      if (!active) { syncHud(); return; }
      aim.opacity = 0;
      dragFrom = null;
      rig.crouch(0);
      newRound();
      syncHud();
      popText(id === 'one' ? '一命挑战 · 只有 1 颗心' : '轻松换点 · 每个点 3 颗心', 'good');
    },
    pointer(type, _ray, screen) {
      if (!active || state === 'result') return;
      if (type === 'down') {
        if (state !== 'ready') return;
        sv.sfx.unlock();
        dragFrom = { ...screen };
      }
      if (!dragFrom || state !== 'ready') return;
      const dx = screen.x - dragFrom.x, dy = screen.y - dragFrom.y;
      const dist = Math.hypot(dx, dy);
      if (type === 'move' || type === 'down') {
        power = THREE.MathUtils.clamp(dist / 240, 0, 1);
        const ax = Math.max(0, Math.abs(dx) - YAW_DEAD); // 死区外再按同样的斜率接上，不会一出死区就跳一下
        yaw = THREE.MathUtils.clamp((-Math.sign(dx) * ax) / 900, -0.2, 0.2);
        pendingV = shotVelocity(releasePoint());
        aim.set(preview(pendingV));
        aim.opacity = dist > 8 ? 1 : 0.3;
        aim.width = 0.05;
        rig.crouch(Math.min(1, dist / 240) * 0.6);
      }
      if (type === 'up') {
        dragFrom = null;
        if (dist < 12) { aim.opacity = 0; rig.crouch(0); sv.hud.hint('按住拖动：拉出弧线，松手起跳投篮'); return; }
        release();
      }
    },
    update(dt: number, now: number) {
      if (!presented || debug.frozen) { sync(); return; }
      const n = Math.max(1, Math.round(dt / SUB));
      for (let i = 0; i < n; i++) substep(dt / n);
      rig.update(dt, now / 1000);
      if (state === 'ready' && dragFrom && pendingV) { pendingV = shotVelocity(releasePoint()); aim.set(preview(pendingV)); }
      sv.fx.update(dt);
      sync();
    },
    view() {
      const pts = framePts();
      return { dir: camDir(), wide: pts, focus: [...pts, ...(state === 'flight' || state === 'after' ? [ball.p.clone()] : [])], zoom: 'wide' as const };
    },
  };
}
