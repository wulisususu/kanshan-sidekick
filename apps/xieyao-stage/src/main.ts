/**
 * 谢邀·入戏 · 手绘水彩 3D 小岛。
 *
 * 交互（M4 三档分层）：
 *   第一档  广场刘看山 / 热榜码头 / 旧书店：不转场，镜头轻轻一偏，侧边滑出半透明宣纸浮层（Esc / 点空白收起）
 *   第二档  分岔剧场 / 同路人小屋：推门 + 毛边圆形转场进剧场（M7：同路人小屋是「心事剧场」，见 ui/heart.ts）
 *   陪坐    西侧听雨亭：镜头滑过去，看山坐在亭里陪你看雨，不弹任何窗（M7：偶尔浮一句固定文案的小气泡；角落小灯可去心事剧场）
 *   记忆灯  广场南沿 7 盏纸灯笼：心事剧场谢幕（写给自己 / 写给下一个同路人）点亮今晚那盏，只有日期和天气
 *   第三档  看山运动公园：两段式——① 直达切岛运镜上岛，旋转中心切到副岛，像主岛一样 360° 自由绕岛 / 缩放；
 *           ② 漫游时再点草地足球场，才切到观赛机位开踢（点击 / 空格颠球）。退出球局回到副岛漫游，左上角或点远处主岛飞回
 * 拖动转视角、滚轮远近；按下后移动超过 6px 算拖动，松手不触发点击。1–4 换天气。
 * 查询参数：?q=low 低画质；?boil=0 关掉毛边；?w=storm 初始天气；?freeze=3.2 冻结时间（截图回归用）；?dtmax=1 软件渲染截图机上让小游戏按真实时间走；
 *          ?open=tonglu|rain 开场直达心事剧场 / 听雨亭；?clock=2026-11-29T23:00 拨钟（验天色跟时间走）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sfx } from './games/audio';
import { Particles } from './games/fx';
import { Hud } from './games/hud';
import { createSoccerJuggle } from './games/soccerJuggle';
import { createPenalty } from './games/penalty';
import { createHoop } from './games/hoopShot';
import type { ParkGame } from './games/types';
import { GlowLayer, makeLightningEffect, makeRainSystem, makeStars } from './painted/effects';
import { skyMaterial, WORLD } from './painted/materials';
import { WEATHER, type WeatherId } from './painted/palette';
import { PaintedPipeline, depthRole } from './painted/pipeline';
import { Weather } from './painted/weather';
import { buildIsland, rimR, topY, type Landmark } from './scene/island';
import type { Facility } from './scene/sports';
import { host } from './host';
import { soundscape } from './audio/soundscape';
import { getHub } from './audio/hub';
import { mountSoundToggles } from './ui/sound';
import { Kanshan } from './scene/kanshan';
import { PaperOverlay, type PaperKind } from './ui/paper';
import { HeartTheatre } from './ui/heart';
import { SitCompanion } from './ui/sitCompanion';
import { MemoryLamps } from './scene/memoryLamps';
import { addLamp, isLampList, localDay, type IslandLamp } from './heart/logic';

THREE.ColorManagement.enabled = false; // 像画家一样直接在显示色里调色，不做线性/伽马换算

const params = new URLSearchParams(location.search);
const quality = params.get('q') === 'low' ? 'low' : 'high';
const initialWeather = (params.get('w') as WeatherId) in WEATHER ? (params.get('w') as WeatherId) : 'drizzle';
let frozen: number | null = params.has('freeze') ? Number(params.get('freeze')) : null;
// 无 GPU 的截图机（软件渲染一帧要一两秒）用 ?dtmax=1 让小游戏按真实时间推进；真机保持 0.1 秒的保护上限
let DT_MAX = Math.min(2, Math.max(0.05, Number(params.get('dtmax')) || 0.1));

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
const BASE_FOV = 34;
const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.5, 700);
const HOME_TARGET = new THREE.Vector3(0.8, 1.4, 1.6);
// 首屏：一眼同时看到 雪山 + 小镇 + 两侧副岛吊桥 + 瀑布与码头 + 东边的运动公园
camera.position.setFromSphericalCoords(67, 1.35, 0.12).add(HOME_TARGET);

const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), skyMaterial());
sky.renderOrder = -1;
scene.add(sky);

const glows = new GlowLayer();
glows.scene.add(makeStars());
const lightningFx = makeLightningEffect();
glows.scene.add(lightningFx.group);

const island = buildIsland(glows, { low: quality === 'low' });
scene.add(island.root);

const fxScene = new THREE.Scene();
const rainSystem = makeRainSystem({ quality, topY, rimR, shelters: island.shelters });
fxScene.add(rainSystem.group);
const kanshan = new Kanshan(3.1);
kanshan.mesh.position.copy(island.kanshanSpot);
island.root.add(kanshan.mesh);
void kanshan.load();

// ---------- 运动副岛：场地 + 玩法插件 ----------
const fx = new Particles();
fxScene.add(fx.mesh);
const sfx = new Sfx();
const hud = new Hud();
const services = { camera, hud, fx, sfx, exit: () => leavePlay(), result: (r: unknown) => { lastResult = r; } };
const juggle = createSoccerJuggle(island.sports.venue, services);
const penalty = createPenalty(island.sports.venue, services, fxScene);
const hoop = createHoop(island.sports.court, services, fxScene);
let lastResult: unknown = null;

/**
 * 颠球的观赛机位（M4.1 的动态推拉）：整场 = 两端球门网兜 + 球最远能滚到的地方；
 * 颠球时只装下看山、球、下一个落点外加一圈余量（稍微推近）。
 */
function juggleView() {
  const v = island.sports.venue;
  const C = v.center, X = v.axisX, Z = v.axisZ;
  const b = juggle.bounds();
  const P = (x: number, y: number, z: number) => C.clone().addScaledVector(X, x).addScaledVector(Z, z).setY(v.groundY + y);
  const hx = camera.aspect < 1 ? 3.0 : b.x + 0.3; // 竖屏太窄：只要求装下中段，其余靠推拉跟着走
  const wide: THREE.Vector3[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) wide.push(P(sx * hx, 0, sz * (b.y + 0.15)));
    wide.push(P(sx * (hx - 0.3), 2.15, -b.y), P(sx * hx, 2.15, 0));
  }
  const fr = juggle.framing();
  const c = fr.pts[0].clone().lerp(fr.pts[2], 0.35).setY(v.groundY);
  const focus = [...fr.pts];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) focus.push(c.clone().addScaledVector(X, sx * 3.0).addScaledVector(Z, sz * 1.6));
  focus.push(c.clone().setY(v.groundY + 2.6));
  return { dir: v.shot.pos.clone().sub(v.shot.target).normalize(), wide, focus, zoom: (fr.wide && camera.aspect >= 1 ? 'wide' : 'near') as 'wide' | 'near' };
}
const juggleGame: ParkGame = Object.assign(juggle, { view: juggleView });

type GameId = 'juggle' | 'penalty' | 'hoop';
const games: Record<GameId, ParkGame> = { juggle: juggleGame, penalty, hoop };
for (const g of Object.values(games)) island.root.add(g.group);
/** 当前（或最近一次）玩的项目；足球场上颠球 / 点球大战之间切换 */
let gid: GameId = 'juggle';
let pitchMode: 'juggle' | 'penalty' = 'juggle';
const game = () => games[gid];
const PITCH_MODES = [{ id: 'juggle', label: '看山颠球' }, { id: 'penalty', label: '点球大战' }];
const shown = new Set<GameId>();
/** 只让一个项目的看山站在场上（另外两只收起），避免园子里同时出现两只看山 */
function presentOnly(id: GameId | null) {
  for (const k of Object.keys(games) as GameId[]) {
    if (k === id) { if (!shown.has(k)) { games[k].present(true); shown.add(k); } }
    else if (shown.has(k)) { games[k].present(false); shown.delete(k); }
  }
  juggle.showBall(id !== 'penalty');
}
hud.onExit = () => leavePlay();
hud.onAgain = () => { game().restart?.(); syncModes(); };
hud.onAction = (act) => {
  if (act === 'switch') switchPitch(gid === 'penalty' ? 'juggle' : 'penalty');
  else if (act.startsWith('mode:')) { game().setMode?.(act.slice(5)); syncModes(); } // 结算卡上的「换一种玩法」
};
hud.onMode = (id) => { const g = game(); if (g.setMode) { g.setMode(id); syncModes(); } else switchPitch(id as 'juggle' | 'penalty'); };
/** 顶部水彩模式标签：玩法自带模式（篮球：轻松换点 / 一命挑战）优先，否则是足球场的颠球 / 点球 */
function syncModes() { const g = game(); if (g.modes) hud.modes(g.modes, g.mode); else hud.modes(PITCH_MODES, gid); }
/** 足球场上切换玩法：停掉当前的，另一只看山上场，镜头平滑转到新机位 */
function switchPitch(id: 'juggle' | 'penalty') {
  if (mode !== 'play' || gid === 'hoop' || id === gid) return;
  game().stop();
  pitchMode = id;
  gid = id;
  presentOnly(gid);
  game().start();
  syncModes();
}

const pipeline = new PaintedPipeline(renderer, scene, camera, glows.scene, fxScene, { quality });
if (params.get('boil') === '0') pipeline.composite.uniforms.uWobble.value = 0;
if (params.get('boil') === '1') pipeline.composite.uniforms.uBoilOn.value = 1;

const controls = new OrbitControls(camera, canvas);
controls.target.copy(HOME_TARGET);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.enablePan = false;
controls.minDistance = 13;
controls.maxDistance = 85;
controls.minPolarAngle = 0.55;
controls.maxPolarAngle = 1.43;
controls.rotateSpeed = 0.5;
controls.zoomSpeed = 0.7;
controls.autoRotate = false; // 用户不操作时画面完全安静

// ---------- 天气 ----------
const weather = new Weather(initialWeather);
const buttons = [...document.querySelectorAll<HTMLButtonElement>('.weather button')];
let kanshanSeated = false;
function kanshanMood(id: WeatherId) {
  if (kanshanSeated) return id === 'night' ? 'sleepy' : 'idle'; // 亭里陪坐：安安静静
  return id === 'night' ? 'sleepy' : id === 'dusk' ? 'greet' : 'idle';
}
function setWeather(id: WeatherId, dur?: number) {
  weather.set(id, dur);
  soundscape.setWeather(id);
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.w === id)));
  kanshan.play(kanshanMood(id));
  document.body.dataset.tone = id === 'storm' || id === 'night' ? 'dark' : 'light';
}
document.body.dataset.tone = initialWeather === 'storm' || initialWeather === 'night' ? 'dark' : 'light';
soundscape.setWeather(initialWeather);
mountSoundToggles(soundscape);
buttons.forEach((b) => b.addEventListener('click', () => setWeather(b.dataset.w as WeatherId)));
buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.w === initialWeather)));

// ---------- 地标 ----------
const kanshanBox = new THREE.Box3().setFromCenterAndSize(island.kanshanSpot.clone().add(new THREE.Vector3(0, 1.4, 0)), new THREE.Vector3(1.6, 2.8, 1.6));
const landmarks: Landmark[] = [
  { id: 'kanshan', tier: 'overlay', name: '广场 · 刘看山', tagline: '随手问：想问就问，小岛照常下雨', pick: [kanshan.mesh], glows: [], front: new THREE.Vector3(0, 0, 1), box: kanshanBox },
  ...island.landmarks,
];
const pickOwner = new Map<THREE.Object3D, Landmark>();
for (const l of landmarks) for (const o of l.pick) pickOwner.set(o, l);
const allPicks = landmarks.flatMap((l) => l.pick);
const PAPER_OF: Partial<Record<Landmark['id'], PaperKind>> = { kanshan: 'ask', matou: 'brief', book: 'vote' };
const TIER_HINT: Record<Landmark['tier'], string> = {
  overlay: '轻点 · 不离岛，纸上直接看',
  room: '推门 · 进剧场',
  sit: '滑过去 · 陪坐，不打扰',
  play: '上岛逛逛，再点球场开踢',
};

// ---------- 状态 ----------
type Mode = 'home' | 'overlay' | 'room' | 'sit' | 'islet' | 'play';
let mode: Mode = 'home';
let focusL: Landmark | null = null;
const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2(9, 9);
const tip = document.querySelector<HTMLDivElement>('.tip')!;
const roomCard = document.querySelector<HTMLElement>('.room')!;
const sitBack = document.querySelector<HTMLButtonElement>('.sit-back')!;
const isletBack = document.querySelector<HTMLButtonElement>('.islet-back')!;
const paper = new PaperOverlay();
const companion = new SitCompanion(() => sitToRoom());
let theatre: HeartTheatre | null = null;
/** 调试拨钟：心事剧场的深夜分寸、放晴后的天色都按这个时间（null = 真实本地时间） */
let clockOverride: number | null = params.has('clock') && Number.isFinite(Date.parse(params.get('clock')!)) ? Date.parse(params.get('clock')!) : null;
const nowDate = () => (clockOverride === null ? new Date() : new Date(clockOverride));
let hovered: Landmark | null = null;
let hoveredFac: Facility | 'main' | null = null;

function landmarkAt(): Landmark | null {
  ray.setFromCamera(pointer, camera);
  const hit = ray.intersectObjects(allPicks, true)[0];
  if (!hit) return null;
  let o: THREE.Object3D | null = hit.object;
  while (o && !pickOwner.has(o)) o = o.parent;
  return o ? pickOwner.get(o)! : null;
}

const DRAG_PX = 6;
let downAt: { x: number; y: number } | null = null;
let dragged = false;
/** 小游戏的拖动瞄准：屏幕点 → 射线（岛坐标） */
function gameRay(e: PointerEvent) {
  const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.ray.clone().applyMatrix4(new THREE.Matrix4().makeTranslation(-island.root.position.x, -island.root.position.y, -island.root.position.z));
}
let aiming = false;
canvas.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY };
  dragged = false;
  if (mode === 'play' && !tween) {
    e.preventDefault();
    const g = game();
    if (g.pointer) { aiming = true; canvas.setPointerCapture?.(e.pointerId); g.pointer('down', gameRay(e), { x: e.clientX, y: e.clientY }); }
    else g.tap(e.timeStamp);
  }
});
canvas.addEventListener('pointermove', (e) => { if (aiming && mode === 'play') game().pointer?.('move', gameRay(e), { x: e.clientX, y: e.clientY }); });
addEventListener('pointerup', (e) => {
  downAt = null;
  if (aiming) { aiming = false; if (mode === 'play') game().pointer?.('up', gameRay(e), { x: e.clientX, y: e.clientY }); }
});

canvas.addEventListener('pointermove', (e) => {
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  if (downAt && !dragged && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > DRAG_PX) dragged = true;
  if (mode === 'islet' && !tween) { isletHover(e); return; }
  if (mode !== 'home' || tween) { canvas.style.cursor = mode === 'play' ? 'pointer' : 'default'; return; }
  if (downAt) {
    hovered = null;
    tip.hidden = true;
    canvas.style.cursor = dragged ? 'grabbing' : canvas.style.cursor;
    return;
  }
  hovered = landmarkAt();
  canvas.style.cursor = hovered ? 'pointer' : 'grab';
  tip.hidden = !hovered;
  // 记忆灯：悬停只轻轻给一句日期与天气（不可点、不统计）
  const lamp = hovered ? null : memLamps.hover(e.clientX, e.clientY, camera, island.root.position, innerWidth, innerHeight);
  if (lamp) showTip(e, lamp.label, '', '');
  if (hovered) {
    tip.querySelector('b')!.textContent = hovered.name;
    tip.querySelector('span')!.textContent = hovered.tagline;
    tip.querySelector('em')!.textContent = TIER_HINT[hovered.tier];
    tip.style.left = `${Math.min(e.clientX + 16, innerWidth - 256)}px`;
    tip.style.top = `${e.clientY + 18}px`;
  }
});
canvas.addEventListener('pointerleave', () => { hovered = null; hoveredFac = null; tip.hidden = true; });

function showTip(e: PointerEvent, name: string, tagline: string, hint: string) {
  tip.querySelector('b')!.textContent = name;
  tip.querySelector('span')!.textContent = tagline;
  tip.querySelector('em')!.textContent = hint;
  tip.style.left = `${Math.min(e.clientX + 16, innerWidth - 256)}px`;
  tip.style.top = `${e.clientY + 18}px`;
  tip.hidden = false;
}

// ---------- 镜头补间 ----------
interface Tween { t0: number; dur: number; step(k: number): void; done?(): void; id?: string }
let tween: Tween | null = null;
let tweenHold: number | null = null;
const ease = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
let home = { pos: camera.position.clone(), target: controls.target.clone() };
const saveHome = () => { home = { pos: camera.position.clone(), target: controls.target.clone() }; };

function screenOf(v: THREE.Vector3) {
  const p = v.clone().add(island.root.position).project(camera);
  return new THREE.Vector2(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
}

/** 镜头绕目标走弧线（球坐标插值）：直线推进会从树冠、屋顶中间穿过去 */
function flyStep(fromPos: THREE.Vector3, fromT: THREE.Vector3, toPos: THREE.Vector3, toT: THREE.Vector3, m: number) {
  const s0 = new THREE.Spherical().setFromVector3(fromPos.clone().sub(fromT));
  const s1 = new THREE.Spherical().setFromVector3(toPos.clone().sub(toT));
  let dTheta = s1.theta - s0.theta;
  if (dTheta > Math.PI) dTheta -= Math.PI * 2;
  if (dTheta < -Math.PI) dTheta += Math.PI * 2;
  const s = new THREE.Spherical(THREE.MathUtils.lerp(s0.radius, s1.radius, m), THREE.MathUtils.lerp(s0.phi, s1.phi, m), s0.theta + dTheta * m);
  controls.target.lerpVectors(fromT, toT, m);
  camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));
  camera.lookAt(controls.target);
}

/** 进屋机位：门口正前方、略高于檐口，距离按建筑体量算，并确认中间没有树或别的屋子挡着 */
function roomShot(r: Landmark) {
  const size = r.box.getSize(new THREE.Vector3());
  const c = r.box.getCenter(new THREE.Vector3());
  const radius = size.length() * 0.5;
  const target = new THREE.Vector3(c.x, r.box.min.y + size.y * 0.4, c.z).add(r.front.clone().multiplyScalar(Math.min(size.x, size.z) * 0.25));
  const view = camera.position.clone().sub(target).setY(0).normalize();
  const dir = r.front.clone().lerp(view, 0.2).normalize();
  const dist = radius * 1.7 + 2.2;
  let lift = radius * 0.5 + 0.6;
  const others = island.root.children.filter((o) => o !== r.group);
  const rc = new THREE.Raycaster();
  let pos = new THREE.Vector3();
  for (let i = 0; i < 6; i++) {
    pos = target.clone().add(dir.clone().multiplyScalar(dist)).add(new THREE.Vector3(0, lift, 0));
    const to = pos.clone().sub(target);
    rc.set(target.clone().add(island.root.position), to.clone().normalize());
    rc.far = to.length();
    const hit = rc.intersectObjects(others, true).find((h) => {
      const m = (h.object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material;
      return m && m.visible && !m.transparent;
    });
    if (!hit) break;
    lift += 1.2;
  }
  return { pos: pos.add(island.root.position), target: target.add(island.root.position) };
}

/**
 * 第一档"轻滑镜"：镜头朝地标偏过去、推近一点，从地标正面略高处看（被别的屋子挡住就再抬高），
 * 地标让到浮层的另一侧——不转场，背景小岛照常运转。
 */
function glanceShot(l: Landmark) {
  const off = island.root.position;
  const c = l.box.getCenter(new THREE.Vector3());
  const size = l.box.getSize(new THREE.Vector3()).length();
  const cur = camera.position.clone().sub(controls.target).setY(0).normalize();
  const hv = cur.clone().lerp(l.front, l.id === 'kanshan' ? 0.15 : 0.55).normalize();
  const dist = THREE.MathUtils.clamp(size * 2.2 + 12, 17, 25);
  const others = island.root.children.filter((o) => o !== l.group && o !== kanshan.mesh);
  const rc = new THREE.Raycaster();
  let el = 0.42;
  let dir = new THREE.Vector3();
  for (let i = 0; i < 7; i++) {
    dir = hv.clone().multiplyScalar(Math.cos(el)).add(new THREE.Vector3(0, Math.sin(el), 0));
    rc.set(c.clone().add(dir.clone().multiplyScalar(0.8)), dir);
    rc.far = dist;
    const hit = rc.intersectObjects(others, true).find((h) => {
      const m = (h.object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material;
      return m && m.visible && !m.transparent;
    });
    if (!hit) break;
    el += 0.12;
  }
  const t = c.clone().add(off);
  const portrait = innerWidth < innerHeight;
  const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * dist;
  const right = new THREE.Vector3().crossVectors(dir.clone().negate(), new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, dir.clone().negate()).normalize();
  // 横屏：纸在右，地标让到左边；竖屏：纸在下，地标让到上面
  if (portrait) t.addScaledVector(up, -halfH * 0.42);
  else t.addScaledVector(right, halfH * camera.aspect * 0.3);
  return { pos: t.clone().addScaledVector(dir, dist), target: t };
}

/**
 * 返回 / 退出类操作（收起浮层、出剧场、离开陪坐、退出球局、回到主岛）可以**打断正在进行的入场补间**：
 * 新补间从当前机位出发，平滑飞回。只拦"同一个返回补间已经在飞"的重复点击。
 */
function leaving(id: string): boolean {
  return tween?.id === id;
}

function glide(to: { pos: THREE.Vector3; target: THREE.Vector3 }, dur: number, done?: () => void, onStep?: (k: number) => void) {
  const fromPos = camera.position.clone(), fromT = controls.target.clone();
  tween = { t0: performance.now(), dur, step(k) { flyStep(fromPos, fromT, to.pos, to.target, ease(k)); onStep?.(k); }, done };
}

// ---------- 第一档：宣纸浮层 ----------
function openOverlay(l: Landmark) {
  mode = 'overlay';
  focusL = l;
  tip.hidden = true;
  controls.enabled = false;
  saveHome();
  paper.show(PAPER_OF[l.id] ?? 'ask');
  document.body.classList.add('paper-open');
  glide(glanceShot(l), 750);
}
function closeOverlay() {
  if (mode !== 'overlay' || leaving('overlay')) return;
  paper.hide();
  document.body.classList.remove('paper-open');
  glide(home, 650, () => { mode = 'home'; focusL = null; controls.enabled = true; });
  tween!.id = 'overlay';
}
paper.onClose = closeOverlay;

// ---------- 第二档：推门进剧场 ----------
const ROOM_BODY: Partial<Record<Landmark['id'], string>> = {
  tonglu: '（这里接「谢邀·入戏」心事剧场：旁白 + 知友人物卡 + "你更像哪一位？"，以及「看山记得」抽屉）',
  fencha: '（这里接「帮我拿主意」：观点分歧决策页——每条路背后是一派真实回答，支持「看山记得」入口）',
};
function enterRoom(r: Landmark, keepHome = false) {
  mode = 'room';
  focusL = r;
  tip.hidden = true;
  controls.enabled = false;
  if (!keepHome) saveHome();
  const shot = roomShot(r);
  const fromPos = camera.position.clone(), fromT = controls.target.clone();
  const wipe = pipeline.composite.uniforms;
  tween = {
    t0: performance.now(), dur: 1600,
    step(k) {
      flyStep(fromPos, fromT, shot.pos, shot.target, ease(k / 0.8));
      wipe.uWipeCenter.value.copy(screenOf(shot.target.clone().sub(island.root.position)));
      wipe.uWipe.value = ease((k - 0.5) / 0.5);
    },
    done() {
      roomCard.querySelector('h2')!.textContent = r.name;
      roomCard.querySelector('.room__tag')!.textContent = r.tagline;
      const body = roomCard.querySelector<HTMLElement>('.room__body')!;
      if (r.id === 'tonglu') {
        // M7 心事剧场：网页原型和桌面端是同一张宣纸剧场（数据和出口走 host.heart）
        roomCard.classList.add('room--live', 'room--heart');
        body.textContent = '';
        theatre = new HeartTheatre(theatreStage, () => leaveRoom());
        body.appendChild(theatre.el);
      } else if (host.mountRoom && r.id === 'fencha') {
        // 桌面端：剧场里直接是真实页面（帮我拿主意 / 看山记得），纸卡放大成整张剧场纸
        roomCard.classList.add('room--live');
        body.textContent = '';
        unmountRoom = host.mountRoom(r.id, body, () => leaveRoom());
      } else body.textContent = ROOM_BODY[r.id] ?? '';
      roomCard.hidden = false;
    },
  };
}
let unmountRoom: (() => void) | null = null;
/** 退出剧场：回主岛首页；to = 'sit' 时直接转镜去听雨亭陪坐（心事剧场「什么都不想 / 坐一会儿就好 / 晚安」） */
function leaveRoom(to: 'home' | 'sit' = 'home') {
  if (mode !== 'room' || leaving('room')) return;
  roomCard.hidden = true;
  roomCard.classList.remove('room--live', 'room--heart');
  unmountRoom?.();
  unmountRoom = null;
  if (theatre) roomCard.querySelector('.room__body')!.textContent = '';
  theatre?.dispose();
  theatre = null;
  const fromPos = camera.position.clone(), fromT = controls.target.clone();
  // 推门转场还没合上就退出：毛边圆从当前开合程度收回去，不先跳到全闭
  const wipe0 = pipeline.composite.uniforms.uWipe.value;
  const dest = to === 'sit' ? sitShot() : home;
  if (to === 'sit') document.body.classList.add('sitting');
  let moved = false;
  tween = {
    id: 'room',
    t0: performance.now(), dur: to === 'sit' ? 2000 : 1400,
    step(k) {
      pipeline.composite.uniforms.uWipe.value = wipe0 * (1 - ease(k / 0.5));
      flyStep(fromPos, fromT, dest.pos, dest.target, ease((k - 0.2) / 0.8));
      if (to === 'sit' && !moved && k > 0.45) { moved = true; moveKanshan(true); }
    },
    done() {
      focusL = null;
      if (to === 'sit') { mode = 'sit'; sitBack.hidden = false; companion.start(); return; }
      mode = 'home'; controls.enabled = true;
    },
  };
}
roomCard.querySelector('.room__back')!.addEventListener('click', () => leaveRoom());

// ---------- 静谧陪坐：听雨亭 ----------
const KS_SCALE_SIT = 0.42;
/** 亭中吊灯正挂在中心：看山坐到东南侧的坐凳边（面朝镜头），不被灯笼挡脸 */
const SIT_OFF = new THREE.Vector3(0.5, 0, 0.34);
/** 看山头顶在屏幕上的位置（听雨亭小气泡的锚点；气泡自己再往上抬一点） */
function kanshanHead(): [number, number] {
  const head = kanshan.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 2.5 * kanshan.mesh.scale.y + 0.1, 0)).project(camera);
  return [(head.x * 0.5 + 0.5) * innerWidth, (-head.y * 0.5 + 0.5) * innerHeight];
}
function sitShot() {
  const seat = island.rainSeat.clone().add(island.root.position);
  // 从亭子西北侧往东南看：看山坐在亭里，远处是亮着灯的小镇
  const target = seat.clone().add(new THREE.Vector3(1.1, 0.8, 0.6));
  return { pos: seat.clone().add(new THREE.Vector3(-5.6, 2.3, -4.6)), target };
}
function moveKanshan(toSeat: boolean) {
  kanshanSeated = toSeat;
  if (toSeat) {
    kanshan.mesh.position.copy(island.rainSeat).add(SIT_OFF);
    kanshan.mesh.scale.setScalar(KS_SCALE_SIT);
  } else {
    kanshan.mesh.position.copy(island.kanshanSpot);
    kanshan.mesh.scale.setScalar(1);
  }
  kanshan.play(kanshanMood(weather.current));
}
function enterSit() {
  mode = 'sit';
  tip.hidden = true;
  controls.enabled = false;
  saveHome();
  document.body.classList.add('sitting');
  let moved = false;
  glide(sitShot(), 2000, () => { sitBack.hidden = false; companion.start(); }, (k) => { if (!moved && k > 0.45) { moved = true; moveKanshan(true); } });
}
function leaveSit() {
  if (mode !== 'sit' || leaving('sit')) return;
  sitBack.hidden = true;
  companion.stop();
  let moved = false;
  glide(home, 1800, () => { mode = 'home'; controls.enabled = true; document.body.classList.remove('sitting'); }, (k) => {
    if (!moved && k > 0.5) { moved = true; moveKanshan(false); }
  });
  tween!.id = 'sit';
}
sitBack.addEventListener('click', leaveSit);
/** 听雨亭角落的小灯「想听听别人的故事」→ 直接推门去同路人小屋（回来时回到进亭子之前的首页机位） */
function sitToRoom() {
  if (mode !== 'sit' || tween) return;
  companion.stop();
  sitBack.hidden = true;
  document.body.classList.remove('sitting');
  moveKanshan(false);
  const r = landmarks.find((l) => l.id === 'tonglu');
  if (r) enterRoom(r, true);
}

// ---------- M7 心事剧场 ↔ 小岛 ----------
const theatreStage = {
  weather: () => weather.current,
  setWeather: (id: WeatherId) => setWeather(id),
  goSit: () => leaveRoom('sit'),
  lightLamp: (w: WeatherId) => lightLamp(w),
  now: nowDate,
};

// ---------- M7 岛的记忆灯 ----------
const memLamps = new MemoryLamps(glows, island.lampSpots);
const LAMP_KEY = 'xieyao.islandLamps';
function loadLocalLamps(): IslandLamp[] {
  try { const v = JSON.parse(localStorage.getItem(LAMP_KEY) ?? '[]'); return isLampList(v) ? v : []; } catch { return []; }
}
memLamps.set(loadLocalLamps());
void host.lamps?.load().then((v) => { if (isLampList(v)) memLamps.set(v); }).catch(() => undefined);
/** 留一盏今晚的灯：同一天只换颜色，最多 7 盏（宿主存 prefs.islandLamps；网页原型存 localStorage） */
function lightLamp(w: WeatherId) {
  const next = addLamp(memLamps.lamps, localDay(nowDate()), w);
  memLamps.set(next);
  try { localStorage.setItem(LAMP_KEY, JSON.stringify(next)); } catch { /* 隐私模式 */ }
  host.lamps?.save(next);
}

// ---------- 第三档：跳岛自由漫游 → 点设施开玩 ----------
const orbit = island.sports.orbit;
const facilities = island.sports.facilities;
let isletView = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
const MAIN_LIMITS = { min: controls.minDistance, max: controls.maxDistance };
const MAIN_FALLBACK = { name: '主岛', tagline: '雨里的小镇、热榜码头和听雨亭', hint: '点一下 · 飞回主岛' };

function facilityAt(): Facility | null {
  ray.setFromCamera(pointer, camera);
  const hits = ray.intersectObjects(facilities.map((f) => f.pick), false);
  return hits.length ? facilities.find((f) => f.pick === hits[0].object) ?? null : null;
}
/** 漫游时点到远处主岛了吗：射线和主岛台面高度的水平面求交，落在岛沿以内就算 */
function mainIslandAt(): boolean {
  ray.setFromCamera(pointer, camera);
  if (ray.intersectObjects(island.sports.pick, false).length) return false;
  for (const h of [6, 3, 1.2]) {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -h);
    const p = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (p && Math.hypot(p.x, p.z) < rimR(Math.atan2(p.z, p.x)) * 0.95) return true;
  }
  return false;
}
function isletHover(e: PointerEvent) {
  if (downAt) { hoveredFac = null; tip.hidden = true; canvas.style.cursor = dragged ? 'grabbing' : canvas.style.cursor; return; }
  const f = facilityAt();
  hoveredFac = f ?? (mainIslandAt() ? 'main' : null);
  canvas.style.cursor = f ? (f.ready ? 'pointer' : 'help') : hoveredFac ? 'pointer' : 'grab';
  if (f) showTip(e, f.name, f.tagline, f.hint);
  else if (hoveredFac === 'main') showTip(e, MAIN_FALLBACK.name, MAIN_FALLBACK.tagline, MAIN_FALLBACK.hint);
  else tip.hidden = true;
}

/** 主岛 ↔ 副岛：镜头先压低到吊桥中段上空，再顺桥落到目的地 */
/**
 * 通用切岛运镜（主岛 ↔ 任意副岛）：从当前机位直接、平滑地飞到目标机位。
 *   - 注视点沿直线移过去；
 *   - 视距在对数空间里插值：全程单调（只会一路拉远或一路推近），不会先贴近某个东西再猛地拉开；
 *   - 俯仰、方位走球坐标弧线（方位取最短的一边）。
 * 以后加别的副岛，直接 islandFlight(那座岛的漫游机位) + ISLAND_HOP_MS 即可。
 */
const ISLAND_HOP_MS = 1450;
const hopEase = (x: number) => { x = Math.min(1, Math.max(0, x)); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
function islandFlight(to: { pos: THREE.Vector3; target: THREE.Vector3 }) {
  const fromT = controls.target.clone(), toT = to.target.clone();
  const s0 = new THREE.Spherical().setFromVector3(camera.position.clone().sub(fromT));
  const s1 = new THREE.Spherical().setFromVector3(to.pos.clone().sub(toT));
  let dTheta = s1.theta - s0.theta;
  if (dTheta > Math.PI) dTheta -= Math.PI * 2;
  if (dTheta < -Math.PI) dTheta += Math.PI * 2;
  const r0 = Math.max(0.1, s0.radius), r1 = Math.max(0.1, s1.radius);
  return (m: number) => {
    const s = new THREE.Spherical(r0 * Math.pow(r1 / r0, m), THREE.MathUtils.lerp(s0.phi, s1.phi, m), s0.theta + dTheta * m);
    controls.target.lerpVectors(fromT, toT, m);
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));
    camera.lookAt(controls.target);
  };
}

function setIsletUi(on: boolean) {
  document.body.classList.toggle('islet', on);
  isletBack.hidden = !on;
}

/** ① 上岛：直达切岛运镜，旋转中心切到运动副岛中心，交还自由轨道 */
function enterIslet() {
  mode = 'islet';
  tip.hidden = true;
  hovered = null;
  controls.enabled = false;
  saveHome();
  sfx.unlock();
  const off = island.root.position;
  const fly = islandFlight({ pos: orbit.pos.clone().add(off), target: orbit.target.clone().add(off) });
  let swapped = false;
  tween = {
    t0: performance.now(), dur: ISLAND_HOP_MS,
    step(k) {
      fly(hopEase(k));
      // 镜头离开小镇后，看山"已经先一步到了球场"，站在中圈等你
      if (!swapped && k > 0.5) { swapped = true; kanshan.mesh.visible = false; presentOnly(gid); }
    },
    done() {
      controls.target.copy(orbit.target).add(off);
      controls.minDistance = orbit.minDistance;
      controls.maxDistance = orbit.maxDistance;
      controls.enabled = true;
      controls.update();
      setIsletUi(true);
    },
  };
}

/** 离岛：从漫游或球局里直接飞回主岛 */
function leaveIslet() {
  // 可以打断上岛 / 进球场 / 退出球局的补间：从当前机位直接飞回主岛
  if ((mode !== 'islet' && mode !== 'play') || leaving('home')) return;
  const fromPlay = mode === 'play';
  if (fromPlay) game().stop();
  soundscape.setSport(false);
  tip.hidden = true;
  hoveredFac = null;
  controls.enabled = false;
  setIsletUi(false);
  const fly = islandFlight(home);
  let swapped = false;
  tween = {
    id: 'home',
    t0: performance.now(), dur: ISLAND_HOP_MS,
    step(k) {
      fly(hopEase(k));
      if (!swapped && k > 0.45) { swapped = true; presentOnly(null); juggle.showBall(true); kanshan.mesh.visible = true; }
    },
    done() {
      mode = 'home';
      controls.minDistance = MAIN_LIMITS.min;
      controls.maxDistance = MAIN_LIMITS.max;
      controls.enabled = true;
      document.body.classList.remove('playing');
    },
  };
}
isletBack.addEventListener('click', leaveIslet);

/**
 * 观赛机位：沿场地给的观赛方向，按当前画幅解出最近的距离，让给定的点全部装进画面并居中
 * （上方让出计分条，下方让出提示）。
 *   wideShot：整片球场（两端球门网兜、前后边线）+ 球最远能滚到的地方——捡球、漏接、结算时用；
 *   动态机位：只装下看山、球、下一个落点外加一圈余量——颠球时镜头轻轻推近，球飞远了自动拉开，
 *   但永远不比 wideShot 更远。两者之间平滑过渡（不跳切）。
 */
const XM = 0.93, YT = 0.8, YB = -0.78;
/** 画面上沿留给计分条：窗口一小，计分条占的比例就大，固定 10% 会让篮板躲到计分条后面（每 0.5 秒量一次，省得每帧强制排版） */
const topCache = { t: -1e9, v: YT };
function topLimit() {
  const now = performance.now();
  if (now - topCache.t < 500) return topCache.v;
  topCache.t = now;
  const playing = document.body.classList.contains('playing');
  // 计分条；玩法自带模式标签（篮球：轻松换点 / 一命挑战）时，标签也压在篮板上方，一起让开
  const els = playing ? [document.querySelector<HTMLElement>('.hud__bar'), game().modes ? document.querySelector<HTMLElement>('.hud__modes') : null] : [];
  const bottom = Math.max(0, ...els.map((e) => (e && !e.hidden ? e.getBoundingClientRect().bottom : 0)));
  topCache.v = bottom > 0 ? THREE.MathUtils.clamp(1 - (2 * (bottom + 6)) / innerHeight, 0.42, YT) : YT;
  return topCache.v;
}
const fitCam = camera.clone();
interface Shot { target: THREE.Vector3; d: number; dir: THREE.Vector3 }
function fitShot(pts: THREE.Vector3[], start: THREE.Vector3, dir: THREE.Vector3): Shot {
  const tgt = start.clone();
  const cam = fitCam;
  cam.fov = camera.fov; cam.aspect = camera.aspect; cam.updateProjectionMatrix();
  const v = new THREE.Vector3();
  const yt = topLimit();
  const fits = (d: number) => {
    cam.position.copy(tgt).addScaledVector(dir, d);
    cam.lookAt(tgt);
    cam.updateMatrixWorld();
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const q of pts) {
      v.copy(q).project(cam);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    return { ok: x0 >= -XM && x1 <= XM && y0 >= YB && y1 <= yt, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 - (yt + YB) / 2 };
  };
  let d = 20;
  for (let it = 0; it < 4; it++) {
    let lo = 3, hi = 90;
    for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (fits(m).ok) hi = m; else lo = m; }
    d = hi;
    const f = fits(d);
    const halfH = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * d;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    tgt.addScaledVector(right, f.cx * halfH * cam.aspect).addScaledVector(up, f.cy * halfH);
  }
  return { target: tgt, d, dir: dir.clone() };
}
const centroid = (pts: THREE.Vector3[]) => pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(Math.max(1, pts.length));

/** 当前机位（岛坐标，平滑跟随）与整场机位 */
const cam: Shot & { init: boolean } = { target: new THREE.Vector3(), d: 20, dir: new THREE.Vector3(0, 0.5, 1).normalize(), init: false };
let wide: Shot = { target: new THREE.Vector3(), d: 20, dir: cam.dir.clone() };
/** 此刻该用的机位：玩法说"整场"就整场；说"推近"就只装下要紧的东西（不比整场远、不近于整场的六成） */
function wantShot(): Shot {
  const v = game().view();
  wide = fitShot(v.wide, cam.init ? cam.target : centroid(v.wide), v.dir);
  if (v.zoom === 'wide') return wide;
  const f = fitShot(v.focus, cam.init ? cam.target : wide.target, v.dir);
  if (f.d >= wide.d) return wide;
  return { target: f.target, d: Math.max(f.d, wide.d * 0.6), dir: v.dir };
}
function wideShot() { return wantShot(); }
function shotPose(s: Shot) {
  const off = island.root.position;
  return { pos: s.target.clone().addScaledVector(s.dir, s.d).add(off), target: s.target.clone().add(off) };
}
function playShot() {
  cam.init = false;
  const v = game().view();
  wide = fitShot(v.wide, centroid(v.wide), v.dir);
  cam.target.copy(wide.target); cam.d = wide.d; cam.dir.copy(wide.dir); cam.init = true;
  return shotPose(wide);
}

/** ② 漫游时点了球场：从当前视角平滑切到这块场地的观赛机位开玩（足球场：颠球 / 点球大战；红土场：投篮） */
function enterPlay(where: Facility['id'] = 'soccer') {
  if (mode !== 'islet' || tween) return;
  gid = where === 'court' ? 'hoop' : pitchMode;
  presentOnly(gid);
  mode = 'play';
  tip.hidden = true;
  hoveredFac = null;
  controls.enabled = false;
  isletView = { pos: camera.position.clone(), target: controls.target.clone() };
  document.body.classList.add('playing');
  sfx.unlock();
  let started = false;
  glide(playShot(), 1500, undefined, (k) => { if (!started && k > 0.35) { started = true; game().start(); syncModes(); soundscape.setSport(true); } });
}
/** 退出球局：回到副岛漫游（刚才的视角），看山和球留在原地 */
function leavePlay() {
  // 进场补间还没停稳（游戏可能已就绪）时点「退出球局」：打断它，从当前机位飞回漫游视角
  if (mode !== 'play' || leaving('play')) return;
  game().stop();
  soundscape.setSport(false);
  glide(isletView, 1300, () => {
    mode = 'islet';
    controls.target.copy(isletView.target);
    controls.enabled = true;
    controls.update();
    document.body.classList.remove('playing');
  });
  tween!.id = 'play';
}

/**
 * 比赛中镜头：方向、距离、中心都跟着"该看的东西"慢慢走（拉远比推近快，球飞出去不丢；
 * 篮球换投篮点、足球场切玩法时镜头平滑转过去，不跳切）。
 */
function playCamera(dt: number) {
  const want = wantShot();
  const out = want.d > cam.d;
  const k = 1 - Math.exp(-dt * (out ? 2.6 : 1.1));
  cam.d += (want.d - cam.d) * k;
  cam.target.lerp(want.target, 1 - Math.exp(-dt * (out ? 2.6 : 1.6)));
  cam.dir.lerp(want.dir, 1 - Math.exp(-dt * 1.8)).normalize();
  const s = shotPose(cam);
  camera.position.copy(s.pos);
  controls.target.copy(s.target);
  camera.lookAt(controls.target);
}

// ---------- 点击分派 ----------
function activate(l: Landmark) {
  if (l.tier === 'overlay') openOverlay(l);
  else if (l.tier === 'room') enterRoom(l);
  else if (l.tier === 'sit') enterSit();
  else enterIslet();
}
function activateFacility(f: Facility) {
  if (f.ready) enterPlay(f.id);
  // 预留空地：只出提示（"敬请期待"），不进任何状态
}
canvas.addEventListener('click', () => {
  if (tween || dragged) return;
  if (mode === 'overlay') { closeOverlay(); return; } // 点空白处收起
  if (mode === 'islet') {
    const f = facilityAt();
    if (f) { if (f.ready) activateFacility(f); return; }
    if (mainIslandAt()) leaveIslet();
    return;
  }
  if (mode === 'sit') { if (landmarkAt()?.id === 'kanshan') companion.poke(); return; }
  if (mode !== 'home') return;
  const l = landmarkAt();
  if (l) activate(l);
});
window.addEventListener('keydown', (e) => {
  const map: Record<string, WeatherId> = { '1': 'drizzle', '2': 'storm', '3': 'dusk', '4': 'night' };
  const el = e.target as HTMLElement | null;
  const typing = el?.tagName === 'TEXTAREA' || el?.tagName === 'INPUT' || el?.tagName === 'SELECT' || el?.isContentEditable === true;
  if (map[e.key] && !typing) setWeather(map[e.key]);
  if (e.key === 'Escape') {
    // 真实页面里的确认框 / 抽屉自己处理 Esc（preventDefault）时，小岛不跟着退
    if (e.defaultPrevented) return; // 各个返回函数自己处理"打断入场补间 / 拦重复"
    // 心事剧场里正写着话：Esc 不把人请出去（话会丢）
    if (mode === 'room' && typing && (el as HTMLInputElement | HTMLTextAreaElement).value?.trim()) return;
    if (mode === 'overlay') closeOverlay();
    else if (mode === 'room') leaveRoom();
    else if (mode === 'sit') leaveSit();
    else if (mode === 'play') leavePlay();
    else if (mode === 'islet') leaveIslet();
  }
  if ((e.code === 'Space' || e.key === ' ') && mode === 'play' && !tween && !typing) {
    e.preventDefault();
    if (!e.repeat) game().tap(e.timeStamp);
  }
});

// ---------- 循环 ----------
function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? Math.min(66, (BASE_FOV / camera.aspect) * 0.68) : BASE_FOV;
  camera.updateProjectionMatrix();
  pipeline.setSize(innerWidth, innerHeight);
  if (mode === 'play' && !tween) wideShot();
}
addEventListener('resize', resize);
resize();

const clock0 = performance.now();
let fpsAcc = 0, fpsN = 0;
(window as unknown as { __stage: unknown }).__stage = {
  setWeather: (id: WeatherId, dur = 0.001) => setWeather(id, dur),
  freeze: (t: number | null) => { frozen = t; },
  fps: () => (fpsN ? Math.round((1000 * fpsN) / fpsAcc) : 0),
  meshes: () => { let n = 0; scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) n++; }); return n; },
  gpu: () => {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  },
  holdTween: (k: number | null) => { tweenHold = k; },
  /** 辉光 / 雨雾通道深度遮挡的逐网格分工（刘看山立牌必须是 own：只按真实轮廓写深度） */
  depthRoles: () => {
    const n = { own: 0, skip: 0, solid: 0 };
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !o.userData.normalMat) return;
      n[depthRole(o.userData, Array.isArray(m.material) ? m.material[0] : m.material)]++;
    });
    return { ...n, kanshan: depthRole(kanshan.mesh.userData, kanshan.mesh.material as THREE.Material) };
  },
  /** 刘看山立牌脚下的世界坐标（近景截图对准用） */
  kanshanAt: () => kanshan.mesh.getWorldPosition(new THREE.Vector3()).toArray(),
  /** 脚本用：软件渲染机上让小游戏按真实时间走（同 ?dtmax=1；真机 60fps 不受影响） */
  setDtMax: (s: number) => { DT_MAX = Math.min(2, Math.max(0.05, s)); },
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
      const ic = (g as THREE.InstancedBufferGeometry).instanceCount;
      tris += (n / 3) * (ic && Number.isFinite(ic) ? ic : 1);
    });
    return { meshes, tris: Math.round(tris) };
  },
  busy: () => Boolean(tween || mode !== 'home'),
  /** 脚本用：已登记的世界灯（上限 MAX_LAMPS）与当前亮着的盏数 */
  lamps: () => ({ used: WORLD.uLamps.value.filter((v) => v.x !== 0 || v.y !== 0 || v.z !== 0).length, lit: WORLD.uLamps.value.filter((v) => v.w > 0.01).length }),
  mode: () => mode,
  /** 脚本用：地标在屏幕上的像素位置 */
  landmarks: () => landmarks.map((l) => {
    const c = l.box.getCenter(new THREE.Vector3()).add(island.root.position).project(camera);
    return { id: l.id, tier: l.tier, x: Math.round((c.x * 0.5 + 0.5) * innerWidth), y: Math.round((-c.y * 0.5 + 0.5) * innerHeight) };
  }),
  rooms: () => landmarks.filter((l) => l.tier === 'room').map((l) => {
    const c = l.box.getCenter(new THREE.Vector3()).add(island.root.position).project(camera);
    return { id: l.id, x: Math.round((c.x * 0.5 + 0.5) * innerWidth), y: Math.round((-c.y * 0.5 + 0.5) * innerHeight) };
  }),
  open: (id: Landmark['id']) => { const l = landmarks.find((x) => x.id === id); if (l && mode === 'home' && !tween) activate(l); },
  back: () => { if (mode === 'overlay') closeOverlay(); else if (mode === 'room') leaveRoom(); else if (mode === 'sit') leaveSit(); else if (mode === 'play') leavePlay(); else if (mode === 'islet') leaveIslet(); },
  /** 脚本用：漫游时点设施 / 直接飞回主岛 */
  facility: (id: Facility['id']) => { const f = facilities.find((x) => x.id === id); if (f && mode === 'islet' && !tween && f.ready) activateFacility(f); },
  home: () => leaveIslet(),
  facilities: () => facilities.map((f) => {
    const c = new THREE.Box3().setFromObject(f.pick).getCenter(new THREE.Vector3()).project(camera);
    return { id: f.id, x: Math.round((c.x * 0.5 + 0.5) * innerWidth), y: Math.round((-c.y * 0.5 + 0.5) * innerHeight) };
  }),
  orbitTarget: () => controls.target.toArray().map((v) => +v.toFixed(2)),
  /** 脚本用：观赛机位当前距离 / 整场距离；camStep 在手动步进时顺带推进镜头 */
  camDist: () => ({ d: +cam.d.toFixed(2), wide: +wide.d.toFixed(2) }),
  camStep: (dt: number) => playCamera(dt),
  /** 脚本用：从镜头往这些点（岛坐标）连线，返回被岛上物件挡住的点（玩法自己的看山 / 球不算） */
  sightline: (pts: THREE.Vector3[]) => {
    const rc = new THREE.Raycaster();
    const skip = new Set<THREE.Object3D>(Object.values(games).map((g) => g.group));
    const shown = (o: THREE.Object3D | null): boolean => { for (; o; o = o.parent) { if (!o.visible || skip.has(o)) return false; } return true; };
    const from = camera.position.clone();
    return pts.map((p, i) => {
      const to = new THREE.Vector3(p.x, p.y, p.z).add(island.root.position);
      const d = to.distanceTo(from);
      rc.set(from, to.clone().sub(from).normalize());
      rc.far = d - 0.35; // 终点附近 0.35 米内（篮筐自己、篮板自己）不算遮挡
      const hit = rc.intersectObject(island.root, true).find((h) => !(h.object as THREE.Sprite).isSprite && shown(h.object));
      return hit ? { i, at: hit.point.clone().sub(island.root.position).toArray().map((v) => +v.toFixed(2)), d: +hit.distance.toFixed(2), of: +d.toFixed(2), name: hit.object.name || hit.object.type } : null;
    }).filter(Boolean);
  },
  /** 脚本用：屏幕上取 16×10 个点往场景里打，统计"离镜头不到目标距离 55%、又高出地面半米"的前景遮挡（灯杆、棚顶这类切进画面的东西） */
  clutter: (groundY: number) => {
    const rc = new THREE.Raycaster();
    const skip = new Set<THREE.Object3D>(Object.values(games).map((g) => g.group));
    const shown = (o: THREE.Object3D | null): boolean => { for (; o; o = o.parent) { if (!o.visible || skip.has(o)) return false; } return true; };
    const near = camera.position.distanceTo(controls.target) * 0.55;
    const hits: number[][] = [];
    for (let iy = 0; iy < 10; iy++) for (let ix = 0; ix < 16; ix++) {
      rc.setFromCamera(new THREE.Vector2(-0.95 + (ix / 15) * 1.9, -0.95 + (iy / 9) * 1.9), camera);
      rc.far = near;
      const h = rc.intersectObject(island.root, true).find((x) => !(x.object as THREE.Sprite).isSprite && shown(x.object));
      if (h) { const q = h.point.clone().sub(island.root.position); if (q.y > groundY + 0.5) hits.push([ix, iy, +q.x.toFixed(1), +q.y.toFixed(1), +q.z.toFixed(1)]); }
    }
    return hits;
  },
  camPos: () => camera.position.clone().sub(island.root.position).toArray().map((v) => +v.toFixed(2)),
  game: juggle.debug,
  /** 脚本用：点球大战 / 篮球的调试接口、当前项目、足球场切玩法 */
  games: { penalty: penalty.debug, hoop: hoop.debug },
  gid: () => gid,
  pitch: (id: 'juggle' | 'penalty') => { if (mode === 'play') switchPitch(id); else pitchMode = id; },
  /** 脚本用：环境底噪的两段循环缓冲（离线渲染验证首尾无缝） */
  noiseBuffers: () => { const h = getHub(); return h ? { noise: h.noise, brown: h.brown } : null; },
  /** 脚本用：主输出电平（dBFS，RMS，取 0.1 秒） */
  audioLevel: () => {
    const h = getHub();
    if (!h) return -200;
    const an = (h as unknown as { _an?: AnalyserNode })._an ?? ((h as unknown as { _an?: AnalyserNode })._an = (() => { const a = h.ctx.createAnalyser(); a.fftSize = 4096; h.master.connect(a); return a; })());
    const buf = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(buf);
    let sum = 0, peak = 0;
    for (const v of buf) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
    return { rms: +(10 * Math.log10(sum / buf.length + 1e-12)).toFixed(1), peak: +peak.toFixed(3) };
  },
  /** 脚本用：音景状态（开关、调式、总线增益、最近事件） */
  sound: () => {
    const h = getHub();
    return { prefs: soundscape.prefs, mood: soundscape.moodName, ctx: h?.ctx.state ?? 'none', master: h ? +h.master.gain.value.toFixed(3) : 0, ambient: h ? +h.ambient.gain.value.toFixed(3) : 0, music: h ? +h.music.gain.value.toFixed(3) : 0, log: soundscape.log.slice(-12) };
  },
  tap: () => game().tap(performance.now()),
  /** M7 脚本用：心事剧场当前幕、听雨亭气泡、记忆灯、拨钟 */
  heart: () => theatre?.state() ?? null,
  sit: { say: (hold?: number) => companion.say(hold), line: () => companion.last, poke: () => companion.poke(), toStory: () => sitToRoom(), head: () => kanshanHead() },
  memoryLamps: () => memLamps.screen(camera, island.root.position, innerWidth, innerHeight),
  setClock: (iso: string | null) => { clockOverride = iso === null ? null : Date.parse(iso); },
  weather: () => weather.current,
  result: () => lastResult,
  frames: 0,
};
const stage = (window as unknown as { __stage: { frames: number } }).__stage;

let prev = performance.now();
function frame(now: number) {
  const dt = now - prev;
  prev = now;
  if (dt > 0 && dt < 250) { fpsAcc += dt; fpsN++; if (fpsN > 120) { fpsAcc /= 2; fpsN /= 2; } }
  const t = frozen ?? (now - clock0) / 1000;
  // rAF 的首帧时间戳可能早于脚本初始化：dt 夹在 [0, 0.1] 秒
  const dts = Math.min(0.1, Math.max(0, dt / 1000));
  const dtGame = Math.min(DT_MAX, Math.max(0, dt / 1000));
  WORLD.uTime.value = t;
  WORLD.uBoil.value = Math.floor(t * 12);
  weather.update(t);

  if (tween) {
    const k = tweenHold ?? Math.min(1, (now - tween.t0) / tween.dur);
    tween.step(k);
    if (k >= 1) { const d = tween.done; tween = null; d?.(); }
  } else if (mode === 'play') {
    playCamera(dts);
  } else if (mode === 'home' || mode === 'islet') {
    controls.update();
  }

  island.update(t);
  island.sports.update(t, dts);
  for (const g of Object.values(games)) g.update(frozen !== null && !g.active ? 0 : dtGame, now);
  rainSystem.update(t);
  lightningFx.update(weather.lightning, weather.lightningSlot);
  soundscape.update(weather.strike(), t);
  glows.scene.position.copy(island.root.position);
  kanshan.update(t, camera);
  if (companion.active) {
    const [hx, hy] = kanshanHead();
    companion.place(hx, hy);
  }
  for (const l of landmarks) {
    if (!l.group) continue;
    const on = l === hovered && mode === 'home';
    const s = l.group.userData.baseScale ?? (l.group.userData.baseScale = l.group.scale.x);
    const k0 = l.group.userData.hoverK ?? 0;
    const k1 = k0 + ((on ? 1 : 0) - k0) * Math.min(1, dt / 120);
    l.group.userData.hoverK = k1;
    // 书店是整组岛坐标几何（原点不在屋子上）：不缩放，只亮灯
    if (l.id !== 'book') l.group.scale.setScalar(s * (1 + 0.035 * k1));
  }
  const lit = hovered && mode === 'home' ? hovered : focusL;
  glows.update((sp) => (lit && lit.glows.includes(sp) ? 1.85 : 1));
  document.body.classList.toggle('in-room', pipeline.composite.uniforms.uWipe.value > 0.5);
  pipeline.render();
  stage.frames++;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// 开场直达（桌宠请帖「赴约」/ 调试 ?open=）：等首帧画出来再推门，不在白屏上转场
{
  const want = (params.get('open') as 'tonglu' | 'rain' | null) ?? host.startAt ?? null;
  const l = want ? landmarks.find((x) => x.id === want) : null;
  if (l) setTimeout(() => { if (mode === 'home' && !tween) activate(l); }, 600);
}
