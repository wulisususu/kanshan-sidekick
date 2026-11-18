#!/usr/bin/env node
/**
 * 校验城市目录与剧情内容的一致性。
 *   node scripts/qilv/validate-catalog.mjs [--catalog <path>] [--content <path>] [--public <dir>]
 * 有错误退出码 1；素材未交付只给警告（界面有降级占位）。
 */
import {DEFAULTS, parseArgs, readJson, validateCatalog} from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const catalogPath = args.catalog ?? DEFAULTS.catalog;
const contentPath = args.content ?? DEFAULTS.content;
const {errors, warnings} = validateCatalog(readJson(catalogPath), readJson(contentPath), {publicDir: args.public ?? DEFAULTS.publicDir});
for (const w of warnings) console.warn(`警告：${w}`);
if (errors.length) {
  for (const e of errors) console.error(`错误：${e}`);
  console.error(`城市目录校验失败：${errors.length} 个错误（${catalogPath}）`);
  process.exit(1);
}
console.log(`城市目录校验通过（${catalogPath}）${warnings.length ? `，${warnings.length} 个警告` : ''}`);
