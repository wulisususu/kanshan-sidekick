// 走一遍完整流程并截图：开场 → 猕猴世界（讲解/细节卡/追问/选择）→ 过场 → 大熊猫 → 亚洲象 → 犀鸟 → 明信片
import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'node:fs';

const URL = process.env.DEMO_URL ?? 'http://127.0.0.1:5180/';
const OUT = './shots';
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
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
page.on('requestfailed', (r) => errors.push(`requestfailed ${r.url()} ${r.failure()?.errorText}`));

let n = 0;
const shot = async (name) => {
  n += 1;
  const f = `${OUT}/${String(n).padStart(2, '0')}-${name}.png`;
  await page.screenshot({path: f});
  console.log('shot', f);
};
const click = async (sel, text) => {
  const ok = await page.evaluate(
    (sel, text) => {
      const el = [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text));
      if (!el) return false;
      el.click();
      return true;
    },
    sel,
    text ?? '',
  );
  if (!ok) throw new Error(`not found: ${sel} ${text ?? ''}`);
};
const lineId = () => page.evaluate(() => document.querySelector('.bubble-text')?.textContent ?? '');
// 跳过当前句直到出现选择或结尾
const skipToChoices = async () => {
  for (let i = 0; i < 20; i++) {
    const state = await page.evaluate(() => ({
      choices: !!document.querySelector('.choices'),
      ending: !!document.querySelector('.ending'),
      speaking: !!document.querySelector('.bubble .caret'),
    }));
    if (state.choices || state.ending) return;
    if (state.speaking) await click('.bubble .link', '跳过这句').catch(() => {});
    await sleep(1100);
  }
  throw new Error('choices never appeared');
};

await page.goto(URL, {waitUntil: 'networkidle0'});
await sleep(800);
await shot('intro');

// F3 起入口是旅行沙盘：先走进南京，再进章节选择
await page.evaluate(() => document.querySelector('[data-city="nanjing"]')?.click());
await sleep(1400);

await page.evaluate(() => [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent.includes('红山')).click());
await sleep(2600);
const audioState = await page.evaluate(() => {
  const a = [...document.querySelectorAll('audio')][0];
  return a ? {t: a.currentTime} : null;
});
await shot('monkey-line1-speaking');
console.log('bubble:', await lineId());

// 跳到带细节卡的第 5 句
for (let i = 0; i < 4; i++) {
  await click('.bubble .link', '跳过这句').catch(() => {});
  await sleep(1000);
}
await sleep(1500);
await shot('monkey-detail-card');
await skipToChoices();
await sleep(600);
await shot('monkey-choices');

await click('.ask', '为什么');
await sleep(3000);
await shot('monkey-followup');
await click('.bubble .link', '跳过这句').catch(() => {});
await sleep(300);
await click('.bubble .link', '好的');
await sleep(500);

// 选择 A：大熊猫，抓过场中间几帧
await click('.go', '大熊猫');
for (const [ms, name] of [
  [900, 'transition-a-push'],
  [1300, 'transition-occluder'],
  [1500, 'transition-b-settle'],
]) {
  await sleep(ms);
  await shot(name);
}
await sleep(2200);
await shot('panda-arrived');
const videoInfo = await page.evaluate(() => [...document.querySelectorAll('video')].map((v) => ({src: v.src.split('/').pop(), rs: v.readyState, err: v.error?.code ?? null})));
console.log('videos', JSON.stringify(videoInfo));

await skipToChoices();
await click('.go', '亚洲象');
await sleep(5200);
await skipToChoices();
await shot('elephant-choices');
await click('.go', '犀鸟');
await sleep(5200);
await shot('hornbill-arrived');
await skipToChoices();
await sleep(1500);
await shot('ending-postcard');
await click('.ghost', '救助');
await sleep(2500);
await shot('ending-followup');

await click('.tool', '来源');
await sleep(600);
await shot('sources-drawer');

console.log('audio after start:', JSON.stringify(audioState));
console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
