// F4 杭州章节实拍：沙盘进杭州 → 走完 4 站 → 明信片，全程素材缺失走降级
import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'node:fs';

const OUT = './shots-hz';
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
const place = () => page.evaluate(() => document.querySelector('.place-name')?.textContent?.trim() ?? '');
const skipToChoices = async () => {
  for (let i = 0; i < 30; i++) {
    const s = await page.evaluate(() => ({
      c: !!document.querySelector('.choices'),
      e: !!document.querySelector('.ending'),
      sp: !!document.querySelector('.bubble .caret'),
    }));
    if (s.c || s.e) return;
    if (s.sp) await page.evaluate(() => [...document.querySelectorAll('.bubble .link')].find((b) => b.textContent.includes('跳过这句'))?.click());
    await sleep(600);
  }
};
const go = (text) => page.evaluate((t) => [...document.querySelectorAll('.go')].find((b) => b.textContent.includes(t)).click(), text);

await page.goto('http://127.0.0.1:5180/', {waitUntil: 'networkidle0'});
await sleep(900);

// 1) 杭州在沙盘上已开放
const hz = await page.evaluate(() => {
  const el = document.querySelector('[data-city="hangzhou"]');
  return {text: el.textContent.trim(), disabled: el.getAttribute('aria-disabled')};
});
check('杭州已标为可游玩', hz.text.includes('可游玩'), hz.text);
check('杭州不再是 aria-disabled', hz.disabled === null);
await shot('sandbox-hangzhou-open');

// 2) 点杭州能真的进入
await page.evaluate(() => document.querySelector('[data-city="hangzhou"]').click());
await sleep(1400);
check('点杭州进入章节选择', await page.evaluate(() => !!document.querySelector('.intro')));
const chapterText = await page.evaluate(() => [...document.querySelectorAll('.chapter-card')].map((b) => b.textContent.trim()).join(' | '));
check('章节列表出现西湖', chapterText.includes('西湖'), chapterText.slice(0, 60));
await shot('hangzhou-chapters');

await page.evaluate(() => [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent.includes('西湖')).click());
await sleep(1600);

// 3) 第一站：断桥，背景图缺失走占位
check('第一站是断桥', (await place()) === '断桥', await place());
const ph = await page.evaluate(() => {
  const el = document.querySelector('[data-testid="bg-placeholder"]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {text: el.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height)};
});
check('背景图缺失 → 渲染占位层（不白屏）', ph !== null && ph.w > 400 && ph.h > 200, ph ? `${ph.w}x${ph.h}px` : '');
check('占位层说明是哪一站并标注示意图', ph && ph.text.includes('断桥') && ph.text.includes('示意图'), ph?.text);
check('台词照常推进', await page.evaluate(() => !!document.querySelector('.bubble-text')));
await shot('hz-bridge-placeholder');

// 4) 走 A 分支：断桥 → 苏堤 → 三潭印月 → 雷峰塔
await skipToChoices();
const choices = await page.evaluate(() => [...document.querySelectorAll('.go')].map((b) => b.textContent.trim()));
check('断桥有 A/B 两个去向', choices.length === 2, choices.join(' / '));
await shot('hz-bridge-choices');

await go('苏堤');
await sleep(4200);
check('第二站是苏堤', (await place()) === '苏堤', await place());
await shot('hz-causeway');

await skipToChoices();
await go('三潭印月');
await sleep(4200);
check('第三站是三潭印月', (await place()) === '三潭印月', await place());
await shot('hz-ponds');

await skipToChoices();
await go('雷峰塔');
await sleep(4200);
check('第四站是雷峰塔', (await place()) === '雷峰塔', await place());
await shot('hz-leifeng');

// 5) 明信片
await skipToChoices();
await sleep(1600);
const ending = await page.evaluate(() => {
  const el = document.querySelector('.ending');
  return el ? el.textContent.trim() : null;
});
check('走到明信片', ending !== null);
check('明信片记录了四站路线', ending && ['断桥', '苏堤', '三潭印月', '雷峰塔'].every((s) => ending.includes(s)), (ending ?? '').slice(0, 70));
await shot('hz-postcard');

// 6) 来源抽屉：事实性台词可溯源
await page.evaluate(() => [...document.querySelectorAll('.tool')].find((b) => b.textContent.includes('来源'))?.click());
await sleep(700);
const drawer = await page.evaluate(() => document.querySelector('.drawer')?.textContent?.trim() ?? '');
check('来源抽屉可打开', drawer.length > 0);
await shot('hz-sources');

// 7) B 分支也能走通（断桥直接坐船）
await page.goto('http://127.0.0.1:5180/', {waitUntil: 'networkidle0'});
await sleep(900);
await page.evaluate(() => document.querySelector('[data-city="hangzhou"]').click());
await sleep(1400);
await page.evaluate(() => [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent.includes('西湖')).click());
await sleep(1600);
await skipToChoices();
await go('湖心小岛');
await sleep(4200);
check('B 分支直达三潭印月', (await place()) === '三潭印月', await place());
await shot('hz-branch-b');

check('无控制台错误', errors.length === 0, errors.join(' | '));
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
