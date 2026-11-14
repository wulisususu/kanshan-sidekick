/**
 * 官方刘看山动作素材（F0_DECISIONS D4）：不进入源码仓库；
 * 开发时从本机未入库目录读取，参赛安装包以应用内资源形式集成。
 * 通过 kanshan://asset/<action>.gif 提供给渲染进程，渲染进程拿不到本机路径。
 */
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, net, protocol } from 'electron';
import type { PetAction } from '../shared/pet/animation';

export const ASSET_SCHEME = 'kanshan';

const NAME_PREFIX: Record<PetAction, string> = {
  idle: '待机',
  greeting: '打招呼',
  wander: '晃悠',
  working: '电脑',
  sleepy: '瞌睡',
  celebrate: '运球',
};

export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: ASSET_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

function candidateDirs(): string[] {
  const dirs: string[] = [];
  if (process.env.KANSHAN_ASSETS_DIR) dirs.push(resolve(process.env.KANSHAN_ASSETS_DIR));
  if (app.isPackaged) dirs.push(join(process.resourcesPath, 'kanshan-assets'));
  // 开发：仓库根目录下未入库的素材目录
  dirs.push(resolve(app.getAppPath(), '..', '..', '刘看山素材', '刘看山动态'));
  return dirs;
}

export function resolveAssetFiles(): Partial<Record<PetAction, string>> {
  for (const dir of candidateDirs()) {
    if (!existsSync(dir)) continue;
    let files: string[];
    try {
      files = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.gif'));
    } catch {
      continue;
    }
    const map: Partial<Record<PetAction, string>> = {};
    for (const [action, prefix] of Object.entries(NAME_PREFIX) as [PetAction, string][]) {
      const hit = files.find((f) => f.startsWith(prefix));
      if (hit) map[action] = join(dir, hit);
    }
    if (Object.keys(map).length > 0) return map;
  }
  return {};
}

export function handleAssetProtocol(files: Partial<Record<PetAction, string>>): void {
  protocol.handle(ASSET_SCHEME, (request) => {
    const url = new URL(request.url);
    const match = url.hostname === 'asset' ? /^\/([a-z]+)\.gif$/.exec(url.pathname) : null;
    const action = match?.[1] as PetAction | undefined;
    const file = action ? files[action] : undefined;
    if (!file) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}
