/**
 * 桌宠动作素材（F0_DECISIONS D4）。
 * - classic：官方刘看山动作 GIF，不进入源码仓库；开发时从本机未入库目录读取，参赛安装包以应用内资源形式集成。
 * - aurora：极光套装（assets/aurora，由用户提供的关键帧整理而成，验收中），动画 WebP，带完整透明通道。
 * 通过 kanshan://asset/<套装>/<动作> 提供给渲染进程，渲染进程拿不到本机路径。
 * - stage：「谢邀·入戏」水彩小岛用的看山序列帧（xieyao-stage 的 `npm run kanshan` 从官方素材转出，同样不进仓库），
 *   通过 kanshan://stage/<文件名> 提供；只放行白名单形状的文件名，缺素材时小岛自己画占位轮廓。
 */
import { existsSync, readdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, net, protocol } from 'electron';
import { PET_ACTIONS } from '../shared/pet/animation';
import { OUTFITS, parseAssetPath, type Outfit } from '../shared/pet/outfit';
import { ASSET_MIME, isStageAssetName, matchAssetFiles, type AssetFiles } from './asset-match';

export const ASSET_SCHEME = 'kanshan';

export type AssetSets = Record<Outfit, AssetFiles>;

export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: ASSET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ]);
}

function candidateDirs(outfit: Outfit): string[] {
  const dirs: string[] = [];
  const root = resolve(app.getAppPath(), '..', '..');
  if (outfit === 'classic') {
    if (process.env.KANSHAN_ASSETS_DIR) dirs.push(resolve(process.env.KANSHAN_ASSETS_DIR));
    if (app.isPackaged) dirs.push(join(process.resourcesPath, 'kanshan-assets'));
    dirs.push(join(root, '刘看山素材', '刘看山动态'));
    // 与 xieyao-stage 的 tools/extract-kanshan.mjs 对齐：素材包解压在 release/materials/ 下时也能直接找到
    dirs.push(join(root, 'release', 'materials', '刘看山素材', '刘看山动态'));
  } else {
    if (process.env.KANSHAN_AURORA_DIR) dirs.push(resolve(process.env.KANSHAN_AURORA_DIR));
    if (app.isPackaged) dirs.push(join(process.resourcesPath, 'kanshan-aurora'));
    dirs.push(join(root, 'assets', 'aurora'));
  }
  return dirs;
}

function resolveOutfit(outfit: Outfit): AssetFiles {
  for (const dir of candidateDirs(outfit)) {
    if (!existsSync(dir)) continue;
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    const map = matchAssetFiles(dir, files);
    if (Object.keys(map).length > 0) return map;
  }
  return {};
}

export function resolveAssetSets(): AssetSets {
  return { classic: resolveOutfit('classic'), aurora: resolveOutfit('aurora') };
}

/** 6 个动作齐全的套装才算可用。 */
export function completeOutfits(sets: AssetSets): Outfit[] {
  return OUTFITS.filter((o) => PET_ACTIONS.every((a) => sets[o][a]));
}

/** 小岛序列帧目录：环境变量 → 安装包资源 → 开发时仓库里 xieyao-stage 转出的 public/kanshan。 */
export function resolveStageDir(): string | null {
  const root = resolve(app.getAppPath(), '..', '..');
  const dirs = [
    ...(process.env.KANSHAN_STAGE_DIR ? [resolve(process.env.KANSHAN_STAGE_DIR)] : []),
    ...(app.isPackaged ? [join(process.resourcesPath, 'kanshan-stage')] : []),
    join(app.getAppPath(), 'resources', 'kanshan-stage'),
    join(root, 'apps', 'xieyao-stage', 'public', 'kanshan'),
  ];
  return dirs.find((d) => existsSync(join(d, 'sheets.json'))) ?? null;
}


export function handleAssetProtocol(sets: AssetSets, stageDir: string | null = resolveStageDir()): void {
  protocol.handle(ASSET_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.hostname === 'stage') {
      const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
      if (!stageDir || !isStageAssetName(name)) return new Response('not found', { status: 404 });
      const file = join(stageDir, name);
      if (!existsSync(file)) return new Response('not found', { status: 404 });
      const res = await net.fetch(pathToFileURL(file).toString());
      const type = name.endsWith('.json') ? 'application/json' : 'image/png';
      return new Response(res.body, { status: res.status, headers: { 'content-type': type, 'access-control-allow-origin': '*' } });
    }
    const hit = parseAssetPath(url.hostname, url.pathname, PET_ACTIONS);
    const file = hit ? sets[hit.outfit][hit.action] : undefined;
    if (!file) return new Response('not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const type = ASSET_MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
    // 页面从 file:// 加载，fetch kanshan:// 属于跨源；没有这个头时命中图解码一直失败、退回方框命中区。
    // 只有本应用窗口能请求 kanshan: 协议，返回的只是动作图片。
    return new Response(res.body, { status: res.status, headers: { 'content-type': type, 'access-control-allow-origin': '*' } });
  });
}
