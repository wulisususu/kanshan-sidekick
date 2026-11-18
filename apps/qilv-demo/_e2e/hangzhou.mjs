// 杭州章节实拍：沙盘进杭州 → 走完 4 站 → 明信片。
// 跑两遍（F7 起）：
//   real    —— 正式素材在仓库里：四景真图 2560×1440、地标透明 PNG、章节封面=断桥、明信片=雷峰塔
//   missing —— 拦截杭州素材请求、模拟"素材未交付"：保留 F4 全部占位降级断言
// 两遍都检查"页面上没有可见的浏览器碎图"。
import puppeteer from 'puppeteer-core';
import {mkdirSync} from 'node:fs';

// E2E_SLOW：受限环境下放大固定等待（只拉长等待，断言不变）
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * Number(process.env.E2E_SLOW ?? 1)));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  defaultViewport: {width: 1600, height: 960},
});

const fails = [];
const SCENES = [
  {name: '断桥', file: 'hz-broken-bridge.jpg'},
  {name: '苏堤', file: 'hz-su-causeway.jpg'},
  {name: '三潭印月', file: 'hz-three-ponds.jpg'},
  {name: '雷峰塔', file: 'hz-leifeng.jpg'},
];
// 杭州素材：missing 模式下拦截它们，按 Vite dev 对缺失静态文件的真实行为回一个 HTML（图片解码失败 → onError）
const HZ_ASSET = /\/(bg\/hz-[^/?]+\.jpg|sandbox\/city-hangzhou\.png)(\?|$)/;

async function run(mode) {
  const OUT = mode === 'real' ? './shots-hz' : './shots-hz-missing';
  mkdirSync(OUT, {recursive: true});
  const tag = `[${mode}] `;
  const page = await browser.newPage();
  // 受限环境（如服务器容器内的软件渲染）可放宽导航超时；默认与 puppeteer 一致 30s，断言不变
  page.setDefaultNavigationTimeout(Number(process.env.E2E_NAV_TIMEOUT ?? 30000));
  if (mode === 'missing') {
    await page.setRequestInterception(true);
    page.on('request', (req) =>
      HZ_ASSET.test(req.url()) ? req.respond({status: 200, contentType: 'text/html', body: '<!doctype html>'}) : req.continue(),
    );
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  const check = (name, ok, extra = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${tag}${name}${extra ? '  ' + extra : ''}`);
    if (!ok) fails.push(tag + name);
  };
  let n = 0;
  const shot = async (name) => {
    n += 1;
    const f = `${OUT}/${String(n).padStart(2, '0')}-${name}.png`;
    await page.screenshot({path: f});
    console.log('  shot', f);
  };
  // 可见且已加载结束、但没有像素的 <img> 就是浏览器碎图
  const brokenImages = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('img')]
        .filter((img) => {
          const r = img.getBoundingClientRect();
          const cs = getComputedStyle(img);
          return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && img.complete && img.naturalWidth === 0;
        })
        .map((img) => img.getAttribute('src')),
    );
  const noBroken = async (where) => {
    await sleep(300);
    const b = await brokenImages();
    check(`${where}：无可见碎图`, b.length === 0, b.join(', '));
  };
  const bgInfo = () =>
    page.evaluate(() => {
      const img = document.querySelector('.stage img.bg:not(.fallback-in)');
      return img ? {src: img.getAttribute('src'), w: img.naturalWidth, h: img.naturalHeight, done: img.complete} : null;
    });
  const checkRealBg = async (s) => {
    for (let i = 0; i < 20; i++) {
      const b = await bgInfo();
      if (b?.done) break;
      await sleep(150);
    }
    const b = await bgInfo();
    check(`${s.name}：背景是正式图 ${s.file}`, !!b && b.src === `/bg/${s.file}`, b?.src ?? '无 img.bg');
    check(`${s.name}：背景真实解码 2560×1440`, !!b && b.w === 2560 && b.h === 1440, b ? `${b.w}x${b.h}` : '');
    check(`${s.name}：没有渲染占位层`, !(await page.evaluate(() => !!document.querySelector('[data-testid="bg-placeholder"]'))));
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
  const landmark = await page.evaluate(() => {
    const el = document.querySelector('[data-city="hangzhou"]');
    const img = el.querySelector('.city-landmark img');
    return {img: img ? {w: img.naturalWidth, h: img.naturalHeight} : null, motif: !!el.querySelector('[data-testid="motif-hangzhou"]')};
  });
  if (mode === 'real') {
    check('杭州地标是正式 PNG（1600×1600）', landmark.img?.w === 1600 && landmark.img?.h === 1600, JSON.stringify(landmark));
    // 地标在路线之上：地标图中心点命中的是城市热点本身，不是路线层
    const onTop = await page.evaluate(() => {
      const img = document.querySelector('[data-city="hangzhou"] .city-landmark img');
      const r = img.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.62);
      return hit?.closest('[data-city]')?.getAttribute('data-city') ?? hit?.tagName ?? null;
    });
    check('杭州地标压在路线之上（不被路线横穿）', onTop === 'hangzhou', String(onTop));
  } else {
    check('杭州地标缺失 → 占位徽记', landmark.motif && !landmark.img, JSON.stringify(landmark));
  }
  await noBroken('沙盘');
  await shot('sandbox-hangzhou-open');

  // 2) 点杭州能真的进入
  await page.evaluate(() => document.querySelector('[data-city="hangzhou"]').click());
  await sleep(1400);
  check('点杭州进入章节选择', await page.evaluate(() => !!document.querySelector('.intro')));
  const chapterText = await page.evaluate(() => [...document.querySelectorAll('.chapter-card')].map((b) => b.textContent.trim()).join(' | '));
  check('章节列表出现西湖', chapterText.includes('西湖'), chapterText.slice(0, 60));
  if (mode === 'real') {
    const cover = await page.evaluate(() => {
      const img = [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent.includes('西湖'))?.querySelector('img');
      return img ? {src: img.getAttribute('src'), w: img.naturalWidth} : null;
    });
    check('章节封面复用断桥背景', cover?.src === '/bg/hz-broken-bridge.jpg' && cover.w === 2560, JSON.stringify(cover));
  }
  await noBroken('章节选择');
  await shot('hangzhou-chapters');

  await page.evaluate(() => [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent.includes('西湖')).click());
  await sleep(1600);

  // 3) 第一站：断桥
  check('第一站是断桥', (await place()) === '断桥', await place());
  if (mode === 'real') {
    await checkRealBg(SCENES[0]);
  } else {
    const ph = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="bg-placeholder"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {text: el.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height)};
    });
    check('背景图缺失 → 渲染占位层（不白屏）', ph !== null && ph.w > 400 && ph.h > 200, ph ? `${ph.w}x${ph.h}px` : '');
    check('占位层说明是哪一站并标注示意图', ph && ph.text.includes('断桥') && ph.text.includes('示意图'), ph?.text);
  }
  check('台词照常推进', await page.evaluate(() => !!document.querySelector('.bubble-text')));
  await shot(mode === 'real' ? 'hz-bridge' : 'hz-bridge-placeholder');

  // 4) 走 A 分支：断桥 → 苏堤 → 三潭印月 → 雷峰塔
  await skipToChoices();
  const choices = await page.evaluate(() => [...document.querySelectorAll('.go')].map((b) => b.textContent.trim()));
  check('断桥有 A/B 两个去向', choices.length === 2, choices.join(' / '));
  await noBroken('断桥选择卡');
  await shot('hz-bridge-choices');

  for (const [i, target] of [
    [1, '苏堤'],
    [2, '三潭印月'],
    [3, '雷峰塔'],
  ]) {
    if (i > 1) await skipToChoices();
    await go(target);
    await sleep(4200);
    const label = ['', '第二站是苏堤', '第三站是三潭印月', '第四站是雷峰塔'][i];
    check(label, (await place()) === target, await place());
    if (mode === 'real') await checkRealBg(SCENES[i]);
    await noBroken(target);
    await shot(['', 'hz-causeway', 'hz-ponds', 'hz-leifeng'][i]);
  }

  // 5) 明信片
  await skipToChoices();
  await sleep(1600);
  const ending = await page.evaluate(() => {
    const el = document.querySelector('.ending');
    return el ? el.textContent.trim() : null;
  });
  check('走到明信片', ending !== null);
  check('明信片记录了四站路线', ending && ['断桥', '苏堤', '三潭印月', '雷峰塔'].every((s) => ending.includes(s)), (ending ?? '').slice(0, 70));
  if (mode === 'real') {
    const pc = await page.evaluate(() => {
      const img = document.querySelector('.postcard img');
      return img ? {src: img.getAttribute('src'), w: img.naturalWidth} : null;
    });
    check('明信片复用雷峰塔背景', pc?.src === '/bg/hz-leifeng.jpg' && pc.w === 2560, JSON.stringify(pc));
  } else {
    check('明信片缺图 → 文字占位', await page.evaluate(() => !!document.querySelector('[data-testid="postcard-placeholder"]')));
  }
  await noBroken('明信片');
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
  if (mode === 'real') await checkRealBg(SCENES[2]);
  await noBroken('B 分支三潭印月');
  await shot('hz-branch-b');

  check('无控制台错误', errors.length === 0, errors.join(' | '));
  await page.close();
}

await run('real');
await run('missing');
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
