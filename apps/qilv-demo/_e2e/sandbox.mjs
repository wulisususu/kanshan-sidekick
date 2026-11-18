// F3 沙盘实拍：悬停发光、杭州不可进入、镜头推进、占位降级
import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'node:fs';

const OUT = './shots-sandbox';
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
// 本脚本验证"沙盘美术素材全部缺失"时的降级（F3 前提）。F7 起杭州地标已交付，
// 这里拦截沙盘美术请求、按 Vite dev 对缺失静态文件的真实行为回 HTML，保持前提不变；
// 已交付素材的真实显示由 hangzhou.mjs 的 real 模式验证。
await page.setRequestInterception(true);
page.on('request', (req) =>
  /\/sandbox\/[^/?]+\.(png|jpg)(\?|$)/.test(req.url())
    ? req.respond({status: 200, contentType: 'text/html', body: '<!doctype html>'})
    : req.continue(),
);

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
const box = (city) =>
  page.evaluate((c) => {
    const el = document.querySelector(`[data-city="${c}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height};
  }, city);
const metrics = (city) =>
  page.evaluate((c) => {
    const el = document.querySelector(`[data-city="${c}"]`);
    const cs = getComputedStyle(el);
    const lm = el.querySelector('.city-landmark');
    return {
      scale: cs.scale,
      filter: cs.filter,
      active: el.getAttribute('data-active'),
      ariaDisabled: el.getAttribute('aria-disabled'),
      landmarkW: getComputedStyle(lm).width,
      text: el.textContent.trim(),
    };
  }, city);

await page.goto('http://127.0.0.1:5180/', {waitUntil: 'networkidle0'});
await sleep(900);

// 1) 沙盘是入口
check('启动即进入沙盘画卷', await page.evaluate(() => !!document.querySelector('[data-testid="sandbox"]')));
check('舞台在沙盘阶段被隐藏', await page.evaluate(() => document.querySelector('.stage')?.getAttribute('data-hidden') === 'true'));
await shot('sandbox-idle');

// 2) 素材缺失走占位：画卷 + 徽记 + 中性角色
const placeholders = await page.evaluate(() => ({
  base: !!document.querySelector('[data-testid="sandbox-base-placeholder"]'),
  motifs: [...document.querySelectorAll('.city-motif')].map((m) => m.dataset.motif),
  pet: document.querySelector('[data-testid="pet-placeholder"]')?.getAttribute('data-pet-placeholder'),
  petBody: !!document.querySelector('[data-testid="pet-placeholder"] [data-part="body"]'),
}));
check('底图缺失 → CSS 占位画卷', placeholders.base);
check('地标缺失 → 三个占位徽记', placeholders.motifs.length === 3, placeholders.motifs.join('/'));
check('pet 缺失 → 可见的中性角色占位（有身体，不是只剩阴影）', placeholders.pet === 'true' && placeholders.petBody);
const petBox = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="pet-placeholder"] [data-part="body"]');
  const r = el.getBoundingClientRect();
  return {w: Math.round(r.width), h: Math.round(r.height)};
});
check('占位角色有可见面积', petBox.w > 10 && petBox.h > 10, `${petBox.w}x${petBox.h}px`);

// 3) 悬停南京：放大 + 发光 + 信息卡
const before = await metrics('nanjing');
const nj = await box('nanjing');
await page.mouse.move(nj.x, nj.y);
await sleep(600);
const after = await metrics('nanjing');
check('悬停放大', after.scale !== before.scale && parseFloat(after.scale) > 1, `${before.scale} → ${after.scale}`);
check('悬停发光（drop-shadow）', after.filter.includes('drop-shadow'), after.filter.slice(0, 48));
const info = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="city-info"]');
  return el ? el.textContent.trim() : null;
});
check('悬停浮出信息卡（名/tagline/简介）', !!info && info.includes('南京') && info.includes('六朝烟水气'), (info ?? '').slice(0, 30));
await shot('hover-nanjing');

// 4) 杭州：F4 已开放，可看也可玩
const hzBox = await box('hangzhou');
await page.mouse.move(hzBox.x, hzBox.y);
await sleep(500);
const hzInfo = await page.evaluate(() => document.querySelector('[data-testid="city-info"]')?.textContent.trim() ?? '');
check('杭州可看：信息卡有名字与简介', hzInfo.includes('杭州') && hzInfo.includes('西湖边'), hzInfo.slice(0, 30));
check('杭州已标为可游玩（F4 建好 HZ-XH 后开放）', (await metrics('hangzhou')).text.includes('可游玩'));
await shot('hover-hangzhou-open');
await page.mouse.click(hzBox.x, hzBox.y);
await sleep(1500);
check('点杭州能进入章节选择', await page.evaluate(() => !!document.querySelector('.intro')));
check(
  '杭州章节页只列西湖，不混南京',
  await page.evaluate(() => {
    const t = [...document.querySelectorAll('.chapter-card')].map((b) => b.textContent).join('|');
    return t.includes('西湖') && !t.includes('红山') && !t.includes('秦淮');
  }),
);
await shot('hangzhou-chapters');
// 回沙盘继续后续检查
await page.evaluate(() => document.querySelector('.brand-back')?.click());
await sleep(900);

// 5) 上海：灰显不可点
const sh = await metrics('shanghai');
check('上海 aria-disabled', sh.ariaDisabled === 'true');
check('上海灰显（grayscale）', sh.filter.includes('grayscale') || sh.text.includes('即将开放'), sh.text.slice(0, 20));

// 6) 键盘导航
await page.evaluate(() => document.querySelector('[data-city="nanjing"]').focus());
await page.keyboard.press('ArrowRight');
await sleep(300);
check('方向键移动焦点到杭州', await page.evaluate(() => document.activeElement?.dataset.city === 'hangzhou'));
await page.keyboard.press('ArrowLeft');
await sleep(300);
check('方向键回到南京', await page.evaluate(() => document.activeElement?.dataset.city === 'nanjing'));

// 7) 镜头推进：点南京 → zooming → 章节选择
await page.mouse.move(nj.x, nj.y);
await page.mouse.click(nj.x, nj.y);
await sleep(260);
const zoom = await page.evaluate(() => {
  const host = document.querySelector('.sandbox-host');
  const sb = document.querySelector('[data-testid="sandbox"]');
  return {
    zoomAttr: host?.getAttribute('data-zoom'),
    transform: sb ? getComputedStyle(sb).transform : null,
    origin: sb ? getComputedStyle(sb).transformOrigin : null,
  };
});
check('点城市进入镜头推进', zoom.zoomAttr === 'in');
check('推进时有缩放变换', zoom.transform && zoom.transform !== 'none', (zoom.transform ?? '').slice(0, 36));
check('推进原点落在该城市上（非画面正中）', !!zoom.origin && !zoom.origin.startsWith('800px 225px'), zoom.origin);
await shot('zooming-into-nanjing');
await sleep(1200);
check('推进结束进入章节选择', await page.evaluate(() => !!document.querySelector('.intro')));
check('舞台已显示', await page.evaluate(() => document.querySelector('.stage')?.getAttribute('data-hidden') !== 'true'));
await shot('nanjing-chapters');

// 8) 返回沙盘
await page.evaluate(() => document.querySelector('.brand-back')?.click());
await sleep(700);
check('可从城市返回沙盘', await page.evaluate(() => !!document.querySelector('[data-testid="sandbox"]')));
await shot('back-to-sandbox');

check('无控制台错误', errors.length === 0, errors.join(' | '));
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
