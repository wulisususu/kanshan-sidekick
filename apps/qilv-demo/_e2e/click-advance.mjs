// F2 专项验收：点画面推进台词 / 连点不跳句 / 点控件不双触发
import puppeteer from 'puppeteer-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  defaultViewport: {width: 1600, height: 960},
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const fails = [];
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) fails.push(name);
};
// 用气泡正文判定"现在是第几句"：文本变了说明推进了
const bubble = () => page.evaluate(() => document.querySelector('.bubble-text')?.textContent?.trim() ?? '');
const speaking = () => page.evaluate(() => !!document.querySelector('.bubble .caret'));
const sceneName = () => page.evaluate(() => document.querySelector('.place-name')?.textContent?.trim() ?? '');
// 在舞台空白处点一下（避开右下气泡与左上选项区）
const clickStage = (n = 1) =>
  page.evaluate((n) => {
    const stage = document.querySelector('.stage');
    const r = stage.getBoundingClientRect();
    for (let i = 0; i < n; i++) {
      stage.dispatchEvent(
        new PointerEvent('pointerdown', {bubbles: true, clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.25}),
      );
    }
  }, n);

await page.goto('http://127.0.0.1:5180/', {waitUntil: 'networkidle0'});
await sleep(700);
// F3 起入口是旅行沙盘：先走进南京
await page.evaluate(() => document.querySelector('[data-city="nanjing"]')?.click());
await sleep(1400);
await page.evaluate(() => [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent.includes('红山')).click());
await sleep(1200);

// 关掉自动播放，否则无法区分"点击推进"和"自动推进"
await page.evaluate(() => [...document.querySelectorAll('.tool')].find((b) => b.textContent.includes('自动播放')).click());
await sleep(300);

// 1) 说话中点画面 = 跳过这句（补全当前句），不应直接跳到下一句
const l1 = await bubble();
await clickStage(1);
await sleep(250);
check('说话中点画面 → 补全当前句而非跳句', !(await speaking()) && (await bubble()).startsWith(l1.slice(0, 4)), `"${(await bubble()).slice(0, 12)}…"`);

// 2) 已说完时点画面 → 推进到下一句
const done1 = await bubble();
await clickStage(1);
await sleep(900);
const after = await bubble();
check('说完后点画面 → 推进一句', after !== done1, `"${done1.slice(0, 10)}…" → "${after.slice(0, 10)}…"`);

// 3) 连点 10 次只推进一句（等它说完再连点）
for (let i = 0; i < 20 && (await speaking()); i++) {
  await clickStage(1);
  await sleep(150);
}
await sleep(400);
const base = await bubble();
await clickStage(10);
await sleep(1000);
const burst = await bubble();
const burstSpeaking = await speaking();
// 连点后应当停在"下一句"，而不是连跳好几句
check('连点 10 次只推进一句', burst !== base && burstSpeaking === true, `"${base.slice(0, 10)}…" → "${burst.slice(0, 10)}…"`);

// 4) 走到选项区，点选项按钮不应额外推进台词 / 不双触发
for (let i = 0; i < 30; i++) {
  const s = await page.evaluate(() => ({c: !!document.querySelector('.choices'), sp: !!document.querySelector('.bubble .caret')}));
  if (s.c) break;
  if (s.sp) await page.evaluate(() => [...document.querySelectorAll('.bubble .link')].find((b) => b.textContent.includes('跳过这句'))?.click());
  else await clickStage(1);
  await sleep(500);
}
check('能走到选项区', await page.evaluate(() => !!document.querySelector('.choices')));

const beforeScene = await sceneName();
await page.evaluate(() => [...document.querySelectorAll('.ask')][0]?.click());
await sleep(1500);
check('点追问按钮不会切场景', (await sceneName()) === beforeScene, `场景=${await sceneName()}`);

// 点抽屉按钮：抽屉打开且台词不被推进
await page.evaluate(() => [...document.querySelectorAll('.tool')].find((b) => b.textContent.includes('来源')).click());
await sleep(500);
const drawerOpen = await page.evaluate(() => !!document.querySelector('.drawer'));
check('点来源按钮打开抽屉', drawerOpen);
if (drawerOpen) {
  // 必须先等当前句播完，否则逐字揭示会让文本自然增长，误判为"被推进"
  for (let i = 0; i < 30 && (await speaking()); i++) await sleep(300);
  const beforeDrawerClick = await bubble();
  await page.evaluate(() => {
    const d = document.querySelector('.drawer');
    d.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
  });
  await sleep(600);
  check('点抽屉内部不推进台词', (await bubble()) === beforeDrawerClick, `"${beforeDrawerClick.slice(0, 12)}…"`);
}

check('无控制台错误', errors.length === 0, errors.join(' | '));
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
