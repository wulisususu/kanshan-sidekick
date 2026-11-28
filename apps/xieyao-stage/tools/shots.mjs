// 截图回归：无头 Chrome + SwiftShader（软件 WebGL），每种天气一张，时间冻结在同一刻。
// 前提：npm run dev 已在 5190 端口。用法：npm run shots [-- 宽 高]
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';

const [w = 1440, h = 900] = process.argv.slice(2).map(Number);
const chrome = process.env.CHROME_PATH ?? 'google-chrome';
mkdirSync('shots', { recursive: true });
for (const weather of ['drizzle', 'storm', 'dusk', 'night']) {
  const out = `shots/${weather}-${w}x${h}.png`;
  execFileSync(chrome, ['--headless=new', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--hide-scrollbars', `--window-size=${w},${h}`, '--virtual-time-budget=9000', `--screenshot=${out}`,
    `http://127.0.0.1:5190/?w=${weather}&freeze=3.2`], { stdio: 'ignore', timeout: 120000 });
  console.log(out, statSync(out).size);
}
