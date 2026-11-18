#!/usr/bin/env node
/**
 * 由 contracts/qilv/catalog.json 生成前后端的类型安全配置（先校验，校验不过不生成）。
 *   node scripts/qilv/sync-catalog.mjs            生成 / 更新
 *   node scripts/qilv/sync-catalog.mjs --check    只检查生成文件是否过期（CI 用，过期退出码 1）
 * 可选：--catalog --content --front-out --back-out（测试用，把产物写到临时目录）
 */
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, relative} from 'node:path';
import {DEFAULTS, ROOT, parseArgs, readJson, renderBack, renderFront, validateCatalog} from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const catalogPath = args.catalog ?? DEFAULTS.catalog;
const catalog = readJson(catalogPath);
const {errors} = validateCatalog(catalog, readJson(args.content ?? DEFAULTS.content));
if (errors.length) {
  for (const e of errors) console.error(`错误：${e}`);
  console.error('城市目录校验失败，未生成任何文件。先运行 node scripts/qilv/validate-catalog.mjs 查看详情。');
  process.exit(1);
}

const src = relative(ROOT, catalogPath).replace(/\\/g, '/');
const outputs = [
  [args['front-out'] ?? DEFAULTS.frontOut, renderFront(catalog, src)],
  [args['back-out'] ?? DEFAULTS.backOut, renderBack(catalog, src)],
];
const lf = (s) => s.replace(/\r\n/g, '\n');

let stale = 0;
for (const [path, text] of outputs) {
  const current = existsSync(path) ? lf(readFileSync(path, 'utf8')) : null;
  if (current === text) continue;
  if (args.check) {
    console.error(`过期：${relative(ROOT, path)}（运行 node scripts/qilv/sync-catalog.mjs 更新）`);
    stale++;
    continue;
  }
  mkdirSync(dirname(path), {recursive: true});
  writeFileSync(path, text, 'utf8');
  console.log(`已生成：${relative(ROOT, path)}`);
}
if (args.check && stale) process.exit(1);
console.log(args.check ? '生成文件与城市目录一致' : '同步完成');
