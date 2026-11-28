/**
 * 雨、雨雾、地面水花、分形闪电、星、光晕。
 *
 * 雨（M1 重写）：三层实例化雨幕，颜色随天气（浅天深靛、深天冷银），线宽保底 1.3 像素，檐下不下雨。
 *
 * 暴雨视觉修复要点（对标 reverie-src/weatherFx.js 的细腻度，同时契合纸上水彩调性）：
 * - 雨丝、雨雾、水花走独立后置通道 fxScene（有深度遮挡，但不受主通道 3.5px 晕边和起笔抖动，彻底消除黑丝重影）；
 * - 雨采用 GPU 实例化公告牌面片 + 柔边渐隐雨丝纹理，分近景 / 远景两层，浅冷灰蓝色、克制透明度，
 *   暴雨时靠风斜度 + 飘动雨雾 + 地面水花涟漪营造湿润气氛，绝不糊挡建筑主体；
 * - 闪电改为远空偶发分形支叉光束（放进加法辉光层 glowScene），不再频繁全屏闪白。
 */
import * as THREE from 'three';
import { WORLD } from './materials';
import { PAL } from './palette';
import { makeGlowTexture } from './paper';

function lcg(seed: number) {
  let s = seed >>> 0 || 7;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let cachedMistTex: THREE.CanvasTexture | null = null;
function rainMistTexture(): THREE.CanvasTexture {
  if (cachedMistTex) return cachedMistTex;
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 128;
  const g = cv.getContext('2d')!;
  // 水彩雾团：白色 alpha 渐变，颜色由材质（天气雾色）决定
  const grd = g.createRadialGradient(128, 64, 6, 128, 64, 124);
  grd.addColorStop(0, 'rgba(255,255,255,0.8)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.34)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  cachedMistTex = tex;
  return tex;
}

/** 屋檐避雨区：最多 4 个。xyz = 檐口中心（岛坐标），w = 半径。檐口以下、半径以内不下雨。 */
export const MAX_SHELTERS = 4;

const RAIN_VERT = /* glsl */ `
  attribute vec4 aSeed;   // x, z, speed, phase
  attribute vec2 aSize;   // width, length
  attribute float aGate;  // 0..1：细雨只出现一部分，暴雨全部
  uniform float uTime, uRain, uWind, uSpan, uTop, uLenMul, uWideMul, uBaseOpacity, uViewH, uIslandY;
  uniform vec4 uShelters[${MAX_SHELTERS}];
  varying vec2 vUv;
  varying float vA;
  void main() {
    float on = step(aGate, 0.14 + uRain * 0.86) * smoothstep(0.0, 0.06, uRain);
    float speed = aSeed.z * mix(0.55, 1.15, uRain);        // 细雨慢慢飘，暴雨砸下来
    float fall = mod(aSeed.w + uTime * speed, uSpan);
    float windX = 0.06 + uWind * 0.34;
    float windZ = 0.02 + uWind * 0.08;
    vec3 center = vec3(aSeed.x + windX * fall, uTop - fall, aSeed.y + windZ * fall);
    vec3 fallDir = normalize(vec3(windX * 1.15, -1.0, windZ * 1.15));
    vec3 worldCenter = (modelMatrix * vec4(center, 1.0)).xyz;
    vec3 toCam = normalize(cameraPosition - worldCenter);
    vec3 side = normalize(cross(fallDir, toCam));

    // 线宽至少 ~1.3 像素：太细会被光栅化直接丢掉（细雨"看不见"的根因）
    float dist = max(length(cameraPosition - worldCenter), 0.5);
    float pxPerUnit = projectionMatrix[1][1] * uViewH * 0.5 / dist;
    float wide0 = aSize.x * uWideMul * mix(0.9, 1.15, uRain);
    float wide = max(wide0, 1.3 / pxPerUnit);
    float len = aSize.y * uLenMul * mix(0.75, 1.25, uRain);
    vec3 p = center + side * position.x * wide + fallDir * position.y * len;

    float topFade = smoothstep(uTop, uTop - 2.6, center.y);
    float botFade = smoothstep(uTop - uSpan, uTop - uSpan + 3.2, center.y);
    // 檐下不下雨："屋檐下"躲雨要真实成立
    float dry = 0.0;
    for (int i = 0; i < ${MAX_SHELTERS}; i++) {
      vec4 s = uShelters[i];
      if (s.w > 0.0) {
        float d = length(center.xz - s.xz);
        dry = max(dry, smoothstep(s.w, s.w * 0.8, d) * step(center.y, s.y + uIslandY));
      }
    }
    vUv = uv;
    vA = on * topFade * botFade * (1.0 - dry) * uBaseOpacity * mix(1.0, 0.82, uRain) * mix(1.0, wide0 / wide, 0.45);
    gl_Position = vA > 0.003 ? projectionMatrix * modelViewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const RAIN_FRAG = /* glsl */ `
  uniform vec3 uRainCol;
  uniform float uFlash, uLift;
  varying vec2 vUv;
  varying float vA;
  void main() {
    float across = 1.0 - pow(abs(vUv.x * 2.0 - 1.0), 1.6);
    float along = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.82, 1.0, vUv.y)); // 头部略实、尾部渐隐
    float a = across * along * vA;
    if (a < 0.006) discard;
    vec3 col = mix(uRainCol, vec3(0.97, 0.95, 0.9), uLift);
    col = mix(col, vec3(0.95, 0.96, 0.99), uFlash * 0.5);
    gl_FragColor = vec4(col, a);
  }
`;

function buildRainLayer(opts: {
  count: number;
  seed: number;
  area: number;
  span: number;
  top: number;
  width: [number, number];
  length: [number, number];
  opacity: number;
  /** 0..1：往奶油色提亮（远层更淡、更接近空气） */
  lift: number;
  shelters: THREE.Vector4[];
}): THREE.Mesh {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.getAttribute('position'));
  geo.setAttribute('uv', base.getAttribute('uv'));

  const rnd = lcg(opts.seed);
  const seeds = new Float32Array(opts.count * 4);
  const sizes = new Float32Array(opts.count * 2);
  const gates = new Float32Array(opts.count);
  for (let i = 0; i < opts.count; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * opts.area;
    seeds[i * 4] = Math.cos(a) * r - 3.0; // 迎风略微左移，斜落时刚好覆盖整座岛
    seeds[i * 4 + 1] = Math.sin(a) * r;
    seeds[i * 4 + 2] = 11.5 + rnd() * 6.5;
    seeds[i * 4 + 3] = rnd() * opts.span;
    sizes[i * 2] = opts.width[0] + rnd() * (opts.width[1] - opts.width[0]);
    sizes[i * 2 + 1] = opts.length[0] + rnd() * (opts.length[1] - opts.length[0]);
    gates[i] = rnd();
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 2));
  geo.setAttribute('aGate', new THREE.InstancedBufferAttribute(gates, 1));
  geo.instanceCount = opts.count;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: WORLD.uTime,
      uRain: WORLD.uRain,
      uWind: WORLD.uWind,
      uFlash: WORLD.uFlash,
      uRainCol: WORLD.uRainCol,
      uViewH: WORLD.uViewH,
      uIslandY: WORLD.uIslandY,
      uSpan: { value: opts.span },
      uTop: { value: opts.top },
      uWideMul: { value: 1 },
      uLenMul: { value: 1 },
      uBaseOpacity: { value: opts.opacity },
      uLift: { value: opts.lift },
      uShelters: { value: opts.shelters },
    },
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return mesh;
}

/** 地面水花：一个实例化网格，一次绘制。寿命是时间的纯函数（冻结截图可复现）。 */
function buildSplashes(points: THREE.Vector3[], seed: number): THREE.Mesh {
  const ring = new THREE.RingGeometry(0.07, 0.11, 18);
  ring.rotateX(-Math.PI / 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = ring.index;
  geo.setAttribute('position', ring.getAttribute('position'));
  const pos = new Float32Array(points.length * 3);
  const prm = new Float32Array(points.length * 3);
  const rnd = lcg(seed);
  points.forEach((p, i) => {
    pos.set([p.x, p.y, p.z], i * 3);
    prm.set([rnd(), 0.9 + rnd() * 0.6, rnd()], i * 3);
  });
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(pos, 3));
  geo.setAttribute('aPrm', new THREE.InstancedBufferAttribute(prm, 3));
  geo.instanceCount = points.length;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uTime: WORLD.uTime, uRain: WORLD.uRain, uRainCol: WORLD.uRainCol, uIslandY: WORLD.uIslandY },
    vertexShader: /* glsl */ `
      attribute vec3 aPos;
      attribute vec3 aPrm; // phase, rate, gate
      uniform float uTime, uRain, uIslandY;
      varying float vA;
      void main() {
        float on = step(aPrm.z, uRain * 1.15 + 0.05) * smoothstep(0.0, 0.06, uRain);
        float life = fract(uTime * aPrm.y + aPrm.x);
        vec3 p = aPos + vec3(0.0, uIslandY, 0.0) + position * (0.6 + life * 2.2);
        vA = on * 0.4 * (1.0 - life) * (1.0 - life);
        gl_Position = vA > 0.003 ? projectionMatrix * modelViewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uRainCol;
      varying float vA;
      void main() { gl_FragColor = vec4(mix(uRainCol, vec3(0.97, 0.95, 0.9), 0.25), vA); }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

export interface RainSystem {
  group: THREE.Group;
  update(t: number): void;
}

/**
 * 三层雨幕 + 暴雨低空风雾 + 岛面水花（全部放入 fxScene，不走水彩晕边）。
 * - 雨丝颜色随天气：浅灰天用深靛灰（比天深才看得见），深天用冷银；
 * - 细雨约 45% 的雨丝出现、慢落微斜；暴雨全部出现、快落大斜；
 * - 屋檐下（shelters）不下雨。
 */
export function makeRainSystem(opts: {
  quality: 'high' | 'low';
  topY: (x: number, z: number) => number;
  rimR: (a: number) => number;
  shelters?: THREE.Vector4[];
}): RainSystem {
  const group = new THREE.Group();
  const low = opts.quality === 'low';
  const shelters = Array.from({ length: MAX_SHELTERS }, (_, i) => opts.shelters?.[i]?.clone() ?? new THREE.Vector4(0, 0, 0, 0));
  const k = low ? 0.5 : 1;

  const near = buildRainLayer({ count: Math.round(700 * k), seed: 31, area: 21, span: 24, top: 16, width: [0.028, 0.042], length: [0.7, 1.05], opacity: 0.55, lift: 0, shelters });
  const mid = buildRainLayer({ count: Math.round(950 * k), seed: 53, area: 30, span: 27, top: 17, width: [0.024, 0.034], length: [0.55, 0.85], opacity: 0.46, lift: 0.15, shelters });
  const far = buildRainLayer({ count: Math.round(650 * k), seed: 73, area: 44, span: 30, top: 18, width: [0.02, 0.028], length: [0.45, 0.7], opacity: 0.3, lift: 0.32, shelters });
  group.add(far, mid, near);

  // 暴雨低空风雾：天气雾色、成片横掠
  const mists: { sp: THREE.Sprite; mat: THREE.SpriteMaterial; baseX: number; baseY: number; baseZ: number; speed: number; baseOp: number }[] = [];
  const mistTex = rainMistTexture();
  const rnd = lcg(509);
  for (let i = 0; i < (low ? 6 : 12); i++) {
    const mat = new THREE.SpriteMaterial({ map: mistTex, color: new THREE.Color('#BFCBDD'), transparent: true, opacity: 0, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(10 + rnd() * 8, 2.2 + rnd() * 1.8, 1);
    const baseX = (rnd() - 0.5) * 30;
    const baseY = 0.8 + rnd() * 4.5;
    const baseZ = (rnd() - 0.5) * 20;
    sp.renderOrder = 4;
    group.add(sp);
    mists.push({ sp, mat, baseX, baseY, baseZ, speed: 1.1 + rnd() * 0.9, baseOp: 0.06 + rnd() * 0.05 });
  }

  // 水花：落在岛面上，避开檐下
  const pts: THREE.Vector3[] = [];
  const srnd = lcg(911);
  const want = low ? 40 : 80;
  for (let tries = 0; pts.length < want && tries < want * 6; tries++) {
    const a = srnd() * Math.PI * 2;
    const r = Math.sqrt(srnd()) * opts.rimR(a) * 0.86;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (shelters.some((s) => s.w > 0 && Math.hypot(x - s.x, z - s.z) < s.w)) continue;
    pts.push(new THREE.Vector3(x, opts.topY(x, z) + 0.04, z));
  }
  group.add(buildSplashes(pts, 977));

  const fogLift = new THREE.Color();
  return {
    group,
    update(t: number) {
      const rain = WORLD.uRain.value;
      const wind = WORLD.uWind.value;
      const iy = WORLD.uIslandY.value;
      group.visible = rain > 0.01;
      if (!group.visible) return;
      const mistK = Math.max(0, Math.min(1, (rain - 0.42) / 0.58));
      fogLift.copy(WORLD.uFogCol.value).lerp(WORLD.uSkyBottom.value, 0.5);
      for (const m of mists) {
        const span = 34;
        const x = ((((m.baseX + t * m.speed * (0.6 + wind * 1.4)) + span * 0.5) % span) + span) % span - span * 0.5;
        m.sp.position.set(x, m.baseY + iy, m.baseZ);
        m.mat.color.copy(fogLift);
        m.mat.opacity = m.baseOp * mistK;
      }
    },
  };
}

/** 远空偶发分形闪电（亮芯 + 外晕，放入 glowScene 纯加法叠加）。 */
export interface LightningEffect {
  group: THREE.Group;
  update(pulse: number, slot: number): void;
}

function fractalSegments(a: THREE.Vector3, b: THREE.Vector3, seed: number, levels = 4, jitter = 0.24): THREE.Vector3[] {
  const rnd = lcg(seed);
  let pts = [a.clone(), b.clone()];
  let amt = jitter;
  for (let l = 0; l < levels; l++) {
    const next: THREE.Vector3[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1];
      const mid = p.clone().add(q).multiplyScalar(0.5);
      const len = p.distanceTo(q);
      mid.x += (rnd() - 0.5) * len * amt * 1.5;
      mid.z += (rnd() - 0.5) * len * amt * 0.9;
      mid.y += (rnd() - 0.5) * len * amt * 0.35;
      next.push(mid, q);
    }
    pts = next;
    amt *= 0.64;
  }
  return pts;
}

function buildBoltMesh(pts: THREE.Vector3[], radius: number): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, Math.max(8, pts.length * 2), radius, 4, false);
}

export function makeLightningEffect(): LightningEffect {
  const group = new THREE.Group();
  const coreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#F6F2FF'),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const glowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#8BA4F0'),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  let curSlot = -1;
  let coreMeshes: THREE.Mesh[] = [];
  let glowMeshes: THREE.Mesh[] = [];

  function rebuild(slot: number) {
    for (const m of [...coreMeshes, ...glowMeshes]) {
      group.remove(m);
      m.geometry.dispose();
    }
    coreMeshes = [];
    glowMeshes = [];

    const rnd = lcg(slot * 7919 + 131);
    const angle = -0.85 + rnd() * 1.7; // 落点在岛后方的远空云层
    const dist = 30 + rnd() * 12;
    const sx = Math.sin(angle) * dist;
    const sz = -Math.cos(angle) * dist;
    const start = new THREE.Vector3(sx, 19 + rnd() * 4, sz);
    const end = new THREE.Vector3(sx + (rnd() - 0.5) * 6, -4 + rnd() * 4, sz + (rnd() - 0.5) * 4);
    const mainPts = fractalSegments(start, end, slot * 31 + 7, 4, 0.28);

    const addBranch = (pts: THREE.Vector3[], rCore: number, rGlow: number) => {
      const cm = new THREE.Mesh(buildBoltMesh(pts, rCore), coreMat);
      const gm = new THREE.Mesh(buildBoltMesh(pts, rGlow), glowMat);
      cm.renderOrder = 10;
      gm.renderOrder = 9;
      group.add(gm, cm);
      coreMeshes.push(cm);
      glowMeshes.push(gm);
    };

    addBranch(mainPts, 0.085, 0.34);
    for (let b = 0; b < 2; b++) {
      const idx = Math.floor(mainPts.length * (0.28 + b * 0.26));
      const from = mainPts[idx];
      const to = from.clone().add(new THREE.Vector3((rnd() - 0.5) * 6.5, -(4 + rnd() * 4), (rnd() - 0.5) * 4));
      addBranch(fractalSegments(from, to, slot * 97 + b * 17, 3, 0.32), 0.042, 0.17);
    }
  }

  return {
    group,
    update(pulse: number, slot: number) {
      if (pulse <= 0.01) {
        group.visible = false;
        return;
      }
      if (slot !== curSlot) {
        curSlot = slot;
        rebuild(slot);
      }
      group.visible = true;
      coreMat.opacity = Math.min(0.92, pulse * 0.95);
      glowMat.opacity = Math.min(0.36, pulse * 0.38);
    },
  };
}

export function makeStars(count = 420, radius = 280): THREE.Points {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  let s = 3;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const u = rnd() * Math.PI * 2, v = -0.75 + rnd() * 1.7;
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
        float tw = 0.55 + 0.45 * h(aSeed * 97.0 + floor(uBoil / 3.0) * 0.37);
        vA = uStars * tw * smoothstep(0.0, 0.25, aSeed + 0.1);
        gl_PointSize = (1.2 + 2.6 * aSeed * aSeed) * uPR;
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

  /** 改一盏光晕的基础亮度（会开关的灯：夜场灯塔） */
  setBase(sp: THREE.Sprite, base: number) {
    const it = this.items.find((i) => i.sprite === sp);
    if (it) it.base = base;
  }

  /** boost：悬停的房间亮一点 */
  update(boost: (sp: THREE.Sprite) => number = () => 1) {
    const k = WORLD.uGlowK.value, t = WORLD.uTime.value;
    for (const it of this.items) {
      // 灯火呼吸：平滑、缓慢（不再按 12 fps 跳变）
      const fl = it.flicker ? 1 - it.flicker * (0.5 + 0.5 * Math.sin(t * 1.3 + it.seed) * Math.sin(t * 0.47 + it.seed * 2.1)) * 0.3 : 1;
      (it.sprite.material as THREE.SpriteMaterial).opacity = it.base * k * fl * boost(it.sprite);
    }
  }
}
