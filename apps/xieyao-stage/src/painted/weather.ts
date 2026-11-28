/**
 * 天气 = 色彩弧。切换时在 2.5 秒内把光、天、雾、阴影色缓缓混过去（原技能："cold night → warm dawn as mood lifts"）。
 * 雨、星、闪电是强度值，同样渐变，不会"啪"地出现。
 */
import * as THREE from 'three';
import { WORLD } from './materials';
import { WEATHER, type WeatherId, type WeatherPreset } from './palette';

interface Snapshot {
  skyTop: THREE.Color; skyBottom: THREE.Color; fog: THREE.Color; light: THREE.Color; shadow: THREE.Color; cloud: THREE.Color;
  lightDir: THREE.Vector3; fogNear: number; fogFar: number; lightK: number; cloudAmt: number;
  rain: number; stars: number; glow: number; lightning: number;
}

function snap(p: WeatherPreset): Snapshot {
  return {
    skyTop: new THREE.Color(p.skyTop), skyBottom: new THREE.Color(p.skyBottom), fog: new THREE.Color(p.fog),
    light: new THREE.Color(p.light), shadow: new THREE.Color(p.shadow), cloud: new THREE.Color(p.cloud),
    lightDir: new THREE.Vector3(...p.lightDir).normalize(), fogNear: p.fogNear, fogFar: p.fogFar,
    lightK: p.lightIntensity, cloudAmt: p.cloudAmount, rain: p.rain, stars: p.stars, glow: p.glow, lightning: p.lightning,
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
      rain: n(a.rain, b.rain), stars: n(a.stars, b.stars), glow: n(a.glow, b.glow), lightning: n(a.lightning, b.lightning),
    };
  }

  /** 每帧调用：t 为秒。闪电是 t 的纯函数（每 4 秒一个时段，部分时段打一次双闪）。 */
  update(t: number) {
    this.now = t;
    const s = this.sample(t);
    const slot = Math.floor(t / 4), local = t - slot * 4, at = 0.6 + hash(slot) * 2.2;
    const strike = hash(slot + 91) < 0.45 ? Math.exp(-Math.max(0, local - at) * 9) * (local > at ? 1 : 0) + 0.6 * Math.exp(-Math.max(0, local - at - 0.18) * 12) * (local > at + 0.18 ? 1 : 0) : 0;
    this.lightning = strike * s.lightning;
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
    WORLD.uStars.value = s.stars;
    WORLD.uGlowK.value = s.glow;
    WORLD.uFlash.value = this.lightning * 0.8;
  }
}
