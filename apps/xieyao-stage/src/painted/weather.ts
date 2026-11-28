/**
 * 天气 = 色彩弧。切换时在 2.5 秒内把光、天、雾、阴影色缓缓混过去。
 * 雨、风、星、闪电是强度值，同样渐变，不会"啪"地出现。
 */
import * as THREE from 'three';
import { WORLD } from './materials';
import { WEATHER, type WeatherId, type WeatherPreset } from './palette';

interface Snapshot {
  skyTop: THREE.Color; skyBottom: THREE.Color; fog: THREE.Color; light: THREE.Color; shadow: THREE.Color; cloud: THREE.Color;
  lightDir: THREE.Vector3; fogNear: number; fogFar: number; lightK: number; cloudAmt: number;
  rain: number; wind: number; stars: number; glow: number; lightning: number;
  sat: number; rainCol: THREE.Color;
}

function snap(p: WeatherPreset): Snapshot {
  return {
    skyTop: new THREE.Color(p.skyTop), skyBottom: new THREE.Color(p.skyBottom), fog: new THREE.Color(p.fog),
    light: new THREE.Color(p.light), shadow: new THREE.Color(p.shadow), cloud: new THREE.Color(p.cloud),
    lightDir: new THREE.Vector3(...p.lightDir).normalize(), fogNear: p.fogNear, fogFar: p.fogFar,
    lightK: p.lightIntensity, cloudAmt: p.cloudAmount, rain: p.rain, wind: p.wind, stars: p.stars, glow: p.glow, lightning: p.lightning,
    sat: p.sat, rainCol: new THREE.Color(p.rainColor),
  };
}

const ease = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const hash = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

export class Weather {
  current: WeatherId;
  private from: Snapshot;
  private to: Snapshot;
  private t0 = 0;
  private dur = 2.5;
  private now = 0;
  lightning = 0;
  lightningSlot = 0;

  constructor(id: WeatherId) {
    this.current = id;
    this.from = snap(WEATHER[id]);
    this.to = snap(WEATHER[id]);
  }

  set(id: WeatherId, duration = 2.5) {
    if (id === this.current) return;
    this.from = this.sample(this.now);
    this.to = snap(WEATHER[id]);
    this.current = id;
    this.t0 = this.now;
    this.dur = duration;
  }

  private sample(t: number): Snapshot {
    const k = ease((t - this.t0) / this.dur), a = this.from, b = this.to;
    const c = (x: THREE.Color, y: THREE.Color) => x.clone().lerp(y, k);
    const n = (x: number, y: number) => x + (y - x) * k;
    return {
      skyTop: c(a.skyTop, b.skyTop), skyBottom: c(a.skyBottom, b.skyBottom), fog: c(a.fog, b.fog), light: c(a.light, b.light),
      shadow: c(a.shadow, b.shadow), cloud: c(a.cloud, b.cloud), lightDir: a.lightDir.clone().lerp(b.lightDir, k).normalize(),
      fogNear: n(a.fogNear, b.fogNear), fogFar: n(a.fogFar, b.fogFar), lightK: n(a.lightK, b.lightK), cloudAmt: n(a.cloudAmt, b.cloudAmt),
      rain: n(a.rain, b.rain), wind: n(a.wind, b.wind), stars: n(a.stars, b.stars), glow: n(a.glow, b.glow), lightning: n(a.lightning, b.lightning),
      sat: n(a.sat, b.sat), rainCol: c(a.rainCol, b.rainCol),
    };
  }

  /**
   * 当前 9 秒时段里那道闪电（若有）：at = 闪的时刻（秒，和 update 的 t 同一时基），k = 当前天气的闪电强度。
   * 声音按这个时刻表排雷声：帧率很低时就算整道闪光被跳过，雷声也不会漏。
   */
  strike(): { slot: number; at: number; k: number } | null {
    const slot = Math.floor(this.now / 9);
    if (hash(slot + 91) >= 0.42) return null;
    const k = this.sample(this.now).lightning;
    return k > 0.05 ? { slot, at: slot * 9 + 1.4 + hash(slot) * 5.2, k } : null;
  }

  /**
   * 每帧调用：t 为秒。
   * 闪电克制为每 9 秒一个时段、约 40% 时段偶发一道远空双闪，全屏补光上限柔和（<= 0.35）。
   */
  update(t: number) {
    this.now = t;
    const s = this.sample(t);
    const slot = Math.floor(t / 9);
    const local = t - slot * 9;
    const at = 1.4 + hash(slot) * 5.2;
    const hasStrike = hash(slot + 91) < 0.42;
    const strike = hasStrike
      ? (local > at ? Math.exp(-(local - at) * 10) : 0) + (local > at + 0.17 ? 0.58 * Math.exp(-(local - at - 0.17) * 13) : 0)
      : 0;
    this.lightningSlot = slot;
    this.lightning = Math.min(1, strike) * s.lightning;

    WORLD.uSkyTop.value.copy(s.skyTop);
    WORLD.uSkyBottom.value.copy(s.skyBottom);
    WORLD.uFogCol.value.copy(s.fog);
    WORLD.uFogNear.value = s.fogNear;
    WORLD.uFogFar.value = s.fogFar;
    WORLD.uLightCol.value.copy(s.light);
    WORLD.uLightK.value = s.lightK;
    WORLD.uLightDir.value.copy(s.lightDir);
    WORLD.uShadowCol.value.copy(s.shadow);
    WORLD.uCloudCol.value.copy(s.cloud);
    WORLD.uCloudAmt.value = s.cloudAmt;
    WORLD.uRain.value = s.rain;
    WORLD.uWind.value = s.wind;
    WORLD.uStars.value = s.stars;
    WORLD.uGlowK.value = s.glow;
    WORLD.uFlash.value = this.lightning * 0.42;
    WORLD.uSat.value = s.sat;
    WORLD.uRainCol.value.copy(s.rainCol);
  }
}
