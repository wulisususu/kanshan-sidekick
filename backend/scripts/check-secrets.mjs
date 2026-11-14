#!/usr/bin/env node
/**
 * 提交前检查：仓库中被 git 跟踪（或待提交）的文件里不能出现疑似密钥。
 * 用法：npm run check:secrets（在 backend/ 下执行，扫描整个仓库）。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && !/\.(png|jpe?g|gif|pdf|docx|zip|ico|woff2?)$/i.test(f) && !f.endsWith('package-lock.json'));

const patterns = [
  { name: 'OpenAI/DeepSeek 风格密钥', re: /\bsk-[A-Za-z0-9]{24,}\b/ },
  { name: '环境变量中的明文密钥', re: /^(?:ZHIHU_ACCESS_SECRET|DEEPSEEK_API_KEY)[ \t]*=[ \t]*(?!<|your|changeme|#)[^\s#]{12,}/m },
  { name: 'Bearer 明文 token', re: /Bearer\s+[A-Za-z0-9._-]{32,}/ },
];

const hits = [];
for (const f of files) {
  let text;
  try {
    text = readFileSync(resolve(root, f), 'utf8');
  } catch {
    continue;
  }
  for (const p of patterns) if (p.re.test(text)) hits.push(`${f}: ${p.name}`);
}

if (hits.length) {
  console.error('发现疑似密钥，请移除后再提交：\n' + hits.map((h) => `  - ${h}`).join('\n'));
  process.exit(1);
}
console.log(`已检查 ${files.length} 个文件，未发现疑似密钥。`);
