// 校验 F2-4 的角色落地配置：petPlacement → CSS 变量 → 计算样式，确实生效
import puppeteer from 'puppeteer-core';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  defaultViewport: {width: 1600, height: 960},
});
const page = await browser.newPage();
const fails = [];
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) fails.push(name);
};

// 读取 .pet 的计算样式与 ::after 伪元素（脚下阴影）
const petInfo = () =>
  page.evaluate(() => {
    const el = document.querySelector('.pet');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const af = getComputedStyle(el, '::after');
    const r = el.getBoundingClientRect();
    const stage = document.querySelector('.stage').getBoundingClientRect();
    return {
      cls: el.className,
      bottom: cs.bottom,
      width: cs.width,
      // 素材缺失时 img 被中性占位替换，此时抖动动画自然不存在
      imgAnimation: (() => {
        const img = el.querySelector('img');
        return img ? getComputedStyle(img).animationName : 'none';
      })(),
      shadow: {content: af.content, width: af.width, height: af.height, opacity: af.opacity, bg: af.backgroundImage.slice(0, 30)},
      relX: ((r.left + r.width / 2 - stage.left) / stage.width).toFixed(3),
      relBottom: ((stage.bottom - r.bottom) / stage.height).toFixed(3),
    };
  });

const skipToChoices = async () => {
  for (let i = 0; i < 30; i++) {
    const s = await page.evaluate(() => ({c: !!document.querySelector('.choices'), e: !!document.querySelector('.ending'), sp: !!document.querySelector('.bubble .caret')}));
    if (s.c || s.e) return;
    if (s.sp) await page.evaluate(() => [...document.querySelectorAll('.bubble .link')].find((b) => b.textContent.includes('跳过这句'))?.click());
    await sleep(600);
  }
};
const go = (text) => page.evaluate((t) => [...document.querySelectorAll('.go')].find((b) => b.textContent.includes(t)).click(), text);

await page.goto('http://127.0.0.1:5180/', {waitUntil: 'networkidle0'});
await sleep(700);
// F3 起入口是旅行沙盘：先走进南京
await page.evaluate(() => document.querySelector('[data-city="nanjing"]')?.click());
await sleep(1400);
await page.evaluate(() => [...document.querySelectorAll('.chapter-card')].find((b) => b.textContent.includes('秦淮')).click());
await sleep(1500);

// ── 夫子庙：无 petPlacement，应走 CSS 默认值 ──
const gate = await petInfo();
check('默认场景存在角色层', gate !== null, gate ? `bottom=${gate.bottom} width=${gate.width}` : '');
check('说话抖动动画已移除', gate && gate.imgAnimation === 'none', `animation-name=${gate?.imgAnimation}`);
check('默认场景有脚下阴影伪元素', gate && gate.shadow.content !== 'none' && parseFloat(gate.shadow.opacity) > 0, `opacity=${gate?.shadow.opacity} size=${gate?.shadow.width}x${gate?.shadow.height}`);
const defaultBottom = gate?.bottom;
const defaultWidth = gate?.width;

// ── 秦淮河畔 qh-bank：bottom 2% / inset 6% / shadowOpacity 0.6 ──
await skipToChoices();
await go('古街');
await sleep(5200);
await skipToChoices();
await go('河边');
await sleep(5500);
const bank = await petInfo();
check('qh-bank 应用了 petPlacement.bottom（与默认不同）', bank && bank.bottom !== defaultBottom, `${defaultBottom} → ${bank?.bottom}`);
check('qh-bank 阴影透明度为 0.6', bank && Math.abs(parseFloat(bank.shadow.opacity) - 0.6) < 0.01, `opacity=${bank?.shadow.opacity}`);
check('qh-bank 角色在画面左侧', bank && parseFloat(bank.relX) < 0.5, `relX=${bank?.relX}`);

// ── 夜游画舫 qh-boat：width 19cqw / shadowWidth 40% / shadowOpacity 0.45 ──
await skipToChoices();
await go('画舫');
await sleep(5500);
const boat = await petInfo();
check('qh-boat 应用了 petPlacement.width（19cqw，窄于默认 21cqw）', boat && parseFloat(boat.width) < parseFloat(defaultWidth), `${defaultWidth} → ${boat?.width}`);
check('qh-boat 阴影透明度为 0.45', boat && Math.abs(parseFloat(boat.shadow.opacity) - 0.45) < 0.01, `opacity=${boat?.shadow.opacity}`);
check('qh-boat 角色抬高到船板上（比默认更靠上）', boat && parseFloat(boat.relBottom) > parseFloat((await (async () => gate.relBottom)())), `默认 relBottom=${gate?.relBottom} → ${boat?.relBottom}`);
check('qh-boat 角色在画面右侧', boat && parseFloat(boat.relX) > 0.5, `relX=${boat?.relX}`);

// ── D7：舞台上 pet GIF 缺失时也必须有可见的中性占位 ──
const stagePh = await page.evaluate(() => {
  const el = document.querySelector('.pet [data-pet-placeholder="true"]');
  if (!el) return null;
  const body = el.querySelector('[data-part="body"]');
  const r = body?.getBoundingClientRect();
  const cs = body ? getComputedStyle(body) : null;
  return {
    hasBody: !!body,
    w: Math.round(r?.width ?? 0),
    h: Math.round(r?.height ?? 0),
    opacity: cs?.opacity,
    display: cs?.display,
    label: el.textContent.trim(),
  };
});
check('舞台 pet 缺失 → 渲染中性占位角色', stagePh !== null);
check('占位有可见的角色本体（不是只剩阴影）', stagePh && stagePh.hasBody && stagePh.w > 10 && stagePh.h > 10, stagePh ? `${stagePh.w}x${stagePh.h}px opacity=${stagePh.opacity}` : '');
check('占位与正式素材明确区分', stagePh && stagePh.label.includes('临时占位'), stagePh?.label);

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(', ')}` : '\nALL PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
