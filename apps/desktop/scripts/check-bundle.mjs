// 检查构建产物中的业务样例、演示入口、素材、密钥和本机路径。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../out', import.meta.url));
const problems = [];
const SECRET_PATTERNS = [
  [/sk-[A-Za-z0-9]{20,}/, '疑似 API Key'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, '私钥'],
  [/(access[_-]?secret|deepseek[_-]?key|oauth[_-]?token)\s*[:=]\s*['"][^'"]{8,}/i, '疑似硬编码密钥'],
  [/\/home\/[a-z]+\/|C:\\\\Users\\\\/, '本机路径'],
];
const DEMO_PATTERNS = [
  [/示例答主|示例条目|示意剧本|示意账号|示意收藏/, '内置演示内容'],
  [/MockApiClient|KANSHAN_MOCK_SCENARIO|KANSHAN_ALLOW_SCENARIOS/, '内置演示入口'],
];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else check(p);
  }
}

function check(file) {
  const ext = extname(file).toLowerCase();
  if (['.gif', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) problems.push(`${file}: 产物中出现图片素材`);
  if (!['.js', '.cjs', '.mjs', '.html', '.css', '.json'].includes(ext)) return;
  const text = readFileSync(file, 'utf8');
  for (const [re, label] of [...SECRET_PATTERNS, ...DEMO_PATTERNS]) if (re.test(text)) problems.push(`${file}: ${label}`);
}

walk(root);
// 面板 CSP 必须允许知乎图片 CDN，否则看山报缩略图在构建产物里全部加载失败（回归检查）。
const panelHtml = readFileSync(join(root, 'renderer', 'panel.html'), 'utf8');
const imgSrc = /img-src ([^;"]+)/.exec(panelHtml)?.[1] ?? '';
if (!imgSrc.split(/\s+/).includes('https://*.zhimg.com')) problems.push('panel.html: CSP img-src 没有允许 https://*.zhimg.com，看山报缩略图会被拦截');
if (/img-src[^;"]*(?:\s|^)(?:https:|\*)(?:\s|;|$)/.test(panelHtml)) problems.push('panel.html: CSP img-src 不能放开所有 https 图片');
if (problems.length) {
  console.error('构建产物检查未通过：\n' + problems.join('\n'));
  process.exit(1);
}
console.log('构建产物检查通过（演示内容、素材、密钥和本机路径）。');
