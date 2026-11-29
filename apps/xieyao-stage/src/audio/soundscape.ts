/**
 * 音景陪伴（V4.0 2.1）：天气环境音 + 五声音阶生成式轻音乐，全部 WebAudio 现场合成，零音频文件。
 *
 * 环境音（ambient 总线，独立开关）——每种天气是几条"底噪层"+ 偶发的"点缀事件"，天气切换时
 * 各层增益沿 2.5 秒色彩弧平滑交叉淡入淡出：
 *   细雨    屋檐滴答（低通雨声 + 稀疏水滴）+ 偶发远处风铃
 *   暴雨    厚雨幕 + 松林风（带缓慢涌动）+ 和远空闪电联动的延迟滚雷（先闪后 0.8–1.4 秒）
 *   晚霞    山谷轻风 + 溪流水声 + 木水车"咚—哗" + 偶发鸟鸣
 *   深夜    极轻夜风 + 零星虫鸣 + 极远处钟声
 *
 * 轻音乐（music 总线，独立开关）——中国五声音阶，木琴 / 电钢 / 轻拨弦 + 柔和混响，
 * 随机游走生成旋律，留白充足；四种天气换调式与速度，上运动副岛开局切轻快节拍（加轻打击）。
 */
import { WORLD } from '../painted/materials';
import type { WeatherId } from '../painted/palette';
import { getHub, onHub, unlock, type Hub } from './hub';

// ---------- 环境音层 ----------
type LayerId = 'rainSoft' | 'rainHeavy' | 'wind' | 'breeze' | 'stream' | 'nightAir';
const MIX: Record<WeatherId, Partial<Record<LayerId, number>>> = {
  drizzle: { rainSoft: 0.55, breeze: 0.1 },
  storm: { rainHeavy: 0.75, wind: 0.5, rainSoft: 0.2 },
  dusk: { breeze: 0.42, stream: 0.4 },
  night: { nightAir: 0.32, stream: 0.08 },
};
/** 点缀事件在哪些天气出现（权重 = 该天气的出现率） */
const EVENTS: Record<WeatherId, { drip?: number; chime?: number; bird?: number; wheel?: number; cricket?: number; bell?: number }> = {
  drizzle: { drip: 1, chime: 1 },
  storm: { drip: 0.5 },
  dusk: { bird: 1, wheel: 1 },
  night: { cricket: 1, bell: 1 },
};

// ---------- 调式（五声音阶，半音偏移） ----------
interface Mood {
  name: string;
  root: number;        // MIDI 主音
  scale: number[];     // 五声音阶（相对主音的半音）
  bpm: number;
  density: number;     // 每拍出旋律音的概率
  voice: 'xylo' | 'epiano' | 'pluck' | 'musicbox';
  pad: number;         // 和声垫音量
  perc: boolean;       // 运动节拍
  gain: number;
}
const GONG = [0, 2, 4, 7, 9];   // 宫调式
const YU = [0, 3, 5, 7, 10];    // 羽调式（小调色彩）
const ZHI = [0, 2, 5, 7, 9];    // 徵调式
const MOODS: Record<WeatherId | 'sport', Mood> = {
  drizzle: { name: '细雨·清润', root: 60, scale: GONG, bpm: 66, density: 0.42, voice: 'epiano', pad: 0.05, perc: false, gain: 0.55 },
  storm: { name: '暴雨·沉静', root: 57, scale: YU, bpm: 56, density: 0.3, voice: 'pluck', pad: 0.07, perc: false, gain: 0.45 },
  dusk: { name: '晚霞·暖', root: 67, scale: ZHI, bpm: 76, density: 0.5, voice: 'xylo', pad: 0.045, perc: false, gain: 0.5 },
  night: { name: '深夜·摇篮', root: 65, scale: GONG, bpm: 48, density: 0.22, voice: 'musicbox', pad: 0.035, perc: false, gain: 0.42 },
  sport: { name: '运动·轻快', root: 62, scale: GONG, bpm: 112, density: 0.62, voice: 'xylo', pad: 0.03, perc: true, gain: 0.55 },
};

const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const PREF_KEY = 'xieyao.sound';

export interface SoundPrefs { ambient: boolean; music: boolean }

function loadPrefs(): SoundPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') as Partial<SoundPrefs>;
    return { ambient: p.ambient !== false, music: p.music !== false };
  } catch {
    return { ambient: true, music: true };
  }
}

export class Soundscape {
  prefs: SoundPrefs = loadPrefs();
  private weather: WeatherId = 'drizzle';
  private sport = false;
  private layers = new Map<LayerId, { gain: GainNode; level: number }>();
  private windSrc: { filter: BiquadFilterNode; gain: GainNode } | null = null;
  private nextEvent: Record<string, number> = {};
  private lastSlot = -1;
  // 轻音乐调度
  private mood: Mood = MOODS.drizzle;
  private nextBeat = 0;
  private beat = 0;
  private degree = 2;
  private padNodes: { osc: OscillatorNode[]; gain: GainNode } | null = null;
  private onChange = new Set<(p: SoundPrefs) => void>();
  /** 脚本 / 调试用：最近排出的音符与事件 */
  readonly log: string[] = [];

  constructor() {
    onHub((h) => this.build(h));
  }

  // ---------- 开关 ----------
  setPref(k: keyof SoundPrefs, on: boolean) {
    this.prefs = { ...this.prefs, [k]: on };
    try { localStorage.setItem(PREF_KEY, JSON.stringify(this.prefs)); } catch { /* 隐私模式 */ }
    unlock();
    this.applyBuses(1.0);
    for (const l of this.onChange) l(this.prefs);
  }
  subscribe(cb: (p: SoundPrefs) => void) { this.onChange.add(cb); cb(this.prefs); return () => this.onChange.delete(cb); }

  setWeather(id: WeatherId) {
    if (id === this.weather) return;
    this.weather = id;
    this.applyMix();
    if (!this.sport) this.setMood(MOODS[id]);
  }

  /** 上运动副岛开局：切轻快节拍；离开球场回到天气调式 */
  setSport(on: boolean) {
    if (on === this.sport) return;
    this.sport = on;
    this.setMood(on ? MOODS.sport : MOODS[this.weather]);
  }

  get moodName() { return this.mood.name; }

  // ---------- 搭建 ----------
  private build(h: Hub) {
    const { ctx } = h;
    const loop = (buf: AudioBuffer, type: BiquadFilterType, freq: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true; // 整段 0..duration 无缝循环（首尾已等功率叠混），不改 loopStart
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(h.ambient);
      src.start(ctx.currentTime, Math.random() * buf.duration); // 各层从不同相位起播，叠在一起不会同步起伏
      return { f, g };
    };
    const add = (id: LayerId, n: { g: GainNode }) => this.layers.set(id, { gain: n.g, level: 0 });
    add('rainSoft', loop(h.noise, 'lowpass', 1500, 0.4));
    const heavy = loop(h.noise, 'lowpass', 3800, 0.3);
    add('rainHeavy', heavy);
    const wind = loop(h.brown, 'bandpass', 420, 0.7);
    add('wind', wind);
    this.windSrc = { filter: wind.f, gain: wind.g };
    add('breeze', loop(h.brown, 'bandpass', 650, 0.5));
    add('stream', loop(h.noise, 'bandpass', 1900, 1.4));
    add('nightAir', loop(h.brown, 'lowpass', 380, 0.4));
    this.applyMix(0.05);
    this.applyBuses(1.2);
    this.setMood(this.sport ? MOODS.sport : MOODS[this.weather]);
    this.nextBeat = ctx.currentTime + 1.2;
  }

  private applyBuses(tc: number) {
    const h = getHub();
    if (!h) return;
    const t = h.ctx.currentTime;
    h.ambient.gain.setTargetAtTime(this.prefs.ambient ? 0.85 : 0, t, tc * 0.5);
    h.ambientVerb.gain.setTargetAtTime(this.prefs.ambient ? 0.85 : 0, t, tc * 0.5);
    h.music.gain.setTargetAtTime(this.prefs.music ? this.mood.gain : 0, t, tc * 0.5);
    h.musicVerb.gain.setTargetAtTime(this.prefs.music ? this.mood.gain : 0, t, tc * 0.5);
  }

  /** 天气层交叉淡化：时间常数约 0.8 秒，≈ 2.5 秒走完（和天空色彩弧同步） */
  private applyMix(tc = 0.8) {
    const h = getHub();
    if (!h) return;
    const mix = MIX[this.weather];
    for (const [id, l] of this.layers) {
      l.level = mix[id] ?? 0;
      l.gain.gain.setTargetAtTime(l.level, h.ctx.currentTime, tc);
    }
  }

  private setMood(m: Mood) {
    this.mood = m;
    const h = getHub();
    if (!h) return;
    this.applyBuses(1.6);
    // 和声垫：主音 + 五度，慢慢换过去
    const old = this.padNodes;
    if (old) {
      old.gain.gain.setTargetAtTime(0, h.ctx.currentTime, 1.2);
      window.setTimeout(() => old.osc.forEach((o) => o.stop()), 5000);
    }
    const g = h.ctx.createGain();
    g.gain.value = 0;
    const lp = h.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    g.connect(lp);
    lp.connect(h.music);
    lp.connect(h.musicVerb);
    const osc = [0, 7, 12].flatMap((iv, i) => [-4, 4].map((det) => {
      const o = h.ctx.createOscillator();
      o.type = i === 0 ? 'triangle' : 'sine';
      o.frequency.value = midi(m.root - 12 + iv);
      o.detune.value = det;
      o.connect(g);
      o.start();
      return o;
    }));
    g.gain.setTargetAtTime(m.pad, h.ctx.currentTime + 0.2, 2.0);
    this.padNodes = { osc, gain: g };
  }

  // ---------- 每帧推进（主循环调用） ----------
  /**
   * strike = 当前时段那道闪电（Weather.strike()），tWorld = 天气时钟（秒）。
   * 雷声按闪电时刻表排：闪过之后 0.8–1.4 秒滚过（帧率再低也不会漏、不会先雷后闪）。
   */
  update(strike: { slot: number; at: number; k: number } | null, tWorld: number) {
    const h = getHub();
    if (!h || h.ctx.state !== 'running') return;
    const now = h.ctx.currentTime;
    // 暴雨的松林风：慢慢涌动（滤波中心与音量随 LFO 起伏）
    if (this.windSrc && this.weather === 'storm') {
      const k = 0.5 + 0.5 * Math.sin(now * 0.37) * Math.sin(now * 0.11 + 1.3);
      this.windSrc.filter.frequency.setTargetAtTime(300 + 420 * k, now, 0.4);
    }
    // 闪电联动的滚雷
    if (strike && strike.slot !== this.lastSlot && tWorld >= strike.at) {
      this.lastSlot = strike.slot;
      const since = tWorld - strike.at;
      const delay = 0.8 + Math.random() * 0.6;
      const strength = Math.min(1, strike.k * 1.2) * Math.min(1, WORLD.uRain.value * 1.3);
      if (strength > 0.15 && since < delay + 0.5) this.thunder(now + Math.max(0.05, delay - since), strength);
    }
    this.events(h, now);
    this.music(h, now);
  }

  // ---------- 点缀事件 ----------
  private due(key: string, now: number, every: [number, number]) {
    if (this.nextEvent[key] === undefined) this.nextEvent[key] = now + every[0] * Math.random();
    if (now < this.nextEvent[key]) return false;
    this.nextEvent[key] = now + every[0] + Math.random() * (every[1] - every[0]);
    return true;
  }

  private events(h: Hub, now: number) {
    if (!this.prefs.ambient) return;
    const ev = EVENTS[this.weather];
    if (ev.drip && this.due('drip', now, [0.18, 0.7])) this.drip(h, now, ev.drip);
    if (ev.chime && this.due('chime', now, [7, 16])) this.windChime(h, now);
    if (ev.bird && this.due('bird', now, [4, 11])) this.bird(h, now);
    if (ev.wheel && this.due('wheel', now, [1.5, 1.9])) this.wheel(h, now);
    if (ev.cricket && this.due('cricket', now, [1.2, 4.5])) this.cricket(h, now);
    if (ev.bell && this.due('bell', now, [22, 40])) this.bell(h, now);
  }

  private env(h: Hub, out: AudioNode, t: number, a: number, d: number, peak: number) {
    const g = h.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    g.connect(out);
    return g;
  }

  private sine(h: Hub, freq: number, t: number, dur: number, out: AudioNode, type: OscillatorType = 'sine') {
    const o = h.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  private noiseBurst(h: Hub, t: number, dur: number, type: BiquadFilterType, freq: number, q: number, out: AudioNode) {
    const src = h.ctx.createBufferSource();
    src.buffer = h.noise;
    const f = h.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    f.Q.value = q;
    src.connect(f).connect(out);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
    return f;
  }

  /** 屋檐滴答：一颗水滴 = 极短的带通"嗒"+ 一点向上的音高滑动 */
  private drip(h: Hub, now: number, k: number) {
    const t = now + Math.random() * 0.05;
    const f = 1800 + Math.random() * 2200;
    const g = this.env(h, h.ambient, t, 0.002, 0.07, 0.05 * k);
    const o = this.sine(h, f, t, 0.08, g);
    o.frequency.exponentialRampToValueAtTime(f * 1.6, t + 0.05);
  }

  private windChime(h: Hub, now: number) {
    const notes = [84, 86, 88, 91, 93, 96];
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const t = now + i * (0.12 + Math.random() * 0.25);
      const f = midi(notes[Math.floor(Math.random() * notes.length)]);
      const g = this.env(h, h.ambientVerb, t, 0.004, 2.4, 0.025);
      this.sine(h, f, t, 2.5, g);
      this.sine(h, f * 2.76, t, 1.2, this.env(h, h.ambientVerb, t, 0.003, 0.9, 0.008));
    }
    this.log.push(`chime@${now.toFixed(1)}`);
  }

  /** 滚雷：低通噪声长衰减（滤波一路往下扫）+ 很低的正弦隆隆 */
  thunder(t: number, k: number) {
    const h = getHub();
    if (!h || !this.prefs.ambient) return;
    const dur = 3.2 + 1.5 * k;
    const g = h.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.55 * k, t + 0.35);
    g.gain.setTargetAtTime(0.0001, t + 0.6, dur / 4);
    g.connect(h.ambient);
    const f = this.noiseBurst(h, t, dur, 'lowpass', 260, 0.7, g);
    f.frequency.exponentialRampToValueAtTime(70, t + dur);
    const brown = h.ctx.createBufferSource();
    brown.buffer = h.brown;
    const lf = h.ctx.createBiquadFilter();
    lf.type = 'lowpass';
    lf.frequency.value = 120;
    brown.connect(lf).connect(g);
    brown.start(t);
    brown.stop(t + dur);
    this.log.push(`thunder@${t.toFixed(1)}`);
  }

  /** 鸟鸣：两三声快速上下滑的正弦啁啾 */
  private bird(h: Hub, now: number) {
    const base = 2600 + Math.random() * 1400;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const t = now + i * 0.13;
      const g = this.env(h, h.ambient, t, 0.01, 0.09, 0.03);
      const o = this.sine(h, base, t, 0.11, g);
      o.frequency.exponentialRampToValueAtTime(base * (1.3 + Math.random() * 0.3), t + 0.04);
      o.frequency.exponentialRampToValueAtTime(base * 0.85, t + 0.1);
    }
    this.log.push(`bird@${now.toFixed(1)}`);
  }

  /** 木水车：一声闷木"咚"，跟着一小段哗啦水声 */
  private wheel(h: Hub, now: number) {
    // 木水车：叶片入水一声闷"咚"（软起音），接着一捧水哗啦落下——起落都放缓，音量、音高每次略有出入，听起来像在转而不是在敲
    const k = 0.8 + Math.random() * 0.4;
    const g = this.env(h, h.ambient, now, 0.012, 0.22, 0.038 * k);
    const o = this.sine(h, 150 + Math.random() * 20, now, 0.25, g);
    o.frequency.exponentialRampToValueAtTime(85, now + 0.2);
    const t = now + 0.1 + Math.random() * 0.05;
    const f = this.noiseBurst(h, t, 0.9, 'bandpass', 2000 + Math.random() * 600, 0.7, this.env(h, h.ambient, t, 0.14, 0.7, 0.026 * k));
    f.frequency.exponentialRampToValueAtTime(1300, t + 0.85);
  }

  /** 虫鸣：4.5 kHz 正弦被快速调幅成一串"唧唧" */
  private cricket(h: Hub, now: number) {
    const f = 4200 + Math.random() * 700;
    const chirps = 2 + Math.floor(Math.random() * 3);
    for (let c = 0; c < chirps; c++) {
      const t = now + c * 0.22;
      const g = h.ctx.createGain();
      g.gain.setValueAtTime(0, t);
      for (let i = 0; i < 6; i++) {
        g.gain.setValueAtTime(0.014, t + i * 0.022);
        g.gain.setValueAtTime(0, t + i * 0.022 + 0.011);
      }
      g.connect(h.ambient);
      this.sine(h, f, t, 0.15, g);
    }
  }

  /** 极远处的钟：低音钟声，非谐泛音、长衰减，送进混响 */
  private bell(h: Hub, now: number) {
    for (const [mul, k, d] of [[1, 1, 6], [2.0, 0.4, 4], [2.76, 0.25, 3], [5.4, 0.08, 1.5]] as const) {
      const g = this.env(h, h.ambientVerb, now, 0.01, d, 0.05 * k);
      this.sine(h, 196 * mul, now, d + 0.1, g);
    }
    this.log.push(`bell@${now.toFixed(1)}`);
  }

  // ---------- 生成式轻音乐 ----------
  private music(h: Hub, now: number) {
    if (!this.prefs.music) { this.nextBeat = Math.max(this.nextBeat, now + 0.1); return; }
    const m = this.mood;
    const spb = 60 / m.bpm;
    // 提前 0.25 秒排音符（主循环卡一下也不断拍）
    while (this.nextBeat < now + 0.25) {
      const t = Math.max(this.nextBeat, now + 0.01);
      const bar = Math.floor(this.beat / 4), inBar = this.beat % 4;
      const phrase = bar % 4;
      // 低音：每小节第一拍（主音 / 五度 / 六度轮着走）
      if (inBar === 0) {
        const bassIv = [0, 7, 9, 5][phrase] ?? 0;
        this.note(h, midi(m.root - 24 + bassIv), t, spb * 3.2, 0.16, m.perc ? 'pluck' : 'epiano');
      }
      // 旋律：随机游走在五声音阶上，第四小节多留白（像呼吸）
      const rest = phrase === 3 && inBar >= 2;
      if (!rest && Math.random() < m.density) {
        this.degree += [-2, -1, -1, 0, 1, 1, 2][Math.floor(Math.random() * 7)];
        this.degree = Math.max(0, Math.min(9, this.degree));
        const oct = Math.floor(this.degree / 5), step = this.degree % 5;
        const freq = midi(m.root + oct * 12 + m.scale[step]);
        const len = spb * (Math.random() < 0.3 ? 2 : 1);
        const swing = m.perc ? 0 : (Math.random() - 0.5) * 0.03;
        this.note(h, freq, t + swing, len, 0.12 + Math.random() * 0.05, m.voice);
        if (this.log.length > 200) this.log.splice(0, 100);
        this.log.push(`note ${m.name} ${freq.toFixed(0)}`);
        // 运动节拍偶尔补一个八分音
        if (m.perc && Math.random() < 0.35) {
          const d2 = Math.max(0, Math.min(9, this.degree + (Math.random() < 0.5 ? 1 : -1)));
          this.note(h, midi(m.root + Math.floor(d2 / 5) * 12 + m.scale[d2 % 5]), t + spb / 2, spb / 2, 0.09, m.voice);
        }
      }
      if (m.perc) this.drum(h, t, inBar, spb);
      this.beat++;
      this.nextBeat += spb;
    }
  }

  private note(h: Hub, freq: number, t: number, len: number, vel: number, voice: Mood['voice'] | 'epiano' | 'pluck') {
    const out = h.ctx.createGain();
    out.gain.value = 1;
    out.connect(h.music);
    const send = h.ctx.createGain();
    send.gain.value = 0.5;
    out.connect(send).connect(h.musicVerb);
    if (voice === 'xylo' || voice === 'musicbox') {
      // 木琴 / 八音盒：正弦 + 高泛音，快速衰减
      const dec = voice === 'xylo' ? 0.7 : 1.4;
      this.sine(h, freq, t, dec, this.env(h, out, t, 0.004, dec, vel));
      this.sine(h, freq * (voice === 'xylo' ? 3.9 : 4.0), t, dec * 0.4, this.env(h, out, t, 0.002, dec * 0.3, vel * 0.25));
      if (voice === 'musicbox') this.sine(h, freq * 2, t, dec, this.env(h, out, t, 0.003, dec * 0.8, vel * 0.3));
    } else if (voice === 'epiano') {
      // 电钢：FM（调制器 1:1，调制深度随时间收掉）——温暖、圆润
      const car = h.ctx.createOscillator();
      const mod = h.ctx.createOscillator();
      const mg = h.ctx.createGain();
      car.frequency.value = freq;
      mod.frequency.value = freq;
      mg.gain.setValueAtTime(freq * 1.2, t);
      mg.gain.exponentialRampToValueAtTime(freq * 0.05, t + 0.6);
      mod.connect(mg).connect(car.frequency);
      const dur = Math.max(0.8, len * 1.6);
      car.connect(this.env(h, out, t, 0.006, dur, vel));
      car.start(t); mod.start(t);
      car.stop(t + dur + 0.1); mod.stop(t + dur + 0.1);
    } else {
      // 轻拨弦：三角波 + 低通扫下来
      const f = h.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(freq * 6, t);
      f.frequency.exponentialRampToValueAtTime(freq * 1.2, t + 0.4);
      f.connect(this.env(h, out, t, 0.003, Math.max(0.5, len), vel));
      this.sine(h, freq, t, Math.max(0.5, len), f, 'triangle');
    }
  }

  /** 运动节拍的轻打击：软底鼓 + 沙锤 + 木鱼 */
  private drum(h: Hub, t: number, inBar: number, spb: number) {
    // 一、三拍软底鼓
    if (inBar === 0 || inBar === 2) {
      const o = this.sine(h, 120, t, 0.2, this.env(h, h.music, t, 0.003, 0.18, 0.22));
      o.frequency.exponentialRampToValueAtTime(48, t + 0.16);
    }
    // 每拍反拍沙锤
    const off = t + spb * 0.5;
    this.noiseBurst(h, off, 0.05, 'highpass', 6000, 0.7, this.env(h, h.music, off, 0.002, 0.045, 0.05));
    // 每小节最后半拍一声木鱼
    if (inBar === 3) this.sine(h, 820, off, 0.1, this.env(h, h.music, off, 0.002, 0.08, 0.06));
  }
}

export const soundscape = new Soundscape();
