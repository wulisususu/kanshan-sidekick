/**
 * 看山纸偶的"身体"（点球大战 / 篮球投篮共用；颠球保留自己那套已打磨好的控制）。
 *
 * 和颠球同一套 2.5D 规则：全程纸偶模式（官方待机帧做身子，两条剪出来的腿绕髋转）——
 *   跑：两腿反相正弦交替迈步，步频随速度 3–7 步/秒，轻微前倾 + 落脚小颠；runK 平滑起跑 / 急停；
 *   转身：立牌像纸片翻个面；跳：真实上抛（起跳前微蹲、落地一顿）；
 *   出脚：从当前腿位抽上去再收回；欢呼：站定时挥手（官方打招呼帧）；懊恼：身子一塌、轻轻摇头。
 * 不播放任何自带球的序列帧。
 */
import * as THREE from 'three';
import { CLS, paintMaterial, WORLD } from '../painted/materials';
import { KanshanPuppet } from '../scene/kanshanPuppet';
import type { GameServices } from './types';

export class PuppetRig {
  readonly puppet: KanshanPuppet;
  readonly shadow: THREE.Mesh;
  readonly p = new THREE.Vector3();
  readonly v = new THREE.Vector3();
  facing: 1 | -1 = 1;
  /** 站定时强制朝向（null = 跟着跑动方向） */
  faceTo: 1 | -1 | null = null;
  private turn = 1;
  private phase = 0;
  runK = 0;
  hop = 0;
  private vy = 0;
  private g = 0;
  air = false;
  private stepAcc = 0;
  private legAnim: { t: number; from: number; to: number; dur: number; back: number } | null = null;
  private stretchT = 9;
  private cheerT = 0;
  private slumpT = 9;
  private crouchK = 0;
  /** 额外的整体前倾 / 抬腿（投篮出手、射门前的预备） */
  lean = 0;
  armUp = 0;

  constructor(readonly size: number, readonly gy: number, private sv: GameServices) {
    this.puppet = new KanshanPuppet(size);
    void this.puppet.load();
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 24), paintMaterial({ color: '#34304B', cls: CLS.bare, opacity: 0.22, pigment: 0.2 }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.renderOrder = 1;
  }

  set visible(on: boolean) { this.puppet.mesh.visible = on; this.shadow.visible = on; }
  get visible() { return this.puppet.mesh.visible; }

  place(at: THREE.Vector3, facing: 1 | -1 = this.facing) {
    this.p.copy(at).setY(this.gy);
    this.v.set(0, 0, 0);
    this.facing = facing; this.turn = facing; this.runK = 0; this.hop = 0; this.air = false; this.legAnim = null;
  }

  axes() { return this.puppet.axes(); }

  /** 朝目标跑（加速度有限，到了自然停下）；返回剩余距离 */
  moveToward(target: THREE.Vector3, maxSpeed: number, dt: number) {
    const to = target.clone().sub(this.p).setY(0);
    const dist = to.length();
    const want = dist > 0.02 && !this.air ? to.normalize().multiplyScalar(Math.min(maxSpeed, dist / Math.max(dt, 1e-3), Math.max(1.2, dist * 2.5))) : new THREE.Vector3();
    const dv = want.sub(this.v);
    const acc = 14 * dt;
    if (dv.length() > acc) dv.setLength(acc);
    this.v.add(dv);
    this.p.addScaledVector(this.v, dt);
    return dist;
  }

  /** 原地刹停 */
  brake(dt: number) { this.moveToward(this.p, 0, dt); }

  /** 起跳：h 米高，tUp 秒到最高点 */
  jump(h: number, tUp: number) {
    if (this.air) return;
    this.air = true;
    this.g = (2 * h) / (tUp * tUp);
    this.vy = this.g * tUp;
    this.stretchT = 0;
  }

  kick(to: number, dur: number, back: number) {
    this.legAnim = { t: 0, from: this.puppet.pose.legFront, to, dur, back };
  }
  cheer(sec = 1.1) { this.cheerT = sec; }
  slump() { this.slumpT = 0; }
  crouch(k: number) { this.crouchK = k; }
  pulse() { this.stretchT = 0; }

  update(dt: number, t: number) {
    // 跳
    if (this.air) {
      this.vy -= this.g * dt;
      this.hop += this.vy * dt;
      if (this.hop <= 0) { this.hop = 0; this.air = false; this.vy = 0; this.stretchT = 0.1; }
    }
    this.cheerT = Math.max(0, this.cheerT - dt);
    this.slumpT += dt;
    this.stretchT += dt;
    const p = this.puppet.pose;
    const speed = Math.hypot(this.v.x, this.v.z);
    const vx = this.v.dot(this.axes().x);
    if (!this.air && Math.abs(vx) > 0.3) this.facing = vx > 0 ? 1 : -1;
    else if (speed < 0.25 && this.faceTo) this.facing = this.faceTo;
    const runWant = speed > 0.25 && !this.air ? 1 : 0;
    this.runK += (runWant - this.runK) * Math.min(1, dt * (runWant ? 10 : 7));

    p.mode = 'puppet';
    p.frame = t * 10;
    p.sx = 1; p.sy = 1; p.lean = this.lean; p.legBack = 0; p.legFront = 0;
    p.hop = this.hop;
    // 蹲（起跳 / 出脚前的预备）
    if (this.crouchK > 0) {
      const k = this.crouchK;
      p.sy = 1 - 0.06 * k; p.sx = 1 + 0.03 * k; p.legFront = -0.18 * k; p.legBack = 0.08 * k;
    }
    if (this.air) { p.legBack = 0.32; p.legFront = 0.42; p.sy *= 1 + 0.03 * this.armUp; }
    if (this.slumpT < 2.2) {
      const k = Math.max(0, 1 - this.slumpT / 2.2);
      p.sy *= 1 - 0.045 * k; p.sx *= 1 + 0.02 * k;
      p.lean += (-0.04 + Math.sin(this.slumpT * 11) * 0.025 * Math.max(0, 1 - this.slumpT / 0.9)) * k;
    }
    // 跑：两腿反相交替
    if (this.runK > 0.002) {
      const cadence = THREE.MathUtils.clamp(2.6 + speed * 1.1, 3.2, 7.0);
      this.phase += cadence * 0.5 * dt;
      const ph = this.phase * Math.PI * 2;
      const amp = THREE.MathUtils.clamp(0.34 + speed * 0.09, 0.4, 0.62);
      const sw = Math.sin(ph), k = this.runK, sp = Math.min(1, speed / 2.2);
      p.legFront = THREE.MathUtils.lerp(p.legFront, sw * amp, k);
      p.legBack = THREE.MathUtils.lerp(p.legBack, -sw * amp, k);
      p.lean = THREE.MathUtils.lerp(p.lean, 0.05 + 0.07 * sp, k);
      const mid = 0.5 + 0.5 * Math.cos(ph * 2);
      p.hop = this.hop + 0.03 * k * (0.4 + 0.6 * sp) * mid;
      p.sy *= 1 - 0.018 * k * (1 - mid);
      this.stepAcc += cadence * dt * k;
      if (this.stepAcc > 2) {
        this.stepAcc = 0;
        const wet = WORLD.uRain.value > 0.3;
        this.sv.fx.burst({ at: this.p.clone().setY(this.gy + 0.03), kind: wet ? 'water' : 'dust', count: 3, dir: new THREE.Vector3(-this.v.x, 1.2, -this.v.z), spread: 0.7, speed: [0.5, 1.1], size: [0.018, 0.035], ground: this.gy + 0.02, life: [0.25, 0.45] });
      }
    }
    // 出脚：从当前腿位抽上去，再收回到这一帧本来的腿位
    if (this.legAnim) {
      const a = this.legAnim;
      const base = p.legFront;
      a.t += dt;
      if (a.t < a.dur) p.legFront = THREE.MathUtils.lerp(a.from, a.to, a.t / a.dur);
      else if (a.t < a.dur + a.back) p.legFront = THREE.MathUtils.lerp(a.to, base, THREE.MathUtils.smoothstep(a.t - a.dur, 0, a.back));
      else this.legAnim = null;
    }
    if (this.stretchT < 0.5) {
      const k = Math.exp(-this.stretchT * 13) * Math.cos(this.stretchT * 34);
      p.sy *= 1 + 0.06 * k; p.sx *= 1 - 0.035 * k;
    }
    // 欢呼：只在站定时（不在跑动里切帧）
    if (this.cheerT > 0 && this.runK < 0.05 && !this.air && !this.legAnim && this.puppet.has('greet')) {
      p.mode = 'frame'; p.sheet = 'greet'; p.frame = 14 + (1.1 - this.cheerT) * 20;
    }
    this.turn += (this.facing - this.turn) * Math.min(1, dt * 22);
    if (Math.abs(this.turn - this.facing) < 0.02) this.turn = this.facing;
    p.facing = Math.abs(this.turn) < 0.08 ? Math.sign(this.turn || this.facing) * 0.08 : this.turn;
  }

  /** 每帧渲染前：立牌朝镜头、写入姿态、影子 */
  sync(camera: THREE.Camera, lampK: number) {
    this.puppet.mesh.position.copy(this.p).setY(this.gy);
    this.puppet.face(camera);
    this.puppet.apply();
    this.puppet.lamp = lampK;
    this.shadow.position.copy(this.p).setY(this.gy + 0.025);
    const k = 1 - Math.min(0.6, this.hop * 0.5);
    this.shadow.scale.set(0.55 * k, 0.3 * k, 1);
  }

  /** 头顶上方（出手点 / 飘字位置） */
  headTop() {
    this.puppet.mesh.position.copy(this.p).setY(this.gy);
    this.puppet.pose.hop = this.hop;
    return this.puppet.headContact();
  }
}
