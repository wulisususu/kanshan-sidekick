// F6 旅程闭环实拍：沙盘 → 规划 → 路上事件 → 回应 → 到达
import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'node:fs';

const OUT = './shots-journey';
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
// 本脚本验证“后端不可达”时的离线降级：请在后端停止的状态下运行（真实后端联调见 journey-live.mjs）。
// 后端不可达时，经 Vite 代理的 /api/v1/** 返回 5xx（未配代理的静态部署返回 404）；
// 这正是离线降级要覆盖的情形，不计入控制台错误，但其余任何错误都必须暴露。
const isExpectedBackend404 = (t) => /\b(404|500|502|503|504)\b/.test(t) && /api\/v1|Failed to load resource/.test(t);
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (isExpectedBackend404(t)) return;
  errors.push(t);
});
// 记录所有 404 响应的 URL，用于区分"后端未部署"与"前端资源缺失"
const backendRequests = [];
page.on('response', (r) => {
  const isApi = r.url().includes('/api/v1/');
  if (r.status() === 404 || (isApi && r.status() >= 500)) backendRequests.push(r.url());
});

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
const clickText = (sel, text) =>
  page.evaluate(
    (s, t) => {
      const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim() === t || e.textContent.includes(t));
      if (!el) throw new Error(`not found ${s} ${t}`);
      el.click();
    },
    sel,
    text,
  );
const phase = () => page.evaluate(() => document.querySelector('[data-testid="journey-panel"]')?.dataset.phase ?? null);

await page.goto('http://127.0.0.1:5180/', {waitUntil: 'networkidle0'});
await sleep(900);

// 1) 沙盘上有旅程入口
check('沙盘上有「规划一段旅程」入口', await page.evaluate(() => !!document.querySelector('.journey-start')));
await shot('sandbox-with-journey-entry');

await page.evaluate(() => document.querySelector('.journey-start').click());
await sleep(500);
check('打开旅程面板', (await phase()) === 'idle');
const fields = await page.evaluate(() => ({
  origin: document.querySelector('[aria-label="起点"]')?.value,
  dest: document.querySelector('[aria-label="终点"]')?.value,
  tr: document.querySelector('[aria-label="交通方式"]')?.value,
  maxLen: document.querySelector('[aria-label="交通方式"]')?.maxLength,
}));
check('起终点与交通方式可填', fields.origin === '南京' && fields.dest === '杭州', JSON.stringify(fields));
check('交通方式为自由文本且限 20 字（契约约束）', fields.maxLen === 20);
await shot('journey-setup');

// 2) 出发（后端未部署，应走离线降级而不是卡死）
await clickText('button', '出发');
await sleep(2200);
check('进入 onRoad（后端不可用时走离线降级）', (await phase()) === 'onRoad', `phase=${await phase()}`);

// 3) D6：无估算时界面不得出现里程数字
const est = await page.evaluate(() => ({
  no: document.querySelector('[data-testid="journey-no-estimate"]')?.textContent ?? null,
  yes: document.querySelector('[data-testid="journey-estimate"]')?.textContent ?? null,
}));
check('估算为 null 时只显示示意路线，不出现任何数字', est.no !== null && est.yes === null, est.no ?? '');
check('示意路线文案明确', (est.no ?? '').includes('示意路线'));
const srcBadge = await page.evaluate(() => document.querySelector('[data-testid="journey-source-badge"]')?.textContent ?? '');
check('数据来源明确标为离线演示', srcBadge.includes('离线') && srcBadge.includes('非实时检索'), srcBadge);

// 4) 路线与旅行者复用 F3B
const reuse = await page.evaluate(() => ({
  routes: document.querySelectorAll('.route-layer .route-track').length,
  traveler: !!document.querySelector('[data-testid="traveler"]'),
}));
check('复用 F3B 的 RouteLayer 画出路线', reuse.routes >= 1, `${reuse.routes} 条`);
check('复用 F3B 的 Traveler', reuse.traveler);
// 面板不得压住画卷中部的地标（代理视觉检查发现过这个问题）
const overlap = await page.evaluate(() => {
  const panel = document.querySelector('.journey-road') ?? document.querySelector('.journey-setup');
  if (!panel) return null;
  const p = panel.getBoundingClientRect();
  const hits = [];
  for (const el of document.querySelectorAll('[data-city]')) {
    const r = el.getBoundingClientRect();
    const inter = Math.max(0, Math.min(p.right, r.right) - Math.max(p.left, r.left)) *
      Math.max(0, Math.min(p.bottom, r.bottom) - Math.max(p.top, r.top));
    if (inter > 0) hits.push({city: el.dataset.city, ratio: +(inter / (r.width * r.height)).toFixed(2)});
  }
  return hits;
});
check('旅程面板不遮挡任何城市地标', overlap !== null && overlap.length === 0, JSON.stringify(overlap));
await shot('journey-onroad');

// 5) 触发路上事件
await clickText('button', '看看路上发生了什么');
await sleep(1200);
check('渲染事件卡', await page.evaluate(() => !!document.querySelector('[data-testid="event-card"]')));
const ev = await page.evaluate(() => {
  const card = document.querySelector('[data-testid="event-card"]');
  return {
    text: card?.textContent.trim() ?? '',
    staged: !!card?.querySelector('[data-testid="staged-badge"]'),
    offline: card?.querySelector('[data-testid="event-offline"]')?.textContent ?? null,
    options: [...(card?.querySelectorAll('.event-option') ?? [])].map((b) => b.textContent.trim()),
    sourceLinks: card?.querySelectorAll('.event-source').length ?? 0,
  };
});
check('事件有 2–3 个选项', ev.options.length >= 2 && ev.options.length <= 3, ev.options.join(' / '));
check('staged 句子标注「情境演绎」', ev.staged);
check('staged 句子不挂来源角标（契约纪律）', ev.sourceLinks === 0, `来源角标数=${ev.sourceLinks}`);
check('离线事件带显式标识，不冒充实时检索', (ev.offline ?? '').includes('非实时检索'), ev.offline ?? '');
await shot('journey-event');

// 6) 回应后推进
await page.evaluate(() => document.querySelector('.event-option').click());
await sleep(1000);
check('回应后事件卡关闭，回到在路上', await page.evaluate(() => !document.querySelector('[data-testid="event-card"]')));
check('仍在 onRoad', (await phase()) === 'onRoad');
await shot('journey-after-reply');

// 7) 第二个事件（验证去重后仍有内容）
await clickText('button', '看看路上发生了什么');
await sleep(1000);
const ev2 = await page.evaluate(() => document.querySelector('[data-testid="event-card"]')?.textContent.trim() ?? '');
check('能继续取到下一段事件', ev2.length > 0, ev2.slice(0, 24));

// 8) 快进到达
await clickText('.event-foot button', '快进到达');
await sleep(1200);
check('进入 arrived', (await phase()) === 'arrived', `phase=${await phase()}`);
const summary = await page.evaluate(() => document.querySelector('[data-testid="journey-arrived"]')?.textContent ?? '');
check('到达页给出回应统计', summary.includes('回应了') && summary.includes('跳过'), summary.slice(0, 40));
await shot('journey-arrived');

// 9) 回画卷
await clickText('[data-testid="journey-arrived"] button', '回画卷');
await sleep(600);
check('可返回沙盘', await page.evaluate(() => !!document.querySelector('[data-testid="sandbox"]') && !document.querySelector('[data-testid="journey-panel"]')));
await shot('back-to-sandbox');

// 10) 原有城市闭环不受影响
await page.evaluate(() => document.querySelector('[data-city="nanjing"]').click());
await sleep(1500);
check('进城流程未被旅程破坏', await page.evaluate(() => !!document.querySelector('.intro')));

check('无控制台错误', errors.length === 0, errors.join(' | '));
// 降级的前提是真的去请求了后端；顺带确认 404 来自 API 而非前端资源
const apiFailures = backendRequests.filter((u) => u.includes('/api/v1/'));
check('确实尝试过调用后端 API（降级不是空转）', apiFailures.length > 0, `${apiFailures.length} 次`);
const nonApi404 = backendRequests.filter((u) => !u.includes('/api/v1/'));
check('没有前端静态资源 404', nonApi404.length === 0, nonApi404.slice(0, 2).join(' | '));
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
