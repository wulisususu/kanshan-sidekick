/**
 * 雨、雨雾、地面水花、分形闪电、星、光晕。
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

let cachedRainTex: THREE.CanvasTexture | null = null;
function rainDropTexture(): THREE.CanvasTexture {
  if (cachedRainTex) return cachedRainTex;
  const cv = document.createElement('canvas');
  cv.width = 32;
  cv.height = 128;
  const g = cv.getContext('2d')!;
  // 细长柔和、头尾渐隐的雨丝（中心稍实、两侧羽化）
  const grd = g.createLinearGradient(0, 0, 0, 128);
  grd.addColorStop(0, 'rgba(235,244,252,0)');
  grd.addColorStop(0.22, 'rgba(220,234,248,0.45)');
  grd.addColorStop(0.75, 'rgba(244,248,255,0.92)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(13, 0, 6, 128);
  g.globalAlpha = 0.25;
  g.fillRect(9, 0, 14, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  cachedRainTex = tex;
  return tex;
}

let cachedMistTex: THREE.CanvasTexture | null = null;
function rainMistTexture(): THREE.CanvasTexture {
  if (cachedMistTex) return cachedMistTex;
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 128;
  const g = cv.getContext('2d')!;
  const grd = g.createRadialGradient(128, 64, 6, 128, 64, 124);
  grd.addColorStop(0, 'rgba(222,230,242,0.75)');
  grd.addColorStop(0.45, 'rgba(205,216,232,0.32)');
  grd.addColorStop(1, 'rgba(195,208,226,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  cachedMistTex = tex;
  return tex;
}

const RAIN_VERT = /* glsl */ `
  attribute vec4 aSeed;   // x, z, speed, phase
  attribute vec2 aSize;   // width, length
  attribute float aGate;  // 0..1 出现阈值（细雨少、暴雨全）
  uniform float uTime, uRain, uWind, uSpan, uTop, uLenMul, uWideMul, uBaseOpacity;
  uniform vec4 uAvoid;    // xyz 中心 + w 半径：避开屋檐门廊中心过密雨丝
  varying vec2 vUv;
  varying float vA;
  void main() {
    float on = smoothstep(aGate - 0.08, aGate + 0.08, uRain);
    float speed = aSeed.z * (0.85 + uRain * 0.55);
    float fall = mod(aSeed.w + uTime * speed, uSpan);
    float windX = 0.14 + uWind * 0.26;
    float windZ = 0.04 + uWind * 0.07;
    vec3 center = vec3(
      aSeed.x + windX * fall,
      uTop - fall,
      aSeed.y + windZ * fall
    );
    vec3 fallDir = normalize(vec3(windX * 1.15, -1.0, windZ * 1.15));
    vec3 worldCenter = (modelMatrix * vec4(center, 1.0)).xyz;
    vec3 toCam = normalize(cameraPosition - worldCenter);
    vec3 side = normalize(cross(fallDir, toCam));
    float wide = aSize.x * uWideMul * (0.88 + uRain * 0.26);
    float len = aSize.y * uLenMul * (0.52 + uRain * 0.62);
    vec3 p = center + side * position.x * wide + fallDir * position.y * len;

    // 淡出上下边界与靠近主房暖窗区，保持主体通透
    float topFade = smoothstep(uTop, uTop - 2.6, center.y);
    float botFade = smoothstep(uTop - uSpan, uTop - uSpan + 3.2, center.y);
    float porchD = length((center - uAvoid.xyz) * vec3(1.0, 1.5, 1.0));
    float porchFade = mix(0.45, 1.0, smoothstep(uAvoid.w * 0.5, uAvoid.w, porchD));

    vUv = uv;
    vA = on * topFade * botFade * porchFade * uBaseOpacity * mix(0.58, 1.0, uRain);
    gl_Position = on > 0.01 ? projectionMatrix * modelViewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const RAIN_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uCol;
  uniform float uFlash;
  varying vec2 vUv;
  varying float vA;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    float edge = smoothstep(0.0, 0.22, vUv.x) * (1.0 - smoothstep(0.78, 1.0, vUv.x));
    float a = tex.a * edge * vA;
    if (a < 0.008) discard;
    vec3 col = mix(uCol, vec3(0.95, 0.96, 0.99), uFlash * 0.45);
    gl_FragColor = vec4(col, a);
  }
`;

function buildRainLayer(opts: {
  count: number;
  seed: number;
  area: number;
  span: number;
  top: number;
  wideMul: number;
  lenMul: number;
  opacity: number;
  color: string;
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
    seeds[i * 4] = Math.cos(a) * r - 2.2; // 迎风略微左移，斜落时刚好覆盖整座岛
    seeds[i * 4 + 1] = Math.sin(a) * r;
    seeds[i * 4 + 2] = 11.5 + rnd() * 6.5;
    seeds[i * 4 + 3] = rnd() * opts.span;
    sizes[i * 2] = 0.022 + rnd() * 0.014;
    sizes[i * 2 + 1] = 0.46 + rnd() * 0.42;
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
      uMap: { value: rainDropTexture() },
      uCol: { value: new THREE.Color(opts.color) },
      uSpan: { value: opts.span },
      uTop: { value: opts.top },
      uWideMul: { value: opts.wideMul },
      uLenMul: { value: opts.lenMul },
      uBaseOpacity: { value: opts.opacity },
      uAvoid: { value: new THREE.Vector4(-3.8, 1.5, 1.8, 2.2) },
    },
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return mesh;
}

export interface RainSystem {
  group: THREE.Group;
  update(t: number): void;
}

/** 双层柔和细雨 + 暴雨飘动低空雨雾 + 岛面水花涟漪（全部放入 fxScene，不走水彩粗墨边）。 */
export function makeRainSystem(opts: {
  quality: 'high' | 'low';
  topY: (x: number, z: number) => number;
  rimR: (a: number) => number;
}): RainSystem {
  const group = new THREE.Group();
  const low = opts.quality === 'low';

  // 近景雨丝：细、柔、浅灰蓝，绝不抢戏
  const near = buildRainLayer({
    count: low ? 220 : 380,
    seed: 31,
    area: 17,
    span: 24,
    top: 15,
    wideMul: 1.0,
    lenMul: 1.0,
    opacity: 0.34,
    color: '#D8E3F0',
  });
  // 远景雨丝：更淡更短，拉出空间纵深
  const far = buildRainLayer({
    count: low ? 180 : 320,
    seed: 73,
    area: 25,
    span: 26,
    top: 16,
    wideMul: 0.72,
    lenMul: 0.58,
    opacity: 0.19,
    color: '#C2D0E3',
  });
  group.add(far, near);

  // 暴雨时随风横掠岛上的极淡雨雾
  const mists: { sp: THREE.Sprite; baseX: number; baseY: number; baseZ: number; speed: number; baseOp: number }[] = [];
  const mistTex = rainMistTexture();
  const rnd = lcg(509);
  for (let i = 0; i < 6; i++) {
    const mat = new THREE.SpriteMaterial({
      map: mistTex,
      color: new THREE.Color('#BFCBDD'),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    const sx = 12 + rnd() * 7;
    const sy = 2.6 + rnd() * 1.8;
    sp.scale.set(sx, sy, 1);
    const baseX = (rnd() - 0.5) * 26;
    const baseY = 1.6 + rnd() * 4.5;
    const baseZ = (rnd() - 0.5) * 18;
    sp.position.set(baseX, baseY, baseZ);
    sp.renderOrder = 4;
    group.add(sp);
    mists.push({ sp, baseX, baseY, baseZ, speed: 1.1 + rnd() * 0.9, baseOp: 0.045 + rnd() * 0.035 });
  }

  // 地面水花涟漪（确定性时间函数，冻结截图也能复现）
  const splashCount = low ? 16 : 26;
  const ringGeo = new THREE.RingGeometry(0.06, 0.095, 16);
  ringGeo.rotateX(-Math.PI / 2);
  const splashes: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phase: number; rate: number; gate: number; baseY: number }[] = [];
  const srnd = lcg(911);
  for (let i = 0; i < splashCount; i++) {
    const a = srnd() * Math.PI * 2;
    const r = Math.sqrt(srnd()) * opts.rimR(a) * 0.84;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = opts.topY(x, z) + 0.035;
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#DCE6F2'),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(ringGeo, mat);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 5;
    group.add(mesh);
    splashes.push({ mesh, mat, phase: srnd(), rate: 0.95 + srnd() * 0.55, gate: srnd(), baseY: y });
  }

  return {
    group,
    update(t: number) {
      const rain = WORLD.uRain.value;
      const wind = WORLD.uWind.value;
      const iy = WORLD.uIslandY.value;
      group.visible = rain > 0.01;
      if (!group.visible) return;

      // 暴雨风雾只在 rain > 0.45 时缓缓浮现
      const mistK = Math.max(0, Math.min(1, (rain - 0.42) / 0.58));
      for (const m of mists) {
        const span = 30;
        const x = ((((m.baseX + t * m.speed * (0.6 + wind * 1.4)) + span * 0.5) % span) + span) % span - span * 0.5;
        m.sp.position.set(x, m.baseY + iy, m.baseZ);
        (m.sp.material as THREE.SpriteMaterial).opacity = m.baseOp * mistK;
      }

      // 地面水花
      for (const s of splashes) {
        const active = rain > s.gate * 0.85;
        s.mesh.visible = active;
        if (!active) continue;
        const life = (t * s.rate + s.phase) % 1;
        s.mesh.position.y = s.baseY + iy;
        s.mesh.scale.setScalar(0.55 + life * 2.1);
        s.mat.opacity = 0.24 * rain * (1 - life) * (1 - life);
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

  /** boost：悬停的房间亮一点 */
  update(boost: (sp: THREE.Sprite) => number = () => 1) {
    const k = WORLD.uGlowK.value, b = WORLD.uBoil.value;
    for (const it of this.items) {
      const fl = it.flicker ? 1 - it.flicker * Math.abs(Math.sin(b * 1.7 + it.seed)) * 0.45 : 1;
      (it.sprite.material as THREE.SpriteMaterial).opacity = it.base * k * fl * boost(it.sprite);
    }
  }
}
