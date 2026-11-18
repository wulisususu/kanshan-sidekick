// 诊断：页面加载时哪些请求一直没结束（容器内 E2E 导航超时排查用）
import puppeteer from 'puppeteer-core';

const b = await puppeteer.launch({executablePath: process.env.CHROME_PATH, headless: true, args: ['--mute-audio']});
const pg = await b.newPage();
const pending = new Map();
pg.on('request', (r) => pending.set(r.url(), Date.now()));
pg.on('requestfinished', (r) => pending.delete(r.url()));
pg.on('requestfailed', (r) => {
  console.log('failed', r.url(), r.failure()?.errorText);
  pending.delete(r.url());
});
const t0 = Date.now();
await pg.goto(process.argv[2] ?? 'http://127.0.0.1:5180/', {waitUntil: 'networkidle0', timeout: 25000}).then(
  () => console.log('networkidle0 after', Date.now() - t0, 'ms'),
  (e) => console.log('goto', e.message),
);
console.log('pending', [...pending.entries()].map(([u, t]) => `${u} (${Date.now() - t}ms)`));
await b.close();
