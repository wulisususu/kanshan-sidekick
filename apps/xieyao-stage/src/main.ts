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
// 大世界（M2）：默认机位压低一点，让远山从云海里露出来；拉远看全景，推近看街巷
const BASE_FOV = 34;
const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.5, 700);
const HOME_TARGET = new THREE.Vector3(0.8, 1.4, 1.6);
// 首屏（M3）：一眼同时看到 雪山 + 小镇 + 两侧副岛吊桥 + 瀑布与码头
camera.position.setFromSphericalCoords(67, 1.35, 0.12).add(HOME_TARGET);

const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), skyMaterial());
sky.renderOrder = -1;
scene.add(sky);

const glows = new GlowLayer();
glows.scene.add(makeStars()); // 星星走加法辉光层
const lightningFx = makeLightningEffect();
glows.scene.add(lightningFx.group); // 远空分形闪电走加法辉光层

const island = buildIsland(glows, { low: quality === 'low' });
scene.add(island.root);

// 独立后置氛围层：三层雨幕 + 暴雨风雾 + 岛面水花（不走主通道晕边，檐下不下雨）
const fxScene = new THREE.Scene();
const rainSystem = makeRainSystem({ quality, topY, rimR, shelters: island.shelters });
fxScene.add(rainSystem.group);
const kanshan = new Kanshan(3.1);
kanshan.mesh.position.copy(island.kanshanSpot);
island.root.add(kanshan.mesh);
void kanshan.load().then((ok) => { if (ok && weather.current === 'night') kanshan.play('sleepy'); });

const pipeline = new PaintedPipeline(renderer, scene, camera, glows.scene, fxScene, { quality });
if (params.get('boil') === '0') pipeline.composite.uniforms.uWobble.value = 0; // 连静态毛边也关掉
if (params.get('boil') === '1') pipeline.composite.uniforms.uBoilOn.value = 1; // 打开原技能的 12 fps 手抖做对比

const controls = new OrbitControls(camera, canvas);
controls.target.copy(HOME_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.enablePan = false;
controls.minDistance = 13;   // 推近：看得清檐下灯光和桥头
controls.maxDistance = 85;   // 拉远：雪山云海大浮岛全景
controls.minPolarAngle = 0.55;
controls.maxPolarAngle = 1.43; // 不钻到云海下面去
controls.rotateSpeed = 0.5;
controls.zoomSpeed = 0.7;     // 大世界里滚轮一格别跳太远
// 360° 环视：不限制方位角
// 不自动旋转：用户不操作时画面完全安静（静止观看时的"震动感"来源之一）
controls.autoRotate = false;

// ---------- 天气 ----------
const weather = new Weather(initialWeather);
const buttons = [...document.querySelectorAll<HTMLButtonElement>('.weather button')];
function setWeather(id: WeatherId) {
  weather.set(id);
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.w === id)));
  kanshan.play(id === 'night' ? 'sleepy' : id === 'dusk' ? 'greet' : 'idle');
  document.body.dataset.tone = id === 'storm' || id === 'night' ? 'dark' : 'light'; // 深色天气里文字换奶油色
}
document.body.dataset.tone = initialWeather === 'storm' || initialWeather === 'night' ? 'dark' : 'light';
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

// 拖动转视角 ≠ 点击进屋：按下后移动超过 6px 就算拖动，松手不进屋，拖动中也不显示悬停卡片
const DRAG_PX = 6;
let downAt: { x: number; y: number } | null = null;
let dragged = false;
canvas.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; dragged = false; });
addEventListener('pointerup', () => { downAt = null; });

canvas.addEventListener('pointermove', (e) => {
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  if (downAt && !dragged && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > DRAG_PX) dragged = true;
  if (inRoom || tween) return;
  if (downAt) {
    // 按着鼠标时不做悬停（拖动转视角的过程中卡片不该跟着闪）
    hovered = null;
    tip.hidden = true;
    canvas.style.cursor = dragged ? 'grabbing' : canvas.style.cursor;
    return;
  }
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
/** 调试：把转场停在指定进度（0..1），截图不受帧率影响 */
let tweenHold: number | null = null;
const ease = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

let home = { pos: camera.position.clone(), target: controls.target.clone() };
function screenOf(v: THREE.Vector3) {
  const p = v.clone().add(island.root.position).project(camera);
  return new THREE.Vector2(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
}

/** 镜头绕目标走弧线（球坐标插值），不走直线：直线推进会从树冠、屋顶中间穿过去。 */
function flyStep(fromPos: THREE.Vector3, fromT: THREE.Vector3, toPos: THREE.Vector3, toT: THREE.Vector3, m: number) {
  const s0 = new THREE.Spherical().setFromVector3(fromPos.clone().sub(fromT));
  const s1 = new THREE.Spherical().setFromVector3(toPos.clone().sub(toT));
  let dTheta = s1.theta - s0.theta;
  if (dTheta > Math.PI) dTheta -= Math.PI * 2;
  if (dTheta < -Math.PI) dTheta += Math.PI * 2;
  const s = new THREE.Spherical(
    THREE.MathUtils.lerp(s0.radius, s1.radius, m),
    THREE.MathUtils.lerp(s0.phi, s1.phi, m),
    s0.theta + dTheta * m,
  );
  controls.target.lerpVectors(fromT, toT, m);
  camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));
  camera.lookAt(controls.target);
}

/** 进屋机位：门口正前方、略高于檐口，距离按建筑体量算，并确认中间没有树或别的屋子挡着。 */
function roomShot(r: Room) {
  const size = r.box.getSize(new THREE.Vector3());
  const c = r.box.getCenter(new THREE.Vector3());
  const radius = size.length() * 0.5;
  const target = new THREE.Vector3(c.x, r.box.min.y + size.y * 0.4, c.z).add(r.front.clone().multiplyScalar(Math.min(size.x, size.z) * 0.25));
  // 门口方向和当前视线方向略作折中，转身不会太猛
  const view = camera.position.clone().sub(target).setY(0).normalize();
  const dir = r.front.clone().lerp(view, 0.2).normalize();
  const dist = radius * 1.7 + 2.2;
  let lift = radius * 0.5 + 0.6;
  const others = island.root.children.filter((o) => o !== r.group);
  const ray = new THREE.Raycaster();
  let pos = new THREE.Vector3();
  for (let i = 0; i < 6; i++) {
    pos = target.clone().add(dir.clone().multiplyScalar(dist)).add(new THREE.Vector3(0, lift, 0));
    const to = pos.clone().sub(target);
    ray.set(target.clone().add(island.root.position), to.clone().normalize());
    ray.far = to.length();
    const hit = ray.intersectObjects(others, true).find((h) => !(h.object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material?.transparent);
    if (!hit) break;
    lift += 1.2; // 被挡住就抬高一点再看
  }
  return { pos: pos.add(island.root.position), target: target.add(island.root.position) };
}

function enterRoom(r: Room) {
  inRoom = r;
  tip.hidden = true;
  controls.enabled = false;
  home = { pos: camera.position.clone(), target: controls.target.clone() };
  const shot = roomShot(r);
  const fromPos = camera.position.clone(), fromT = controls.target.clone();
  const wipe = pipeline.composite.uniforms;
  tween = {
    t0: performance.now(), dur: 1600,
    step(k) {
      flyStep(fromPos, fromT, shot.pos, shot.target, ease(k / 0.8));
      // 收口中心跟着门口走（镜头在动，屏幕位置每帧重算）
      wipe.uWipeCenter.value.copy(screenOf(shot.target.clone().sub(island.root.position)));
      wipe.uWipe.value = ease((k - 0.5) / 0.5);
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
      flyStep(fromPos, fromT, home.pos, home.target, ease((k - 0.2) / 0.8));
    },
    done() { inRoom = null; controls.enabled = true; },
  };
}

canvas.addEventListener('click', () => {
  if (tween || inRoom || dragged) return;
  const r = roomAt();
  if (r) enterRoom(r);
});
roomCard.querySelector('.room__back')!.addEventListener('click', leaveRoom);

// ---------- 循环 ----------
function resize() {
  camera.aspect = innerWidth / innerHeight;
  // 竖屏：放宽竖直视角保住主岛宽度（副岛可以出画）
  camera.fov = camera.aspect < 1 ? Math.min(66, (BASE_FOV / camera.aspect) * 0.68) : BASE_FOV;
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
  holdTween: (k: number | null) => { tweenHold = k; },
  /** 截图用：把镜头放到 距离 / 俯仰（弧度，0 = 正上方）/ 方位 */
  view: (dist: number, polar: number, az: number, tx?: number, ty?: number, tz?: number) => {
    if (tx !== undefined) controls.target.set(tx, ty ?? 1, tz ?? 0);
    camera.position.setFromSphericalCoords(dist, polar, az).add(controls.target);
    camera.lookAt(controls.target);
    controls.update();
  },
  stats: () => {
    let meshes = 0, tris = 0;
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshes++;
      const g = m.geometry as THREE.BufferGeometry;
      const n = g.index ? g.index.count : g.getAttribute('position').count;
      tris += (n / 3) * ((g as THREE.InstancedBufferGeometry).instanceCount && Number.isFinite((g as THREE.InstancedBufferGeometry).instanceCount) ? (g as THREE.InstancedBufferGeometry).instanceCount : 1);
    });
    return { meshes, tris: Math.round(tris) };
  },
  busy: () => Boolean(tween || inRoom),
  /** 截图 / 脚本用：三间主屋在屏幕上的像素位置 */
  rooms: () => island.rooms.map((r) => {
    const c = r.box.getCenter(new THREE.Vector3()).add(island.root.position).project(camera);
    return { id: r.id, x: Math.round((c.x * 0.5 + 0.5) * innerWidth), y: Math.round((-c.y * 0.5 + 0.5) * innerHeight) };
  }),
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
  WORLD.uBoil.value = Math.floor(t * 12); // 12 fps 帧号：只给星星闪烁、转场毛边用；画面本身默认静态（见 pipeline uBoilOn）
  weather.update(t);

  if (tween) {
    const k = tweenHold ?? Math.min(1, (now - tween.t0) / tween.dur);
    tween.step(k);
    if (k >= 1) { const d = tween.done; tween = null; d?.(); }
  } else if (!inRoom) {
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
    // 悬停：平滑地"站起来"一点，然后停住（不再持续脉动，避免墨线爬动）
    const k0 = r.group.userData.hoverK ?? 0;
    const k1 = k0 + ((on ? 1 : 0) - k0) * Math.min(1, dt / 120);
    r.group.userData.hoverK = k1;
    r.group.scale.setScalar(s * (1 + 0.035 * k1));
  }
  glows.update((sp) => (hovered && hovered.glows.includes(sp) ? 1.85 : 1));
  // 进屋收口成浅纸色后，标题换回深墨色（暴雨、深夜时它原本是奶油色）
  document.body.classList.toggle('in-room', pipeline.composite.uniforms.uWipe.value > 0.5);
  pipeline.render();
  stage.frames++;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
