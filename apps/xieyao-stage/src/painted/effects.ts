/**
 * 雨、星、光晕。
 * - 雨是"墨线"：细、斜、带靛蓝的墨色；强度决定根数、长度、速度。位置是时间的纯函数（不做逐帧物理）。
 * - 星是纸上的奶油色点，闪烁按 boil 帧（12 fps）跳变，像手绘动画。
 * - 光晕只做加法（原技能唯一的"非颜料"笔触）。
 */
import * as THREE from 'three';
import { WORLD } from './materials';
import { PAL } from './palette';
import { makeGlowTexture } from './paper';

export function makeRain(count = 2600, area = 34, height = 30, center = new THREE.Vector3(0, 4, 0)): THREE.LineSegments {
  const seeds = new Float32Array(count * 2 * 3);
  const ends = new Float32Array(count * 2);
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const a = rnd(), b = rnd(), c = rnd();
    for (let k = 0; k < 2; k++) {
      seeds.set([a, b, c], (i * 2 + k) * 3);
      ends[i * 2 + k] = k;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 2 * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: WORLD.uTime, uRain: WORLD.uRain, uFlash: WORLD.uFlash,
      uCenter: { value: center }, uArea: { value: area }, uHeight: { value: height },
      uCol: { value: new THREE.Color(PAL.ink).lerp(new THREE.Color(PAL.indigo), 0.45) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      attribute float aEnd;
      uniform float uTime, uRain, uArea, uHeight;
      uniform vec3 uCenter;
      varying float vA;
      void main() {
        float on = step(aSeed.z, uRain);
        float speed = mix(13.0, 24.0, uRain);
        float y = mod(aSeed.y * uHeight - uTime * speed * (0.85 + 0.3 * aSeed.z), uHeight) - uHeight * 0.5;
        vec3 p = uCenter + vec3((aSeed.x - 0.5) * uArea, y, (fract(aSeed.x * 91.7 + aSeed.y * 13.1) - 0.5) * uArea);
        p += aEnd * vec3(0.2, -1.0, 0.07) * mix(0.3, 1.35, uRain);
        vA = on * mix(0.28, 0.75, uRain);
        gl_Position = on > 0.5 ? projectionMatrix * modelViewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol;
      uniform float uFlash;
      varying float vA;
      void main() { gl_FragColor = vec4(mix(uCol, vec3(0.95, 0.93, 0.88), uFlash * 0.6), vA); }
    `,
  });
  const rain = new THREE.LineSegments(geo, mat);
  rain.frustumCulled = false;
  rain.renderOrder = 5;
  return rain;
}

export function makeStars(count = 420, radius = 280): THREE.Points {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  let s = 3;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const u = rnd() * Math.PI * 2, v = -0.75 + rnd() * 1.7; // 浮空岛四周都是天：脚下也有星
    const y = v, rr = Math.sqrt(1 - y * y);
    pos.set([Math.cos(u) * rr * radius, y * radius, Math.sin(u) * rr * radius], i * 3);
    seed[i] = rnd();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uStars: WORLD.uStars, uBoil: WORLD.uBoil, uPR: { value: Math.min(window.devicePixelRatio || 1, 1.5) }, uCol: { value: new THREE.Color(PAL.cream) } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uStars, uBoil, uPR;
      varying float vA;
      float h(float x) { return fract(sin(x * 127.1 + 311.7) * 43758.5453); }
      void main() {
        float tw = 0.55 + 0.45 * h(aSeed * 97.0 + floor(uBoil / 3.0) * 0.37); // 每 3 个 boil 帧跳一次
        vA = uStars * tw * smoothstep(0.0, 0.25, aSeed + 0.1);
        gl_PointSize = (1.2 + 2.6 * aSeed * aSeed) * uPR; // 画在半分辨率的光层里，屏幕上约放大一倍
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_Position.z = gl_Position.w * 0.9999;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol;
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(uCol, vA * smoothstep(0.5, 0.15, d));
      }
    `,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 1;
  return pts;
}

interface GlowEntry { sprite: THREE.Sprite; base: number; flicker: number; seed: number }

/** 光晕层：放在单独的场景里，管线会先写深度做遮挡，再加法叠上。 */
export class GlowLayer {
  readonly scene = new THREE.Scene();
  private tex = makeGlowTexture();
  private items: GlowEntry[] = [];

  add(pos: THREE.Vector3, radius: number, color: THREE.ColorRepresentation, base = 0.8, flicker = 0): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({ map: this.tex, color: new THREE.Color(color), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    const sp = new THREE.Sprite(mat);
    sp.position.copy(pos);
    sp.scale.setScalar(radius * 2);
    this.scene.add(sp);
    this.items.push({ sprite: sp, base, flicker, seed: this.items.length * 13.7 });
    return sp;
  }

  /** boost：悬停的房间亮一点 */
  update(boost: (sp: THREE.Sprite) => number = () => 1) {
    const k = WORLD.uGlowK.value, b = WORLD.uBoil.value;
    for (const it of this.items) {
      const fl = it.flicker ? 1 - it.flicker * Math.abs(Math.sin(b * 1.7 + it.seed)) * 0.5 : 1;
      (it.sprite.material as THREE.SpriteMaterial).opacity = it.base * k * fl * boost(it.sprite);
    }
  }
}
