#!/usr/bin/env node
/**
 * 跨平台大小写重名检查（随 `npm run typecheck` 一起跑）。
 *
 * Windows / macOS 默认文件系统不区分大小写：同一目录里的 `markdown.ts` 和 `Markdown.tsx`，
 * 在 Linux 上是两个模块，在 Windows 上 `import '../lib/Markdown'` 会被 tsc 和 Vite/Rolldown 解析到 `markdown.ts`，
 * 直接构建失败（2026-11-29 Windows 真机验收拦下的 P0）。这里在 Linux 上提前拦住：
 *   1. 同一目录下忽略大小写后同名的文件 / 目录；
 *   2. 同一目录下去掉模块扩展名（.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts/.d.ts）后忽略大小写同名的模块文件；
 *   3. 模块文件与目录忽略大小写同名但大小写不同（`./foo` 会在两者间摇摆）。
 *
 * 用法：node scripts/check-case-collisions.mjs [目录 ...]（默认检查桌面端 src / tests / scripts 和被打包进来的 xieyao-stage/src）。
 */
import { readdirSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const desk = resolve(here, '..');
const roots = process.argv.length > 2 ? process.argv.slice(2).map((p) => resolve(p)) : ['src', 'tests', 'scripts', '../xieyao-stage/src'].map((p) => resolve(desk, p));
const SKIP = new Set(['node_modules', 'out', 'dist', '.git', 'test-results']);
const MODULE_EXT = /(\.d\.ts|\.d\.mts|\.d\.cts|\.tsx|\.ts|\.jsx|\.js|\.mjs|\.cjs|\.mts|\.cts)$/i;

const problems = [];

function check(dir) {
  const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => !SKIP.has(e.name));
  const byName = new Map();
  const byStem = new Map();
  for (const e of entries) {
    const lower = e.name.toLowerCase();
    (byName.get(lower) ?? byName.set(lower, []).get(lower)).push(e.name);
    const isModule = e.isFile() && MODULE_EXT.test(e.name);
    if (isModule || e.isDirectory()) {
      const stem = (isModule ? e.name.replace(MODULE_EXT, '') : e.name).toLowerCase();
      (byStem.get(stem) ?? byStem.set(stem, []).get(stem)).push({ name: e.name, dir: e.isDirectory(), stem: isModule ? e.name.replace(MODULE_EXT, '') : e.name });
    }
  }
  for (const names of byName.values()) {
    if (names.length > 1) problems.push(`${relative(desk, dir) || '.'}: 忽略大小写后同名 → ${names.join(' / ')}`);
  }
  for (const group of byStem.values()) {
    if (group.length < 2) continue;
    const files = group.filter((g) => !g.dir);
    const caseDiffers = new Set(group.map((g) => g.stem)).size > 1;
    // 两个模块文件同名（哪怕大小写一样，如 foo.ts + foo.tsx）就有歧义；目录 + 文件只在大小写不同时才算问题。
    if (files.length > 1 || caseDiffers) {
      const names = group.map((g) => (g.dir ? `${g.name}/` : g.name));
      if (!problems.some((p) => names.every((n) => p.includes(n.replace(/\/$/, ''))))) problems.push(`${relative(desk, dir) || '.'}: 去掉扩展名后忽略大小写同名，import 解析会在不同系统上不一致 → ${names.join(' / ')}`);
    }
  }
  for (const e of entries) if (e.isDirectory()) check(join(dir, e.name));
}

for (const root of roots) if (existsSync(root)) check(root);

if (problems.length) {
  console.error('跨平台大小写重名检查失败（Windows / macOS 文件系统不区分大小写）：');
  for (const p of problems) console.error(`  - ${p}`);
  console.error('请把其中一个文件改成与其他文件彻底错开的名字（例如 markdown.ts + MarkdownView.tsx），并同步更新 import。');
  process.exit(1);
}
console.log(`跨平台大小写重名检查通过（${roots.filter((r) => existsSync(r)).map((r) => relative(desk, r) || '.').join('、')}）。`);
