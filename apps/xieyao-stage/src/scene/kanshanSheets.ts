/**
 * 刘看山序列帧的共享加载器：广场立牌（kanshan.ts）和运动副岛纸偶（kanshanPuppet.ts）共用同一份纹理。
 *
 * 素材不进仓库：`npm run kanshan` 从本地官方素材转出 public/kanshan/（已 gitignore）。
 * 缺素材时给一张占位轮廓图（身体 + 两条腿画在和官方素材相同的位置，纸偶照样能动）。
 */
import * as THREE from 'three';
import { host } from '../host';

export interface SheetMeta { file: string; cols: number; rows: number; frames: number; fps: number }
export interface Sheet { tex: THREE.Texture; meta: SheetMeta }

/** 官方 GIF 的原始画幅（像素）。纸偶部件的窗口、关节都按这个坐标系写 */
export const FRAME_PX = 320;

let placeholder: Sheet | null = null;
export function placeholderSheet(): Sheet {
  if (placeholder) return placeholder;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const c = cv.getContext('2d')!;
  const k = 256 / FRAME_PX;
  c.scale(k, k);
  c.lineWidth = 9;
  c.strokeStyle = '#2B2233';
  c.fillStyle = '#FFF5E2';
  c.beginPath();
  c.ellipse(165, 165, 72, 95, 0, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  c.fillStyle = '#2B2233';
  c.beginPath(); c.arc(228, 96, 18, 0, Math.PI * 2); c.fill();
  c.beginPath(); c.arc(170, 118, 6, 0, Math.PI * 2); c.fill();
  // 两条腿：和官方素材同位置（后腿 126–154，前腿 174–211，髋线 ≈ 258）
  c.fillRect(132, 252, 19, 58);
  c.fillRect(175, 252, 17, 50);
  c.fillRect(175, 294, 36, 14);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  placeholder = { tex, meta: { file: '', cols: 1, rows: 1, frames: 1, fps: 1 } };
  return placeholder;
}

let pending: Promise<Map<string, Sheet>> | null = null;
/** 读取 public/kanshan/sheets.json 与各张精灵图（只加载一次）。没有素材时返回空表。 */
export function loadSheets(base = host.assetBase ?? 'kanshan/'): Promise<Map<string, Sheet>> {
  if (pending) return pending;
  pending = (async () => {
    const out = new Map<string, Sheet>();
    try {
      const res = await fetch(base + 'sheets.json');
      if (!res.ok) return out;
      const list = (await res.json()) as Record<string, SheetMeta>;
      const loader = new THREE.TextureLoader();
      await Promise.all(Object.entries(list).map(async ([name, meta]) => {
        const tex = await loader.loadAsync(base + meta.file);
        tex.colorSpace = THREE.NoColorSpace;
        tex.magFilter = THREE.LinearFilter;
        out.set(name, { tex, meta });
      }));
    } catch {
      /* 没素材：保持占位 */
    }
    return out;
  })();
  return pending;
}
