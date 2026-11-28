/**
 * 谢邀·入戏 · 手绘水彩 3D 风格原型。
 * 交互：拖动转视角、滚轮远近、悬停屋子看戏名、点击进屋（带毛边圆形转场）、1–4 / 按钮换天气。
 * 查询参数：?q=low 低画质；?boil=0 关掉手抖；?w=storm 初始天气；?freeze=3.2 冻结时间（截图回归用）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GlowLayer, makeLightningEffect, makeRainSystem, makeStars } from './painted/effects';
import { skyMaterial, WORLD } from './painted/materials';
import { WEATHER, type WeatherId } from './painted/palette';
import { PaintedPipeline } from './painted/pipeline';
import { Weather } from './painted/weather';
import { buildIsland, rimR, topY, type Room } from './scene/island';
import { Kanshan } from './scene/kanshan';

THREE.ColorManagement.enabled = false; // 像画家一样直接在显示色里调色，不做线性/伽马换算

const params = new URLSearchParams(location.search);
const quality = params.get('q') === 'low' ? 'low' : 'high';
const initialWeather = (params.get('w') as WeatherId) in WEATHER ? (params.get('w') as WeatherId) : 'drizzle';
let frozen: number | null = params.has('freeze') ? Number(params.get('freeze')) : null;

const canvas = document.getElementById('stage') as HTMLCanvasElement;
let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
} catch (err) {
  const card = document.querySelector<HTMLElement>('.room')!;
  card.querySelector('h2')!.textContent = '小岛暂时浮不起来';
  card.querySelector('.room__tag')!.textContent = '这台电脑的图形加速（WebGL）没有开启。';
  card.querySelector('.room__body')!.textContent = '换一台电脑或在浏览器设置里打开"硬件加速"后再试；桌宠的其他功能不受影响。';
  card.querySelector<HTMLElement>('.room__back')!.hidden = true;
  card.hidden = false;
  document.querySelector<HTMLElement>('.weather')!.hidden = true;
  throw err;
}
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 600);
camera.position.setFromSphericalCoords(30, 1.12, 0.16);

const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), skyMaterial());
sky.renderOrder = -1;
scene.add(sky);

const glows = new GlowLayer();
glows.scene.add(makeStars()); // 星星走加法辉光层
const lightningFx = makeLightningEffect();
glows.scene.add(lightningFx.group); // 远空分形闪电走加法辉光层

// 独立后置氛围层：双层细雨丝 + 暴雨飘动雨雾 + 岛面水花（不被主通道晕边和起笔抖动糊成黑丝）
const fxScene = new THREE.Scene();
const rainSystem = makeRainSystem({ quality, topY, rimR });
fxScene.add(rainSystem.group);

const island = buildIsland(glows);
scene.add(island.root);
const kanshan = new Kanshan(2.55);
kanshan.mesh.position.copy(island.kanshanSpot);
island.root.add(kanshan.mesh);
void kanshan.load().then((ok) => { if (ok && weather.current === 'night') kanshan.play('sleepy'); });

const pipeline = new PaintedPipeline(renderer, scene, camera, glows.scene, fxScene, { quality });
if (params.get('boil') === '0') pipeline.composite.uniforms.uWobble.value = 0;

const controls = new OrbitControls(camera, canvas);
controls.target.set(0.2, 0.9, 0.2);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.enablePan = false;
controls.minDistance = 15;
controls.maxDistance = 44;
controls.minPolarAngle = 0.68;
controls.maxPolarAngle = 1.42;
controls.minAzimuthAngle = -1.35;
controls.maxAzimuthAngle = 1.35;
controls.rotateSpeed = 0.55;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.22;
let lastInput = -1e9;
controls.addEventListener('start', () => { lastInput = performance.now(); controls.autoRotate = false; });
controls.addEventListener('end', () => { lastInput = performance.now(); });

// ---------- 天气 ----------
const weather = new Weather(initialWeather);
const buttons = [...document.querySelectorAll<HTMLButtonElement>('.weather button')];
function setWeather(id: WeatherId) {
  weather.set(id);
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.w === id)));
  kanshan.play(id === 'night' ? 'sleepy' : id === 'dusk' ? 'greet' : 'idle');
}
buttons.forEach((b) => b.addEventListener('click', () => setWeather(b.dataset.w as WeatherId)));
buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.w === initialWeather)));
window.addEventListener('keydown', (e) => {
  const map: Record<string, WeatherId> = { '1': 'drizzle', '2': 'storm', '3': 'dusk', '4': 'night' };
  if (map[e.key]) setWeather(map[e.key]);
  if (e.key === 'Escape' && inRoom) leaveRoom();
});

// ---------- 悬停与进屋 ----------
const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2(9, 9);
const tip = document.querySelector<HTMLDivElement>('.tip')!;
const roomCard = document.querySelector<HTMLElement>('.room')!;
let hovered: Room | null = null;
let inRoom: Room | null = null;

function roomAt(): Room | null {
  ray.setFromCamera(pointer, camera);
  const hit = ray.intersectObjects(island.rooms.map((r) => r.group), true)[0];
  if (!hit) return null;
  let o: THREE.Object3D | null = hit.object;
  while (o && !o.userData.roomId) o = o.parent;
  return island.rooms.find((r) => r.id === o?.userData.roomId) ?? null;
}

canvas.addEventListener('pointermove', (e) => {
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  if (inRoom || tween) return;
  hovered = roomAt();
  canvas.style.cursor = hovered ? 'pointer' : 'grab';
  tip.hidden = !hovered;
  if (hovered) {
    tip.querySelector('b')!.textContent = hovered.name;
    tip.querySelector('span')!.textContent = hovered.tagline;
    tip.style.left = `${Math.min(e.clientX + 16, innerWidth - 256)}px`;
    tip.style.top = `${e.clientY + 18}px`;
  }
});
canvas.addEventListener('pointerleave', () => { hovered = null; tip.hidden = true; });

interface Tween { t0: number; dur: number; step(k: number): void; done?(): void }
let tween: Tween | null = null;
const ease = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

let home = { pos: camera.position.clone(), target: controls.target.clone() };
function screenOf(v: THREE.Vector3) {
  const p = v.clone().add(island.root.position).project(camera);
  return new THREE.Vector2(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
}

function enterRoom(r: Room) {
  inRoom = r;
  tip.hidden = true;
  controls.enabled = false;
  controls.autoRotate = false;
  home = { pos: camera.position.clone(), target: controls.target.clone() };
  const focus = r.focus.clone().add(new THREE.Vector3(0, 1.5, 0)).add(island.root.position);
  const dir = camera.position.clone().sub(focus).normalize();
  const toPos = focus.clone().add(dir.multiplyScalar(9.5));
  const fromPos = camera.position.clone(), fromT = controls.target.clone();
  pipeline.composite.uniforms.uWipeCenter.value.copy(screenOf(r.focus.clone().add(new THREE.Vector3(0, 1.3, 0))));
  tween = {
    t0: performance.now(), dur: 1500,
    step(k) {
      const m = ease(k / 0.75);
      camera.position.lerpVectors(fromPos, toPos, m);
      controls.target.lerpVectors(fromT, focus, m);
      pipeline.composite.uniforms.uWipe.value = ease((k - 0.45) / 0.55);
    },
    done() {
      roomCard.querySelector('h2')!.textContent = r.name;
      roomCard.querySelector('.room__tag')!.textContent = r.tagline;
      roomCard.hidden = false;
    },
  };
}

function leaveRoom() {
  roomCard.hidden = true;
  const fromPos = camera.position.clone(), fromT = controls.target.clone();
  tween = {
    t0: performance.now(), dur: 1400,
    step(k) {
      pipeline.composite.uniforms.uWipe.value = 1 - ease(k / 0.5);
      const m = ease((k - 0.2) / 0.8);
      camera.position.lerpVectors(fromPos, home.pos, m);
      controls.target.lerpVectors(fromT, home.target, m);
    },
    done() { inRoom = null; controls.enabled = true; lastInput = performance.now(); },
  };
}

canvas.addEventListener('click', () => {
  if (tween || inRoom) return;
  const r = roomAt();
  if (r) enterRoom(r);
});
roomCard.querySelector('.room__back')!.addEventListener('click', leaveRoom);

// ---------- 循环 ----------
function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? Math.min(68, (32 / camera.aspect) * 0.92) : 32;
  camera.updateProjectionMatrix();
  pipeline.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize);
resize();

const clock0 = performance.now();
let fpsAcc = 0, fpsN = 0;
(window as unknown as { __stage: unknown }).__stage = {
  setWeather: (id: WeatherId, dur = 0.001) => { weather.set(id, dur); buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.w === id))); },
  freeze: (t: number | null) => { frozen = t; },
  fps: () => (fpsN ? Math.round((1000 * fpsN) / fpsAcc) : 0),
  meshes: () => { let n = 0; scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) n++; }); return n; },
  gpu: () => {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  },
  frames: 0,
};
const stage = (window as unknown as { __stage: { frames: number } }).__stage;

let prev = performance.now();
function frame(now: number) {
  const dt = now - prev;
  prev = now;
  if (dt < 250) { fpsAcc += dt; fpsN++; if (fpsN > 120) { fpsAcc /= 2; fpsN /= 2; } }
  const t = frozen ?? (now - clock0) / 1000;
  WORLD.uTime.value = t;
  WORLD.uBoil.value = Math.floor(t * 12); // 起笔每秒换 12 次
  weather.update(t);

  if (tween) {
    const k = Math.min(1, (now - tween.t0) / tween.dur);
    tween.step(k);
    if (k >= 1) { const d = tween.done; tween = null; d?.(); }
  } else if (!inRoom) {
    if (!controls.autoRotate && now - lastInput > 8000) controls.autoRotate = true;
    const az = controls.getAzimuthalAngle();
    if (az > 0.95) controls.autoRotateSpeed = -0.22;
    if (az < -0.95) controls.autoRotateSpeed = 0.22;
    controls.update();
  }

  island.update(t);
  rainSystem.update(t);
  lightningFx.update(weather.lightning, weather.lightningSlot);
  glows.scene.position.copy(island.root.position);
  kanshan.update(t, camera);
  for (const r of island.rooms) {
    const on = r === hovered && !inRoom;
    const s = r.group.userData.baseScale ?? (r.group.userData.baseScale = r.group.scale.x);
    r.group.scale.setScalar(s * (on ? 1 + 0.025 * (1 + Math.sin(t * 6)) : 1));
  }
  glows.update((sp) => (hovered && hovered.glows.includes(sp) ? 1.85 : 1));
  pipeline.render();
  stage.frames++;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
