// I3 真实联调实拍：浏览器 → Vite(5180, /api/v1 代理) → 真实 Fastify(8787) → SQLite / TaskRuntime → SSE → 浏览器
// 前置：后端 KANSHAN_MODE=mock 在 127.0.0.1:8787；前端 npm run dev（127.0.0.1:5180）。
// 覆盖：真实会话、南京→杭州 / 杭州→南京（骑行）、SSE 路上事件、来源卡、回应、关闭面板与刷新后恢复、
//       服务端确认到达、到达后锁事件、景点实时讲解（monkey / hz-bridge）、讲解中刷新按 taskId 恢复。
import puppeteer from 'puppeteer-core';
import {mkdirSync, readFileSync} from 'node:fs';

// 路线端点取自统一城市目录（画卷坐标），不在脚本里写死；格式与 routes.ts 的 buildRoute 一致（保留 3 位小数）
const CATALOG = JSON.parse(readFileSync(new URL('../../../contracts/qilv/catalog.json', import.meta.url), 'utf8'));
const pt = (id) => {
  const c = CATALOG.cities.find((x) => x.id === id).sandbox;
  const r = (n) => Math.round(n * 1000) / 1000;
  return `${r(c.x)} ${r(c.y)}`;
};
const NJ = pt('nanjing');
const HZ = pt('hangzhou');

const OUT = process.env.SHOTS_DIR ?? './shots-live';
const BASE = process.env.WEB_BASE ?? 'http://127.0.0.1:5180';
mkdirSync(OUT, {recursive: true});
// E2E_SLOW：受限环境下放大固定等待（只拉长等待，断言不变）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * Number(process.env.E2E_SLOW ?? 1)));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
  defaultViewport: {width: 1600, height: 960},
});
const page = await browser.newPage();
// 受限环境（如服务器容器内的软件渲染）可放宽导航超时；默认与 puppeteer 一致 30s，断言不变
page.setDefaultNavigationTimeout(Number(process.env.E2E_NAV_TIMEOUT ?? 30000));

const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  // 素材未交付（图片 / 视频 / GIF 404）是已知降级场景，界面有占位；其余错误一律暴露
  if (/Failed to load resource/.test(t) && !/api\/v1/.test(t)) return;
  errors.push(t);
});
/** 记录全部 API 请求：方法、路径、状态码 */
const api = [];
page.on('response', (r) => {
  const u = new URL(r.url());
  if (u.pathname.startsWith('/api/v1/')) api.push({method: r.request().method(), path: u.pathname, status: r.status()});
});
const count = (method, re) => api.filter((c) => c.method === method && re.test(c.path)).length;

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
const waitPhase = async (p, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await phase()) === p) return true;
    await sleep(100);
  }
  return false;
};
const waitSel = (sel, ms = 8000) => page.waitForSelector(sel, {timeout: ms}).then(() => true, () => false);
const routeD = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="journey-panel"] .route-track')].map((p) => p.getAttribute('d')));
const setField = async (label, value) => {
  await page.$eval(`[aria-label="${label}"]`, (el) => {
    el.focus();
    el.select();
  });
  await page.keyboard.press('Backspace');
  await page.type(`[aria-label="${label}"]`, value);
};
const openJourney = async () => {
  await page.evaluate(() => document.querySelector('.journey-start')?.click());
  await sleep(300);
};

// ─────────────── 0. 真实会话 ───────────────
await page.goto(`${BASE}/`, {waitUntil: 'networkidle0'});
await sleep(600);
await openJourney();
check('打开旅程面板（idle）', (await phase()) === 'idle');
const fields = await page.evaluate(() => ({o: document.querySelector('[aria-label="起点"]').value, d: document.querySelector('[aria-label="终点"]').value}));
check('默认起终点来自城市目录', fields.o === '南京' && fields.d === '杭州', JSON.stringify(fields));
await setField('交通方式', '骑行');

// ─────────────── 1. 南京 → 杭州 ───────────────
await clickText('button', '出发');
check('南京→杭州 规划成功进入 onRoad', await waitPhase('onRoad'), `phase=${await phase()}`);
check('经代理向真实后端申请了会话（POST /sessions 200）', api.some((c) => c.method === 'POST' && c.path === '/api/v1/sessions' && c.status === 200));
check('规划请求打到真实后端（POST /qilv/journey/plan 200）', api.some((c) => c.path === '/api/v1/qilv/journey/plan' && c.status === 200));
const badge = await page.$eval('[data-testid="journey-source-badge"]', (e) => e.textContent);
check('数据来源标注为 Mock 后端（不冒充实时检索）', badge.includes('Mock'), badge);
let d = await routeD();
check('路线起点在南京、终点在杭州（画卷坐标，不在中央）', d.length === 1 && d[0].startsWith(`M ${NJ} `) && d[0].endsWith(` ${HZ}`), d.join(' | '));
check('后端给出估算时显示里程', await page.$('[data-testid="journey-estimate"]').then(Boolean));
await shot('nj-hz-onroad');

await clickText('button', '看看路上发生了什么');
check('SSE 收到 qilv.event，渲染事件卡', await waitSel('[data-testid="event-card"]'));
check('事件经 SSE 订阅（GET /tasks/{id}/events）', count('GET', /\/tasks\/tsk_qilv[^/]+\/events$/) >= 1);
const ev = await page.evaluate(() => {
  const card = document.querySelector('[data-testid="event-card"]');
  return {
    text: card.textContent,
    staged: !!card.querySelector('[data-testid="staged-badge"]'),
    links: [...card.querySelectorAll('a.event-source')].map((a) => a.href),
    missing: !!card.querySelector('[data-testid="source-missing"]'),
    options: [...card.querySelectorAll('.event-option')].map((b) => b.textContent.trim()),
    offline: card.querySelector('[data-testid="event-offline"]')?.textContent ?? null,
  };
});
check('事件来源卡按 url 对应到知乎链接', ev.links.length >= 1 && ev.links.every((h) => /^https:\/\/(www|zhuanlan)\.zhihu\.com\//.test(h)), ev.links.join(' '));
check('没有“来源缺失”', !ev.missing);
check('情境演绎句子明示', ev.staged);
check('有 2–3 个选项', ev.options.length >= 2 && ev.options.length <= 3, ev.options.join(' / '));
check('不是离线脚本', ev.offline === null);
await shot('nj-hz-event');

await page.evaluate(() => document.querySelector('.event-option').click());
check('回应后事件卡关闭', await page.waitForFunction(() => !document.querySelector('[data-testid="event-card"]'), {timeout: 5000}).then(() => true, () => false));
check('回应打到真实后端（POST /qilv/journey/reply 200）', api.some((c) => c.path === '/api/v1/qilv/journey/reply' && c.status === 200));

// 关闭面板再打开：旅程还在
await clickText('.journey-road button', '回画卷');
await sleep(300);
check('关闭面板', !(await page.$('[data-testid="journey-panel"]')));
await openJourney();
check('重新打开面板：旅程仍在路上', (await phase()) === 'onRoad');

// 刷新页面：按 sessionStorage 里的旅程恢复，会话复用（不重新申请）
const sessionsBefore = count('POST', /\/sessions$/);
await page.reload({waitUntil: 'networkidle0'});
await sleep(500);
await openJourney();
check('刷新后重新打开：旅程恢复为 onRoad', (await phase()) === 'onRoad', `phase=${await phase()}`);
d = await routeD();
check('刷新后路线仍是南京→杭州', d.length === 1 && d[0].startsWith(`M ${NJ} `) && d[0].endsWith(` ${HZ}`));
check('刷新后复用会话，没有重新申请', count('POST', /\/sessions$/) === sessionsBefore);
await shot('nj-hz-restored-after-reload');

await clickText('button', '看看路上发生了什么');
check('第二段路的事件', await waitSel('[data-testid="event-card"]'));
await clickText('.event-foot button', '快进到达');
check('快进后经服务端确认进入 arrived', await waitPhase('arrived'));
check('到达打到真实后端（POST /qilv/journey/arrive 200）', api.some((c) => c.path === '/api/v1/qilv/journey/arrive' && c.status === 200));
const summary = await page.$eval('[data-testid="journey-arrived"]', (e) => e.textContent);
check('到达统计来自服务端：回应 1、跳过 1', summary.includes('回应了 1 件事') && summary.includes('跳过 1 件'), summary.trim().slice(0, 40));
check('到达后没有“看看路上发生了什么”入口', !(await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('看看路上发生了什么')))));
await shot('nj-hz-arrived');

// ─────────────── 2. 杭州 → 南京 ───────────────
await clickText('[data-testid="journey-arrived"] button', '再规划一段');
await sleep(200);
await setField('起点', '杭州');
await setField('终点', '南京');
await setField('交通方式', '骑行');
await clickText('button', '出发');
check('杭州→南京 规划成功', await waitPhase('onRoad'));
d = await routeD();
check('反向路线起点在杭州、终点在南京', d.length === 1 && d[0].startsWith(`M ${HZ} `) && d[0].endsWith(` ${NJ}`), d.join(' | '));
await clickText('button', '看看路上发生了什么');
check('杭州→南京 事件卡', await waitSel('[data-testid="event-card"]'));
await shot('hz-nj-event');
await page.evaluate(() => [...document.querySelectorAll('.event-option')].at(-1).click());
await page.waitForFunction(() => !document.querySelector('[data-testid="event-card"]'), {timeout: 5000}).catch(() => {});
await clickText('.journey-waiting button', '快进到达');
check('杭州→南京 服务端确认到达', await waitPhase('arrived'));
const s2 = await page.$eval('[data-testid="journey-arrived"]', (e) => e.textContent);
check('杭州→南京 到达页', s2.includes('到了 · 南京') && s2.includes('回应了 1 件事'), s2.trim().slice(0, 40));
await shot('hz-nj-arrived');
await clickText('[data-testid="journey-arrived"] button', '回画卷');
await sleep(300);

// ─────────────── 3. 景点实时讲解 ───────────────
const enterChapter = async (cityId, chapterIndex = 0) => {
  await page.evaluate((id) => document.querySelector(`[data-city="${id}"]`).click(), cityId);
  await waitSel('.chapter-card', 5000);
  await page.evaluate((i) => document.querySelectorAll('.chapter-card')[i].click(), chapterIndex);
  await waitSel('.stage[data-phase="stage"]', 5000);
  await sleep(300);
};
const openDrawer = async () => {
  await page.evaluate(() => [...document.querySelectorAll('.tools .tool')].find((b) => b.textContent.includes('来源')).click());
  await sleep(300);
};
const liveStatus = () => page.evaluate(() => document.querySelector('[data-testid="live-status"]')?.dataset.status ?? null);
const waitLive = async (s, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await liveStatus()) === s) return true;
    await sleep(100);
  }
  return false;
};
const liveInfo = () =>
  page.evaluate(() => ({
    lines: [...document.querySelectorAll('[data-testid="live-line"]')].map((l) => ({kind: l.dataset.kind, links: [...l.querySelectorAll('a')].map((a) => a.href), missing: !!l.querySelector('.event-source-missing')})),
    sources: document.querySelectorAll('[data-testid="live-source"]').length,
    badge: document.querySelector('[data-testid="live-badge"]')?.textContent ?? '',
    audio: document.querySelectorAll('.live-narration audio').length,
  }));

for (const [cityId, sceneLabel] of [
  ['nanjing', 'monkey'],
  ['hangzhou', 'hz-bridge'],
]) {
  await page.evaluate(() => document.querySelector('.brand-back')?.click());
  await sleep(300);
  await enterChapter(cityId);
  await openDrawer();
  const narrateBefore = count('POST', /\/qilv\/narrate$/);
  await clickText('.live-narration button', '让看山查查知乎');
  check(`${sceneLabel} 实时讲解成功（SSE 终态 succeeded）`, await waitLive('succeeded'), `status=${await liveStatus()}`);
  check(`${sceneLabel} 讲解任务打到真实后端`, count('POST', /\/qilv\/narrate$/) === narrateBefore + 1);
  const info = await liveInfo();
  check(`${sceneLabel} 逐句台词`, info.lines.length === 3, JSON.stringify(info.lines.map((l) => l.kind)));
  check(`${sceneLabel} fact / story 句都能点开对应的知乎来源`, info.lines.filter((l) => l.kind === 'fact' || l.kind === 'story').every((l) => l.links.length > 0 && l.links.every((h) => h.startsWith('https://www.zhihu.com/'))) && info.lines.every((l) => !l.missing));
  check(`${sceneLabel} 来源卡列表`, info.sources >= 1);
  check(`${sceneLabel} 标注 Mock 后端`, info.badge.includes('Mock'), info.badge);
  check(`${sceneLabel} 动态讲解没有配音（不拿旧录音冒充）`, info.audio === 0);
  await shot(`live-narration-${sceneLabel}`);
}

// 讲解中刷新：按 sessionStorage 里的 taskId 恢复，不重复创建任务
const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/qilv/narrate') && r.request().method() === 'POST');
await clickText('.live-narration button', '重新查一次');
await created; // 任务已创建（约 0.7s 才结束），立即刷新：此时讲解仍在服务端进行
const narrateCount = count('POST', /\/qilv\/narrate$/);
await page.reload({waitUntil: 'networkidle0'});
await sleep(400);
await enterChapter('hangzhou');
await openDrawer();
check('刷新后按 taskId 恢复讲解结果', await waitLive('succeeded'), `status=${await liveStatus()}`);
check('恢复时没有重新创建讲解任务', count('POST', /\/qilv\/narrate$/) === narrateCount);
await shot('live-narration-restored-after-reload');

// ─────────────── 汇总 ───────────────
const bad = api.filter((c) => c.status >= 400);
check('所有 API 请求都成功（无 4xx/5xx）', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
check('无控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(`API 调用：${api.length} 次；POST /sessions ${count('POST', /\/sessions$/)}，plan ${count('POST', /\/journey\/plan$/)}，event ${count('POST', /\/journey\/event$/)}，reply ${count('POST', /\/journey\/reply$/)}，arrive ${count('POST', /\/journey\/arrive$/)}，narrate ${count('POST', /\/qilv\/narrate$/)}，SSE ${count('GET', /\/events$/)}，snapshot ${count('GET', /\/tasks\/[^/]+$/)}`);
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
