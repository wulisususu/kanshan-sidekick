/**
 * 全岛共用的一套 WebAudio 总线（零音频文件）。
 *
 *   ctx → master（窗口隐藏 / 最小化时淡到 0）→ destination
 *          ├─ sfx      运动小游戏的打击音效（games/audio.ts）
 *          ├─ ambient  天气环境音（soundscape.ts，独立开关）
 *          └─ music    生成式轻音乐（soundscape.ts，独立开关）→ 另送一份进 reverb
 *
 * 浏览器 / Electron 都要求用户手势之后才能出声：第一次 pointerdown / keydown 时 unlock()，
 * 主音量从 0 柔和淡入，绝不在打开瞬间"吓人一跳"。
 */
export interface Hub {
  ctx: AudioContext;
  master: GainNode;
  sfx: GainNode;
  ambient: GainNode;
  music: GainNode;
  reverb: ConvolverNode;
  /** 进混响的两个送出口，各自跟着环境音 / 轻音乐开关走（关掉就连混响尾巴也没有） */
  ambientVerb: GainNode;
  musicVerb: GainNode;
  noise: AudioBuffer;
  brown: AudioBuffer;
}

let hub: Hub | null = null;
const listeners = new Set<(h: Hub) => void>();
let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
const MASTER = 0.9;

function makeNoise(ctx: AudioContext, seconds: number, brown: boolean, fadeSec = 0.25): AudioBuffer {
  // 无缝循环：多生成 fade 长度的尾巴，用等功率曲线（sin / cos）叠混进开头 0..fade。
  // 循环回到第 0 个样本时，听到的正好是尾巴的延续——音量始终不塌陷（不能把首尾衰减到 0，那会每圈一个空拍）。
  const len = Math.floor(ctx.sampleRate * seconds);
  const fade = Math.floor(ctx.sampleRate * fadeSec);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  const raw = new Float32Array(len + fade);
  for (let ch = 0; ch < 2; ch++) {
    let s = 7 + ch * 101;
    let last = 0;
    for (let i = 0; i < raw.length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const w = (s / 4294967296) * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; raw[i] = last * 3.5; } else raw[i] = w;
    }
    const d = buf.getChannelData(ch);
    d.set(raw.subarray(0, len));
    for (let i = 0; i < fade; i++) {
      const a = (i / fade) * Math.PI * 0.5;
      d[i] = raw[i] * Math.sin(a) + raw[len + i] * Math.cos(a); // 两段不相关：sin² + cos² = 1，功率恒定
    }
  }
  return buf;
}

/** 合成一段柔和的房间混响脉冲（衰减的立体声噪声），不带任何外部文件 */
function makeImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let s = 31 + ch * 17;
    for (let i = 0; i < len; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const t = i / len;
      d[i] = ((s / 4294967296) * 2 - 1) * Math.pow(1 - t, 2.6) * (t < 0.01 ? t / 0.01 : 1);
    }
  }
  return buf;
}

export function getHub(): Hub | null {
  return hub;
}

/** 第一次用户手势时调用（多次调用安全）。返回总线；不支持 WebAudio 时返回 null。 */
export function unlock(): Hub | null {
  if (hub) {
    if (hub.ctx.state === 'suspended' && !hidden) void hub.ctx.resume();
    return hub;
  }
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  const ctx = new AC();
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  const bus = (g: number) => { const n = ctx.createGain(); n.gain.value = g; n.connect(master); return n; };
  const reverb = ctx.createConvolver();
  reverb.buffer = makeImpulse(ctx, 2.8);
  const wet = ctx.createGain();
  wet.gain.value = 0.42;
  reverb.connect(wet).connect(master);
  const send = () => { const n = ctx.createGain(); n.gain.value = 0; n.connect(reverb); return n; };
  hub = { ctx, master, sfx: bus(0.6), ambient: bus(0), music: bus(0), reverb, ambientVerb: send(), musicVerb: send(), noise: makeNoise(ctx, 7, false), brown: makeNoise(ctx, 8, true) };
  if (!hidden) master.gain.setTargetAtTime(MASTER, ctx.currentTime + 0.05, 1.2); // 约 3 秒柔和淡入
  for (const l of listeners) l(hub);
  return hub;
}

/** 总线就绪时回调（已就绪则立即回调） */
export function onHub(cb: (h: Hub) => void): void {
  if (hub) cb(hub);
  else listeners.add(cb);
}

/**
 * 窗口隐藏 / 最小化 / 切到后台：主音量淡出后挂起；回来时恢复并柔和淡回。
 * 页面可见性（visibilitychange）自动接管；宿主（桌面端）也可以显式调用。
 */
export function setHidden(h: boolean): void {
  hidden = h;
  if (!hub) return;
  const { ctx, master } = hub;
  const now = ctx.currentTime;
  master.gain.cancelScheduledValues(now);
  master.gain.setValueAtTime(master.gain.value, now);
  if (h) {
    master.gain.setTargetAtTime(0, now, 0.18);
    window.setTimeout(() => { if (hidden && hub) void hub.ctx.suspend(); }, 900);
  } else {
    void ctx.resume().then(() => master.gain.setTargetAtTime(MASTER, ctx.currentTime, 0.8));
  }
}

export function isHidden(): boolean {
  return hidden;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => setHidden(document.visibilityState === 'hidden'));
  const first = () => { unlock(); };
  addEventListener('pointerdown', first, { capture: true });
  addEventListener('keydown', first, { capture: true });
}
