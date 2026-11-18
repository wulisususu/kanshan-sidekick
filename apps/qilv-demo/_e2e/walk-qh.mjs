// 第二章：章节选择 → 夫子庙 → 古街 → 河畔 → 画舫 → 戏台 → 明信片
import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'node:fs';

const OUT = './shots-qh';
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
page.on('requestfailed', (r) => errors.push(`requestfailed ${r.url()}`));
let n = 0;
const shot = async (name) => {
  n += 1;
  await page.screenshot({path: `${OUT}/${String(n).padStart(2, '0')}-${name}.png`});
};
const click = (sel, text) =>
  page.evaluate(
    (sel, text) => {
      const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.includes(text));
      if (!el) throw new Error(`not found ${sel} ${text}`);
      el.click();
    },
    sel,
    text,
  );
const skipToChoices = async () => {
  for (let i = 0; i < 24; i++) {
    const s = await page.evaluate(() => ({c: !!document.querySelector('.choices'), e: !!document.querySelector('.ending'), sp: !!document.querySelector('.bubble .caret')}));
    if (s.c || s.e) return;
    if (s.sp) await click('.bubble .link', '跳过这句').catch(() => {});
    await sleep(1000);
  }
  throw new Error('no choices');
};

await page.goto('http://127.0.0.1:5180/', {waitUntil: 'networkidle0'});
await sleep(700);
await shot('chapter-picker');
// F3 起入口是旅行沙盘：先走进南京
await page.evaluate(() => document.querySelector('[data-city="nanjing"]')?.click());
await sleep(1400);
await click('.chapter-card', '秦淮');
await sleep(2500);
await shot('gate-line1');
await skipToChoices();
await sleep(500);
await shot('gate-choices');
await click('.go', '古街');
await sleep(1500);
await shot('t-gate-arch-mid');
await sleep(3800);
await skipToChoices();
await shot('arch-choices');
await click('.go', '河边');
await sleep(1000);
await shot('t-dusk-a');
await sleep(800);
await shot('t-dusk-b');
await sleep(3500);
await shot('bank-arrived');
await skipToChoices();
await click('.ask', '灯会');
await sleep(2500);
await shot('bank-followup');
await click('.bubble .link', '跳过这句').catch(() => {});
await sleep(300);
await click('.bubble .link', '好的');
await click('.go', '画舫');
await sleep(1800);
await shot('t-water-mid');
await sleep(3500);
await shot('boat-arrived');
await skipToChoices();
await click('.go', '戏台');
await sleep(5500);
await shot('stage-arrived');
await skipToChoices();
await sleep(1500);
await shot('ending');
await click('.tool', '来源');
await sleep(600);
await shot('sources');
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
