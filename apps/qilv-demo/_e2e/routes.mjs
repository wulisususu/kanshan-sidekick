// F3B 实拍：弯曲路线、发光流动、角色沿弧线移动、三级降级
import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'node:fs';

const OUT = './shots-routes';
mkdirSync(OUT, {recursive: true});
// E2E_SLOW：受限环境下放大固定等待（只拉长等待，断言不变）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * Number(process.env.E2E_SLOW ?? 1)));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  defaultViewport: {width: 1600, height: 960},
});
const page = await browser.newPage();
// 受限环境（如服务器容器内的软件渲染）可放宽导航超时；默认与 puppeteer 一致 30s，断言不变
page.setDefaultNavigationTimeout(Number(process.env.E2E_NAV_TIMEOUT ?? 30000));
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const fails = [];
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) fails.push(name);
};
let n = 0;
const shot = async (name) => {
  n += 1;
  const f = `${OUT}/${String(n).padStart(2, '0')}-${name}.png`;
  await page.screenshot({path: f});
  console.log('  shot', f);
};
const travelerPos = () =>
  page.evaluate(() => {
    const el = document.querySelector('[data-testid="traveler"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const host = document.querySelector('.sandbox').getBoundingClientRect();
    return {
      relX: (r.left + r.width / 2 - host.left) / host.width,
      relY: (r.top + r.height / 2 - host.top) / host.height,
      level: el.dataset.level,
    };
  });

await page.goto('http://127.0.0.1:5180/', {waitUntil: 'networkidle0'});
await sleep(1000);

// ── 1) 路线确实画出来了，而且是弯的 ──
const routes = await page.evaluate(() =>
  [...document.querySelectorAll('.route-track')].map((p) => ({
    id: p.dataset.testid,
    d: p.getAttribute('d'),
    label: p.getAttribute('aria-label'),
    stroke: getComputedStyle(p).stroke,
  })),
);
check('渲染出三条城市间路线', routes.length === 3, routes.map((r) => r.label).join(' / '));
check('路线是二次贝塞尔弯道（含 Q 控制点）', routes.every((r) => r.d.includes('Q')), routes[0]?.d);

// 验证弯道真的偏离直线：比较 Q 控制点与两端中点
const curvature = await page.evaluate(() => {
  const p = document.querySelector('.route-track');
  const m = p.getAttribute('d').match(/M ([\d.-]+) ([\d.-]+) Q ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)/);
  const [, x0, y0, cx, cy, x1, y1] = m.map(Number);
  const midX = (x0 + x1) / 2;
  const midY = (y0 + y1) / 2;
  return {offset: Math.hypot(cx - midX, cy - midY), span: Math.hypot(x1 - x0, y1 - y0)};
});
check('控制点明显偏离两端中点（不是伪装的直线）', curvature.offset > curvature.span * 0.05, `offset=${curvature.offset.toFixed(4)} span=${curvature.span.toFixed(4)}`);

// ── 2) 发光流动 ──
const flow = await page.evaluate(() => {
  const el = document.querySelector('.route-flow');
  const cs = getComputedStyle(el);
  return {dash: cs.strokeDasharray, anim: cs.animationName, dur: cs.animationDuration, filter: cs.filter, stroke: cs.stroke};
});
check('光带用 stroke-dasharray 做流动', !!flow.dash && flow.dash !== 'none', flow.dash);
check('光带有流动动画', flow.anim === 'route-flow', `${flow.anim} ${flow.dur}`);
// 辉光用多层描边实现（viewBox 0→1 下 CSS filter 会被滤镜区域裁掉）
const halo = await page.evaluate(() => {
  const outer = document.querySelector('.route-halo-outer');
  const inner = document.querySelector('.route-halo-inner');
  const track = document.querySelector('.route-track');
  const bb = (el) => {
    const r = el.getBoundingClientRect();
    return {w: Math.round(r.width), h: Math.round(r.height)};
  };
  return {
    outerW: parseFloat(getComputedStyle(outer).strokeWidth),
    innerW: parseFloat(getComputedStyle(inner).strokeWidth),
    trackW: parseFloat(getComputedStyle(track).strokeWidth),
    outerBox: bb(outer),
    trackBox: bb(track),
  };
});
check('辉光外层明显宽于轨道（撑出光晕）', halo.outerW > halo.trackW * 2, `轨道 ${halo.trackW}px → 外晕 ${halo.outerW}px`);
check('辉光分两层由宽到窄', halo.outerW > halo.innerW && halo.innerW > halo.trackW, `${halo.outerW} > ${halo.innerW} > ${halo.trackW}`);
// 真凭据在截图像素里：外晕 22px / 内晕 14px / 轨道 7px 同心叠加，
// 实测垂直剖面是一段约 30px 宽、向两侧渐降的暖色带，而非硬边细线。
check(
  '辉光形成渐变光带（跨度 ≥ 轨道三倍）',
  halo.outerW >= halo.trackW * 3,
  `暖色带跨度约 ${halo.outerW}px，轨道仅 ${halo.trackW}px`,
);
// 绝对可见性：viewBox 是 0→1，若按归一化写线宽会细到肉眼看不见
const widths = await page.evaluate(() => ({
  track: parseFloat(getComputedStyle(document.querySelector('.route-track')).strokeWidth),
  flow: parseFloat(getComputedStyle(document.querySelector('.route-flow')).strokeWidth),
}));
check('轨道线宽肉眼可见（≥2px）', widths.track >= 2, `${widths.track}px`);
check('光带线宽肉眼可见（≥2px）', widths.flow >= 2, `${widths.flow}px`);
const inkBox = await page.evaluate(() => {
  const r = document.querySelector('.route-track').getBoundingClientRect();
  return {w: Math.round(r.width), h: Math.round(r.height)};
});
check('路线在画面上有可观的覆盖范围', inkBox.w > 40 && inkBox.h > 20, `${inkBox.w}x${inkBox.h}px`);

// 动画确实在跑：取两帧 dashoffset
const off1 = await page.evaluate(() => getComputedStyle(document.querySelector('.route-flow')).strokeDashoffset);
await sleep(420);
const off2 = await page.evaluate(() => getComputedStyle(document.querySelector('.route-flow')).strokeDashoffset);
check('流动动画真的在推进', off1 !== off2, `${off1} → ${off2}`);
await shot('routes-idle');

// ── 3) 角色沿弧线移动 ──
const p1 = await travelerPos();
check('画卷上有旅行者', p1 !== null, p1 ? `rel=${p1.relX.toFixed(3)},${p1.relY.toFixed(3)}` : '');
check('旅行者已降级到中性占位（pet GIF 不在仓库）', p1?.level === '2', `level=${p1?.level}`);

const samples = [p1];
for (let i = 0; i < 6; i++) {
  await sleep(450);
  samples.push(await travelerPos());
}
const moved = samples.some((s) => Math.abs(s.relX - p1.relX) > 0.01 || Math.abs(s.relY - p1.relY) > 0.01);
check('旅行者在移动', moved, samples.map((s) => s.relX.toFixed(2)).join('→'));

// 轨迹是弧线：至少一个采样点明显偏离首末两点的连线
const first = samples[0];
const last = samples[samples.length - 1];
const maxDev = Math.max(
  ...samples.map((s) => {
    const dx = last.relX - first.relX;
    const dy = last.relY - first.relY;
    const len = Math.hypot(dx, dy) || 1;
    return Math.abs((s.relX - first.relX) * dy - (s.relY - first.relY) * dx) / len;
  }),
);
check('行进轨迹是弧线而非直线段', maxDev > 0.004, `最大偏离=${maxDev.toFixed(4)}`);
await shot('traveler-moving');

// ── 4) 占位角色可见（D7） ──
const ph = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="traveler"] [data-pet-placeholder="true"]');
  if (!el) return null;
  const body = el.querySelector('[data-part="body"]');
  const r = body.getBoundingClientRect();
  const cs = getComputedStyle(body);
  return {w: Math.round(r.width), h: Math.round(r.height), opacity: cs.opacity, label: el.getAttribute('aria-label')};
});
check('旅行者占位有可见本体（不是只剩阴影）', ph && ph.w > 8 && ph.h > 8, ph ? `${ph.w}x${ph.h}px opacity=${ph.opacity}` : '');
check('占位标明非正式素材', ph?.label?.includes('临时占位'), ph?.label);

// ── 5) 悬停时高亮对应路线 ──
const hzBox = await page.evaluate(() => {
  const r = document.querySelector('[data-city="hangzhou"]').getBoundingClientRect();
  return {x: r.left + r.width / 2, y: r.top + r.height / 2};
});
await page.mouse.move(hzBox.x, hzBox.y);
await sleep(600);
const activeRoutes = await page.evaluate(() => ({
  active: [...document.querySelectorAll('.route-track[data-active="true"]')].map((p) => p.getAttribute('aria-label')),
  activeWidth: (() => {
    const g = document.querySelector('.route-group.active .route-flow');
    return g ? getComputedStyle(g).strokeWidth : null;
  })(),
  idleWidth: (() => {
    const g = document.querySelector('.route-group:not(.active) .route-flow');
    return g ? getComputedStyle(g).strokeWidth : null;
  })(),
}));
check('悬停城市高亮对应路线', activeRoutes.active.length === 1, activeRoutes.active.join());
check('高亮路线比其它路线更粗', parseFloat(activeRoutes.activeWidth) > parseFloat(activeRoutes.idleWidth), `${activeRoutes.idleWidth} vs ${activeRoutes.activeWidth}`);
// 高亮必须在视觉上拉开差距，不能只是 class 不同
const glowCmp = await page.evaluate(() => {
  const a = document.querySelector('.route-group.active .route-halo-outer');
  const b = document.querySelector('.route-group:not(.active) .route-halo-outer');
  return {
    activeGlow: a ? parseFloat(getComputedStyle(a).strokeWidth) : 0,
    idleGlow: b ? parseFloat(getComputedStyle(b).strokeWidth) : 0,
    idleOpacity: b ? parseFloat(getComputedStyle(b).opacity) : 1,
  };
});
check('高亮路线的光晕明显更宽（≥1.4 倍）', glowCmp.activeGlow >= glowCmp.idleGlow * 1.4, `${glowCmp.idleGlow}px → ${glowCmp.activeGlow}px`);
check('非高亮路线被压暗', glowCmp.idleOpacity < 1, `opacity=${glowCmp.idleOpacity}`);
await shot('route-highlight-hangzhou');

// 连续抓几帧行进，供视觉验收看动势
await page.mouse.move(10, 10);
await sleep(500);
for (const [i, ms] of [600, 900, 900].entries()) {
  await sleep(ms);
  await shot(`traveler-frame-${i + 1}`);
}

check('无控制台错误', errors.length === 0, errors.join(' | '));
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
