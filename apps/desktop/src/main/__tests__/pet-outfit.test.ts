import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchAssetFiles, NAME_PREFIX, isStageAssetName } from '../asset-match';
import { PET_ACTIONS } from '../../shared/pet/animation';
import { assetUrl, effectiveOutfit, parseAssetPath } from '../../shared/pet/outfit';

describe('套装选择', () => {
  it('选中的套装可用就用它，缺素材退回经典，两套都没有返回 null', () => {
    expect(effectiveOutfit('aurora', ['classic', 'aurora'])).toBe('aurora');
    expect(effectiveOutfit('aurora', ['classic'])).toBe('classic');
    expect(effectiveOutfit('classic', ['aurora'])).toBe('aurora');
    expect(effectiveOutfit('classic', [])).toBeNull();
  });

  it('素材地址只认 asset/<套装>/<动作>，不接受路径穿越或未知值', () => {
    const u = new URL(assetUrl('sleepy', 'aurora'));
    expect(parseAssetPath(u.hostname, u.pathname, PET_ACTIONS)).toEqual({ outfit: 'aurora', action: 'sleepy' });
    for (const bad of ['kanshan://asset/sleepy.gif', 'kanshan://asset/winter/idle', 'kanshan://asset/aurora/dance', 'kanshan://asset/aurora/../idle', 'kanshan://other/aurora/idle']) {
      const b = new URL(bad);
      expect(parseAssetPath(b.hostname, b.pathname, PET_ACTIONS)).toBeNull();
    }
  });
});

describe('素材目录匹配', () => {
  it('按动作前缀匹配，同一动作 WebP 优先于 GIF，忽略其他文件', () => {
    const files = ['待机_5秒.gif', '待机_极光.webp', '打招呼.gif', '.DS_Store', '电脑.png', '运球_极光.webp', 'README.md'];
    const m = matchAssetFiles('/x', files);
    expect(m.idle).toBe(join('/x', '待机_极光.webp'));
    expect(m.greeting).toBe(join('/x', '打招呼.gif'));
    expect(m.working).toBeUndefined();
    expect(m.celebrate).toBe(join('/x', '运球_极光.webp'));
  });
});

/** 解析动画 WebP 的 VP8X 头：画布尺寸、是否带透明和动画标记，以及 ANMF 帧数。 */
function webpInfo(buf: Buffer) {
  expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
  expect(buf.toString('ascii', 8, 12)).toBe('WEBP');
  let off = 12;
  let width = 0, height = 0, alpha = false, animated = false, frames = 0, loop = -1, ms = 0;
  while (off + 8 <= buf.length) {
    const tag = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (tag === 'VP8X') {
      const flags = buf[body];
      alpha = (flags & 0x10) !== 0;
      animated = (flags & 0x02) !== 0;
      width = 1 + buf.readUIntLE(body + 4, 3);
      height = 1 + buf.readUIntLE(body + 7, 3);
    } else if (tag === 'ANIM') {
      loop = buf.readUInt16LE(body + 4);
    } else if (tag === 'ANMF') {
      frames++;
      ms += buf.readUIntLE(body + 12, 3);
    }
    off = body + size + (size & 1);
  }
  return { width, height, alpha, animated, frames, loop, ms };
}

describe('仓库里的极光套装素材', () => {
  const dir = resolve(__dirname, '../../../../../assets/aurora');
  const files = matchAssetFiles(dir, readdirSync(dir));

  it('6 个动作齐全，都是 320×320、带透明、无限循环的动画 WebP', () => {
    for (const action of PET_ACTIONS) {
      const f = files[action];
      expect(f, `${NAME_PREFIX[action]} 缺失`).toBeDefined();
      const info = webpInfo(readFileSync(f!));
      expect(info).toMatchObject({ width: 320, height: 320, alpha: true, animated: true, loop: 0 });
      // 20fps、至少 3 秒；编码器会把连续相同的停顿帧合并，所以按不同画面数检查（原草稿只有 8 张关键帧）
      expect(info.ms, action).toBeGreaterThanOrEqual(3000);
      expect(info.frames, action).toBeGreaterThanOrEqual(40);
    }
  });
});

describe('小岛序列帧协议 kanshan://stage/', () => {
  it('只放行单层的 .png / .json 文件名，拒绝路径穿越与其他扩展名', () => {
    expect(isStageAssetName('sheets.json')).toBe(true);
    expect(isStageAssetName('idle.png')).toBe(true);
    expect(isStageAssetName('sway-2.png')).toBe(true);
    for (const bad of ['../prefs.json', '..\\secret.png', 'a/b.png', 'idle.gif', 'IDLE.PNG', '', 'x'.repeat(41) + '.png', 'idle.png?x=1', '%2e%2e/a.png']) {
      expect(isStageAssetName(bad)).toBe(false);
    }
  });
});
