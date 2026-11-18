/**
 * 看山奇旅城市目录：读取、跨字段校验、生成前后端配置。无第三方依赖，node 直接运行。
 * 结构约束见 contracts/qilv/catalog.schema.json（后端测试用 Ajv 按 schema 校验）；这里做 schema 表达不了的一致性检查。
 */
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const DEFAULTS = {
  catalog: join(ROOT, 'contracts/qilv/catalog.json'),
  content: join(ROOT, 'apps/qilv-demo/web/src/content.json'),
  publicDir: join(ROOT, 'apps/qilv-demo/web/public'),
  frontOut: join(ROOT, 'apps/qilv-demo/web/src/catalog/catalog.generated.ts'),
  backOut: join(ROOT, 'backend/src/features/qilv/catalog.generated.ts'),
};

export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

/** 解析 --key value 形式的参数 */
export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
const STATUSES = new Set(['open', 'preview', 'coming-soon']);
const norm = (s) => String(s).trim().toLowerCase();

/**
 * 校验目录与剧情内容的一致性。
 * @returns {{errors: string[], warnings: string[]}}
 */
export function validateCatalog(catalog, content, opts = {}) {
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);

  if (catalog?.version !== 1) err('version 必须为 1');
  const cities = Array.isArray(catalog?.cities) ? catalog.cities : (err('cities 必须是数组'), []);
  const scenes = Array.isArray(catalog?.scenes) ? catalog.scenes : (err('scenes 必须是数组'), []);
  const routes = Array.isArray(catalog?.routes) ? catalog.routes : (err('routes 必须是数组'), []);
  const chapters = Array.isArray(content?.chapters) ? content.chapters : [];
  const contentScenes = content?.scenes && typeof content.scenes === 'object' ? content.scenes : {};

  // ── 城市 ──
  const cityById = new Map();
  const nameOwner = new Map(); // 名称 / 别名 → cityId（解析城市名时不能有歧义）
  for (const c of cities) {
    if (!ID_RE.test(c?.id ?? '')) err(`城市 id 不合法：${JSON.stringify(c?.id)}（小写字母开头，仅 a-z0-9-）`);
    if (cityById.has(c.id)) err(`城市 id 重复：${c.id}`);
    cityById.set(c.id, c);
    if (!c.name) err(`城市 ${c.id} 缺少 name`);
    if (!STATUSES.has(c.status)) err(`城市 ${c.id} 的 status 不合法：${c.status}`);
    for (const label of [c.id, c.name, ...(c.aliases ?? [])]) {
      const k = norm(label);
      const owner = nameOwner.get(k);
      if (owner && owner !== c.id) err(`城市名称 / 别名「${label}」同时属于 ${owner} 与 ${c.id}`);
      nameOwner.set(k, c.id);
    }
    const g = c.geo;
    if (!g || !Number.isFinite(g.lat) || !Number.isFinite(g.lng) || Math.abs(g.lat) > 90 || Math.abs(g.lng) > 180) err(`城市 ${c.id} 的经纬度不合法`);
    const s = c.sandbox;
    if (!s) err(`城市 ${c.id} 缺少 sandbox`);
    else {
      for (const k of ['x', 'y']) if (!(Number.isFinite(s[k]) && s[k] >= 0 && s[k] <= 1)) err(`城市 ${c.id} 的沙盘 ${k} 必须在 0–1：${s[k]}`);
      if (typeof s.landmark !== 'string' || !s.landmark.startsWith('/')) err(`城市 ${c.id} 的 landmark 必须是以 / 开头的站内路径`);
      else if (opts.publicDir && !existsSync(join(opts.publicDir, s.landmark))) warnings.push(`城市 ${c.id} 的地标图未交付（${s.landmark}），界面会显示 ${s.placeholderMotif} 占位图案`);
      if (!s.placeholderMotif) err(`城市 ${c.id} 缺少 placeholderMotif（素材缺失时的占位图案）`);
    }
    if (!Array.isArray(c.chapters)) err(`城市 ${c.id} 的 chapters 必须是数组`);
    if (c.status === 'open' && !(c.chapters?.length > 0)) err(`城市 ${c.id} 是 open，但没有任何章节`);
  }

  // ── 场景 ──
  const sceneById = new Map();
  for (const sc of scenes) {
    if (!ID_RE.test(sc?.id ?? '')) err(`场景 id 不合法：${JSON.stringify(sc?.id)}`);
    if (sceneById.has(sc.id)) err(`场景 id 重复：${sc.id}`);
    sceneById.set(sc.id, sc);
    if (!cityById.has(sc.cityId)) err(`场景 ${sc.id} 引用了不存在的城市 ${sc.cityId}`);
    const kws = Array.isArray(sc.searchKeywords) ? sc.searchKeywords.filter((k) => typeof k === 'string' && k.trim()) : [];
    if (typeof sc.liveNarration !== 'boolean') err(`场景 ${sc.id} 必须显式声明 liveNarration（true / false）`);
    if (sc.liveNarration === true && kws.length === 0) err(`场景 ${sc.id} 支持实时讲解，但 searchKeywords 为空（没有关键词就声明 liveNarration=false）`);
    const local = contentScenes[sc.id];
    if (!local) err(`场景 ${sc.id} 在 content.json 里没有剧情`);
    else if (local.name !== sc.name) err(`场景 ${sc.id} 名称不一致：目录「${sc.name}」/ content.json「${local.name}」`);
  }
  for (const id of Object.keys(contentScenes)) if (!sceneById.has(id)) err(`content.json 的场景 ${id} 没有登记到城市目录`);

  // ── 章节：归属、起点、选项指向、可抵达结束 ──
  const chapterOwner = new Map();
  for (const c of cities) {
    for (const chId of c.chapters ?? []) {
      if (chapterOwner.has(chId)) err(`章节 ${chId} 同时属于 ${chapterOwner.get(chId)} 与 ${c.id}`);
      chapterOwner.set(chId, c.id);
    }
  }
  const chapterById = new Map(chapters.map((ch) => [ch.id, ch]));
  for (const ch of chapters) if (!chapterOwner.has(ch.id)) err(`content.json 的章节 ${ch.id} 没有挂到任何城市`);
  for (const [chId, cityId] of chapterOwner) {
    const ch = chapterById.get(chId);
    const city = cityById.get(cityId);
    if (!ch) {
      err(`城市 ${cityId} 引用了不存在的章节 ${chId}`);
      continue;
    }
    if (ch.city !== city.name) err(`章节 ${chId} 的 city「${ch.city}」与所属城市「${city.name}」不一致`);
    if (!contentScenes[ch.start]) {
      err(`章节 ${chId} 的起点场景 ${ch.start} 不存在`);
      continue;
    }
    if (ch.next && !chapterById.has(ch.next)) err(`章节 ${chId} 的 next 指向不存在的章节 ${ch.next}`);
    // 从起点遍历：所有可达场景都必须属于本城市；必须能走到结束节点（没有 choices 的场景）
    const seen = new Set();
    const queue = [ch.start];
    let reachesEnd = false;
    while (queue.length) {
      const id = queue.shift();
      if (seen.has(id)) continue;
      seen.add(id);
      const sc = contentScenes[id];
      if (!sc) continue;
      const owner = sceneById.get(id)?.cityId;
      if (owner && owner !== cityId) err(`章节 ${chId}（${cityId}）走到了属于 ${owner} 的场景 ${id}`);
      if (!Array.isArray(sc.lines) || sc.lines.length === 0) err(`场景 ${id} 没有台词`);
      const choices = Array.isArray(sc.choices) ? sc.choices : [];
      if (choices.length === 0) reachesEnd = true;
      for (const choice of choices) {
        if (!contentScenes[choice.to]) err(`场景 ${id} 的选项指向不存在的场景 ${choice.to}`);
        else queue.push(choice.to);
      }
    }
    if (!reachesEnd) err(`章节 ${chId} 从起点 ${ch.start} 无法抵达结束节点`);
  }

  // ── 路线 ──
  const pairs = new Set();
  for (const r of routes) {
    if (!cityById.has(r.from)) err(`路线引用了不存在的城市 ${r.from}`);
    if (!cityById.has(r.to)) err(`路线引用了不存在的城市 ${r.to}`);
    if (r.from === r.to) err(`路线起终点相同：${r.from}`);
    if (!(Number.isFinite(r.curve) && Math.abs(r.curve) <= 1)) err(`路线 ${r.from}→${r.to} 的 curve 必须在 -1–1`);
    const key = [r.from, r.to].sort().join('|');
    if (pairs.has(key)) err(`路线重复：${r.from} ↔ ${r.to}`);
    pairs.add(key);
  }

  return {errors, warnings};
}

/** 前端需要的子集：沙盘坐标与展示文案；不含经纬度与检索关键词 */
export const frontView = (catalog) => ({
  version: catalog.version,
  cities: catalog.cities.map((c) => ({id: c.id, name: c.name, aliases: c.aliases, status: c.status, ...c.sandbox, chapters: c.chapters})),
  scenes: catalog.scenes.map((s) => ({id: s.id, cityId: s.cityId, name: s.name, liveNarration: s.liveNarration})),
  routes: catalog.routes,
});

/** 后端需要的子集：经纬度、别名、检索关键词；不含画卷坐标与素材路径 */
export const backView = (catalog) => ({
  version: catalog.version,
  cities: catalog.cities.map((c) => ({id: c.id, name: c.name, aliases: c.aliases, status: c.status, lat: c.geo.lat, lng: c.geo.lng})),
  scenes: catalog.scenes.map((s) => ({id: s.id, cityId: s.cityId, name: s.name, liveNarration: s.liveNarration, searchKeywords: s.searchKeywords})),
});

const HEADER = (src) =>
  `// 自动生成，请勿手改。来源：${src}\n// 修改城市 / 景点请编辑目录后运行：node scripts/qilv/sync-catalog.mjs\n`;

export const renderFront = (catalog, src = 'contracts/qilv/catalog.json') =>
  `${HEADER(src)}import type {CatalogData} from './types';\n\nexport const CATALOG_DATA: CatalogData = ${JSON.stringify(frontView(catalog), null, 2)};\n`;

export const renderBack = (catalog, src = 'contracts/qilv/catalog.json') =>
  `${HEADER(src)}import type { QilvCatalogData } from './catalog.js';\n\nexport const QILV_CATALOG_DATA: QilvCatalogData = ${JSON.stringify(backView(catalog), null, 2)};\n`;
