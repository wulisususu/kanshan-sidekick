/** 按动作名前缀在素材目录里挑文件（纯函数，便于测试）。 */
import { extname, join } from 'node:path';
import { PET_ACTIONS, type PetAction } from '../shared/pet/animation';

export const NAME_PREFIX: Record<PetAction, string> = {
  idle: '待机',
  greeting: '打招呼',
  wander: '晃悠',
  working: '电脑',
  sleepy: '瞌睡',
  celebrate: '运球',
};

export const ASSET_MIME: Record<string, string> = { '.gif': 'image/gif', '.webp': 'image/webp' };

export type AssetFiles = Partial<Record<PetAction, string>>;

/** 同一动作有多个文件时优先 WebP（完整透明通道，边缘干净），其次 GIF；同类按文件名排序。 */
export function matchAssetFiles(dir: string, files: string[]): AssetFiles {
  const ext = (f: string) => extname(f).toLowerCase();
  const usable = files.filter((f) => ASSET_MIME[ext(f)]);
  const rank = (f: string) => (ext(f) === '.webp' ? 0 : 1);
  const map: AssetFiles = {};
  for (const action of PET_ACTIONS) {
    const hits = usable.filter((f) => f.startsWith(NAME_PREFIX[action])).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    if (hits[0]) map[action] = join(dir, hits[0]);
  }
  return map;
}

/** kanshan://stage/<name>：只接受「小写字母数字短横线 + .png/.json」的单层文件名，杜绝路径穿越。 */
export function isStageAssetName(name: string): boolean {
  return /^[a-z0-9-]{1,40}\.(png|json)$/.test(name);
}
