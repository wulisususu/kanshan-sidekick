// 构建产物检查（执行计划 F1 / F8）：不得包含官方素材、密钥或本机路径。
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
  for (const [re, label] of SECRET_PATTERNS) if (re.test(text)) problems.push(`${file}: ${label}`);
}

walk(root);
if (problems.length) {
  console.error('构建产物检查未通过：\n' + problems.join('\n'));
  process.exit(1);
}
console.log('构建产物检查通过：无图片素材、无密钥特征、无本机路径。');
