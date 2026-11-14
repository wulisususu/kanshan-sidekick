/**
 * Alpha 命中图（INTERACTION_MAP 第 2 节、16 T1/T2）。纯函数，便于单元测试。
 * 每个动作取全部帧的并集，外扩 8px；换帧不重算，只在动作切换时替换。
 */
export interface HitMask {
  width: number;
  height: number;
  bits: Uint8Array; // 1 = 命中
}

export const ALPHA_THRESHOLD = 0.5;
export const DILATE_PX = 8;

export function maskFromAlpha(rgba: Uint8ClampedArray, width: number, height: number, threshold = ALPHA_THRESHOLD): HitMask {
  const bits = new Uint8Array(width * height);
  const limit = Math.round(threshold * 255);
  for (let i = 0; i < width * height; i++) bits[i] = rgba[i * 4 + 3] >= limit ? 1 : 0;
  return { width, height, bits };
}

export function unionMasks(masks: HitMask[]): HitMask | null {
  if (masks.length === 0) return null;
  const { width, height } = masks[0];
  const bits = new Uint8Array(width * height);
  for (const m of masks) {
    if (m.width !== width || m.height !== height) continue;
    for (let i = 0; i < bits.length; i++) if (m.bits[i]) bits[i] = 1;
  }
  return { width, height, bits };
}

/** 方形结构元素的两次一维膨胀（先横后纵），O(w·h·r)。 */
export function dilate(mask: HitMask, r = DILATE_PX): HitMask {
  const { width: w, height: h } = mask;
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask.bits[y * w + x]) continue;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let xx = x0; xx <= x1; xx++) tmp[y * w + xx] = 1;
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!tmp[y * w + x]) continue;
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      for (let yy = y0; yy <= y1; yy++) out[yy * w + x] = 1;
    }
  }
  return { width: w, height: h, bits: out };
}

export function hit(mask: HitMask | null, x: number, y: number): boolean {
  if (!mask) return false;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= mask.width || iy >= mask.height) return false;
  return mask.bits[iy * mask.width + ix] === 1;
}

/** 素材缺失时的占位命中区：中间的圆角矩形。 */
export function boxMask(size: number, inset = 26): HitMask {
  const bits = new Uint8Array(size * size);
  for (let y = inset; y < size - 4; y++) for (let x = inset; x < size - inset; x++) bits[y * size + x] = 1;
  return { width: size, height: size, bits };
}
