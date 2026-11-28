/**
 * 运动小游戏音效：全部 WebAudio 现场合成（不带音频文件）。
 *
 * - 踢球：短促的"嘭"（低频正弦急降 + 一点皮革噪声的"啪"），力度越大越脆；
 * - 完美：再叠一声清亮的木琴音；擦边救球：音高略低、带一点"擦"；
 * - 落地弹跳：闷闷的"咚"，随速度变小；挥空："嗖"。
 * 浏览器要求用户手势后才能出声：第一次 tap 时 unlock()。
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);
    const len = Math.floor(this.ctx.sampleRate * 0.3);
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let s = 7;
    for (let i = 0; i < len; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; d[i] = (s / 4294967296) * 2 - 1; }
  }

  private ok() { return !this.muted && this.ctx && this.master && this.noise ? { ctx: this.ctx, out: this.master, noise: this.noise } : null; }

  private thump(freq0: number, freq1: number, dur: number, gain: number, when = 0) {
    const a = this.ok(); if (!a) return;
    const t = a.ctx.currentTime + when;
    const o = a.ctx.createOscillator();
    const g = a.ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq0, t);
    o.frequency.exponentialRampToValueAtTime(freq1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private hiss(freq: number, q: number, dur: number, gain: number, when = 0, sweepTo?: number) {
    const a = this.ok(); if (!a) return;
    const t = a.ctx.currentTime + when;
    const src = a.ctx.createBufferSource();
    src.buffer = a.noise;
    const f = a.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = q;
    const g = a.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(a.out);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private chime(freq: number, dur: number, gain: number, when = 0) {
    const a = this.ok(); if (!a) return;
    const t = a.ctx.currentTime + when;
    for (const [mul, k] of [[1, 1], [2.76, 0.35], [5.4, 0.12]] as const) {
      const o = a.ctx.createOscillator();
      const g = a.ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq * mul;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain * k, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur / mul);
      o.connect(g).connect(a.out);
      o.start(t);
      o.stop(t + dur + 0.02);
    }
  }

  /** 踢球。power 0..1；tier 决定音色 */
  kick(power: number, tier: 'perfect' | 'good' | 'save' | 'serve' | 'header') {
    const p = Math.max(0, Math.min(1, power));
    const base = tier === 'save' ? 120 : tier === 'header' ? 210 : 150;
    this.thump(base + 70 * p, 55, 0.14, 0.75);
    this.hiss(tier === 'header' ? 1500 : 2300, 1.4, 0.05, 0.32 + 0.2 * p);
    if (tier === 'save') this.hiss(900, 0.8, 0.12, 0.18, 0, 400);
    if (tier === 'perfect') this.chime(1046, 0.5, 0.14, 0.01);
  }

  /** 连击里程碑：两声上行木琴 */
  milestone() { this.chime(784, 0.45, 0.12); this.chime(1175, 0.6, 0.12, 0.09); }

  bounce(speed: number) {
    const k = Math.max(0, Math.min(1, speed / 6));
    if (k < 0.05) return;
    this.thump(95 + 40 * k, 45, 0.12, 0.5 * k);
    this.hiss(700, 1.0, 0.05, 0.12 * k);
  }

  whiff() { this.hiss(600, 0.7, 0.16, 0.16, 0, 1800); }

  splash() { this.hiss(3200, 0.6, 0.18, 0.12, 0, 1400); }
}
