/**
 * 谢邀·入戏 · 手绘水彩 3D 小岛。
 *
 * 交互（M4 三档分层）：
 *   第一档  广场刘看山 / 热榜码头 / 旧书店：不转场，镜头轻轻一偏，侧边滑出半透明宣纸浮层（Esc / 点空白收起）
 *   第二档  分岔剧场 / 同路人小屋：推门 + 毛边圆形转场进剧场
 *   陪坐    西侧听雨亭：镜头滑过去，看山坐在亭里陪你看雨，不弹任何窗
 *   第三档  看山运动公园：镜头飞渡吊桥直入 3D 球场，点击 / 空格颠球
 * 拖动转视角、滚轮远近；按下后移动超过 6px 算拖动，松手不触发点击。1–4 换天气。
 * 查询参数：?q=low 低画质；?boil=0 关掉毛边；?w=storm 初始天气；?freeze=3.2 冻结时间（截图回归用）；?dtmax=1 软件渲染截图机上让小游戏按真实时间走。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sfx } from './games/audio';
import { Particles } from './games/fx';
import { Hud } from './games/hud';
import { createSoccerJuggle } from './games/soccerJuggle';
import { GlowLayer, makeLightningEffect, makeRainSystem, makeStars } from './painted/effects';
import { skyMaterial, WORLD } from './painted/materials';
import { WEATHER, type WeatherId } from './painted/palette';
import { PaintedPipeline } from './painted/pipeline';
import { Weather } from './painted/weather';
import { buildIsland, rimR, topY, type Landmark } from './scene/island';
import { Kanshan } from './scene/kanshan';
import { PaperOverlay, type PaperKind } from './ui/paper';

THREE.ColorManagement.enabled = false; // 像画家一样直接在显示色里调色，不做线性/伽马换算

const params = new URLSearchParams(location.search);
const quality = params.get('q') === 'low' ? 'low' : 'high';
const initialWeather = (params.get('w') as WeatherId) in WEATHER ? (params.get('w') as WeatherId) : 'drizzle';
let frozen: number | null = params.has('freeze') ? Number(params.get('freeze')) : null;
// 无 GPU 的截图机（软件渲染一帧要一两秒）用 ?dtmax=1 让小游戏按真实时间推进；真机保持 0.1 秒的保护上限
const DT_MAX = Math.min(2, Math.max(0.05, Number(params.get('dtmax')) || 0.1));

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
const game = createSoccerJuggle(island.sports.venue, {
  camera, hud, fx, sfx,
  exit: () => leavePlay(),
  result: (r) => { lastResult = r; },
});
island.root.add(game.group);
let lastResult: unknown = null;
hud.onExit = () => leavePlay();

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
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.w === id)));
  kanshan.play(kanshanMood(id));
  document.body.dataset.tone = id === 'storm' || id === 'night' ? 'dark' : 'light';
}
document.body.dataset.tone = initialWeather === 'storm' || initialWeather === 'night' ? 'dark' : 'light';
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
  play: '飞过吊桥 · 直接开踢',
};

// ---------- 状态 ----------
type Mode = 'home' | 'overlay' | 'room' | 'sit' | 'play';
let mode: Mode = 'home';
let focusL: Landmark | null = null;
const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2(9, 9);
const tip = document.querySelector<HTMLDivElement>('.tip')!;
const roomCard = document.querySelector<HTMLElement>('.room')!;
const sitBack = document.querySelector<HTMLButtonElement>('.sit-back')!;
const paper = new PaperOverlay();
let hovered: Landmark | null = null;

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
canvas.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY };
  dragged = false;
  if (mode === 'play' && !tween) { e.preventDefault(); game.tap(e.timeStamp); }
});
addEventListener('pointerup', () => { downAt = null; });

canvas.addEventListener('pointermove', (e) => {
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  if (downAt && !dragged && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > DRAG_PX) dragged = true;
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
  if (hovered) {
    tip.querySelector('b')!.textContent = hovered.name;
    tip.querySelector('span')!.textContent = hovered.tagline;
    tip.querySelector('em')!.textContent = TIER_HINT[hovered.tier];
    tip.style.left = `${Math.min(e.clientX + 16, innerWidth - 256)}px`;
    tip.style.top = `${e.clientY + 18}px`;
  }
});
canvas.addEventListener('pointerleave', () => { hovered = null; tip.hidden = true; });

// ---------- 镜头补间 ----------
interface Tween { t0: number; dur: number; step(k: number): void; done?(): void }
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
  if (mode !== 'overlay') return;
  paper.hide();
  document.body.classList.remove('paper-open');
  glide(home, 650, () => { mode = 'home'; focusL = null; controls.enabled = true; });
}
paper.onClose = closeOverlay;

// ---------- 第二档：推门进剧场 ----------
const ROOM_BODY: Partial<Record<Landmark['id'], string>> = {
  tonglu: '（这里接「谢邀·入戏」心事剧场：旁白 + 知友人物卡 + "你更像哪一位？"，以及「看山记得」抽屉）',
  fencha: '（这里接「帮我拿主意」：观点分歧决策页——每条路背后是一派真实回答，支持「看山记得」入口）',
};
function enterRoom(r: Landmark) {
  mode = 'room';
  focusL = r;
  tip.hidden = true;
  controls.enabled = false;
  saveHome();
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
      roomCard.querySelector('.room__body')!.textContent = ROOM_BODY[r.id] ?? '';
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
    done() { mode = 'home'; focusL = null; controls.enabled = true; },
  };
}
roomCard.querySelector('.room__back')!.addEventListener('click', leaveRoom);

// ---------- 静谧陪坐：听雨亭 ----------
const KS_SCALE_SIT = 0.42;
/** 亭中吊灯正挂在中心：看山坐到东南侧的坐凳边（面朝镜头），不被灯笼挡脸 */
const SIT_OFF = new THREE.Vector3(0.5, 0, 0.34);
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
  glide(sitShot(), 2000, () => { sitBack.hidden = false; }, (k) => { if (!moved && k > 0.45) { moved = true; moveKanshan(true); } });
}
function leaveSit() {
  if (mode !== 'sit' || tween) return;
  sitBack.hidden = true;
  let moved = false;
  glide(home, 1800, () => { mode = 'home'; controls.enabled = true; document.body.classList.remove('sitting'); }, (k) => {
    if (!moved && k > 0.5) { moved = true; moveKanshan(false); }
  });
}
sitBack.addEventListener('click', leaveSit);

// ---------- 第三档：飞渡吊桥直入球场 ----------
const venue = island.sports.venue;
const playFocus = new THREE.Vector3();
function enterPlay() {
  mode = 'play';
  tip.hidden = true;
  controls.enabled = false;
  saveHome();
  document.body.classList.add('playing');
  sfx.unlock();
  const off = island.root.position;
  const from = { pos: camera.position.clone(), target: controls.target.clone() };
  const bridgeMid = island.sports.bridgeEnd.clone().add(new THREE.Vector3(-4.5, 0.4, 1.0)).add(off);
  const shot = { pos: venue.shot.pos.clone().add(off), target: venue.shot.target.clone().add(off) };
  // 镜头沿桥飞：先压低到吊桥中段上空，再顺桥落到观赛机位
  const posCurve = new THREE.CatmullRomCurve3([from.pos, bridgeMid.clone().add(new THREE.Vector3(-1.5, 5.5, 9.5)), shot.pos], false, 'centripetal');
  const tgtCurve = new THREE.CatmullRomCurve3([from.target, bridgeMid.clone().add(new THREE.Vector3(3, 0, -1)), shot.target], false, 'centripetal');
  let swapped = false;
  tween = {
    t0: performance.now(), dur: 2600,
    step(k) {
      const m = ease(k);
      camera.position.copy(posCurve.getPoint(m));
      controls.target.copy(tgtCurve.getPoint(m));
      camera.lookAt(controls.target);
      // 镜头离开小镇后，看山"已经先一步到了球场"
      if (!swapped && k > 0.5) { swapped = true; kanshan.mesh.visible = false; game.start(); }
    },
    done() { playFocus.set(0, 0, 0); },
  };
}
function leavePlay() {
  if (mode !== 'play' || tween) return;
  hud.show(false);
  const from = { pos: camera.position.clone(), target: controls.target.clone() };
  const bridgeMid = island.sports.bridgeEnd.clone().add(new THREE.Vector3(-4.5, 0.4, 1.0)).add(island.root.position);
  const posCurve = new THREE.CatmullRomCurve3([from.pos, bridgeMid.clone().add(new THREE.Vector3(-1.5, 6.5, 10.5)), home.pos], false, 'centripetal');
  const tgtCurve = new THREE.CatmullRomCurve3([from.target, bridgeMid.clone().add(new THREE.Vector3(-3, 0, 0)), home.target], false, 'centripetal');
  let swapped = false;
  tween = {
    t0: performance.now(), dur: 2400,
    step(k) {
      const m = ease(k);
      camera.position.copy(posCurve.getPoint(m));
      controls.target.copy(tgtCurve.getPoint(m));
      camera.lookAt(controls.target);
      if (!swapped && k > 0.45) { swapped = true; game.stop(); kanshan.mesh.visible = true; }
    },
    done() { mode = 'home'; controls.enabled = true; document.body.classList.remove('playing'); },
  };
}

/** 比赛中镜头：观赛机位，跟着看山左右轻轻平移（不晃） */
function playCamera(dt: number) {
  const off = island.root.position;
  const kx = game.focus().sub(venue.center).dot(venue.axisX);
  // 竖屏画面窄：几乎完全跟住看山；横屏只轻轻跟一点，镜头稳
  const follow = camera.aspect < 1 ? 0.9 : 0.4;
  const want = THREE.MathUtils.clamp(kx * follow, -3.2, 3.2);
  playFocus.x += (want - playFocus.x) * Math.min(1, dt * 2.2);
  const shift = venue.axisX.clone().multiplyScalar(playFocus.x);
  camera.position.copy(venue.shot.pos).add(shift).add(off);
  controls.target.copy(venue.shot.target).add(shift).add(off);
  camera.lookAt(controls.target);
}

// ---------- 点击分派 ----------
function activate(l: Landmark) {
  if (l.tier === 'overlay') openOverlay(l);
  else if (l.tier === 'room') enterRoom(l);
  else if (l.tier === 'sit') enterSit();
  else enterPlay();
}
canvas.addEventListener('click', () => {
  if (tween || dragged) return;
  if (mode === 'overlay') { closeOverlay(); return; } // 点空白处收起
  if (mode !== 'home') return;
  const l = landmarkAt();
  if (l) activate(l);
});
window.addEventListener('keydown', (e) => {
  const map: Record<string, WeatherId> = { '1': 'drizzle', '2': 'storm', '3': 'dusk', '4': 'night' };
  const typing = (e.target as HTMLElement)?.tagName === 'TEXTAREA' || (e.target as HTMLElement)?.tagName === 'INPUT';
  if (map[e.key] && !typing) setWeather(map[e.key]);
  if (e.key === 'Escape') {
    if (tween) return;
    if (mode === 'overlay') closeOverlay();
    else if (mode === 'room') leaveRoom();
    else if (mode === 'sit') leaveSit();
    else if (mode === 'play') leavePlay();
  }
  if ((e.code === 'Space' || e.key === ' ') && mode === 'play' && !tween && !typing) {
    e.preventDefault();
    if (!e.repeat) game.tap(e.timeStamp);
  }
});

// ---------- 循环 ----------
function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? Math.min(66, (BASE_FOV / camera.aspect) * 0.68) : BASE_FOV;
  camera.updateProjectionMatrix();
  pipeline.setSize(innerWidth, innerHeight);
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
  back: () => { if (mode === 'overlay') closeOverlay(); else if (mode === 'room') leaveRoom(); else if (mode === 'sit') leaveSit(); else if (mode === 'play') leavePlay(); },
  game: game.debug,
  tap: () => game.tap(performance.now()),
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
  } else if (mode === 'home') {
    controls.update();
  }

  island.update(t);
  island.sports.update(t, dts);
  game.update(frozen !== null && !game.active ? 0 : dtGame, now);
  rainSystem.update(t);
  lightningFx.update(weather.lightning, weather.lightningSlot);
  glows.scene.position.copy(island.root.position);
  kanshan.update(t, camera);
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
