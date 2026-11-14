/** 在渲染进程解码 GIF 全部帧并生成命中图缓存（内存缓存，按动作）。 */
import { boxMask, dilate, maskFromAlpha, unionMasks, type HitMask } from '../../../shared/pet/hitmap';
import { PET_ACTIONS, type PetAction } from '../../../shared/pet/animation';
import { assetUrl } from '../design-system/PetStill';

export const BOX = 160;
const cache = new Map<PetAction, HitMask>();

declare class ImageDecoder {
  constructor(init: { data: ArrayBuffer; type: string });
  readonly tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
  decode(opts: { frameIndex: number }): Promise<{ image: VideoFrame }>;
  close(): void;
}

async function decodeUnion(action: PetAction): Promise<HitMask | null> {
  const res = await fetch(assetUrl(action));
  if (!res.ok) return null;
  const data = await res.arrayBuffer();
  const canvas = new OffscreenCanvas(BOX, BOX);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const masks: HitMask[] = [];
  if (typeof ImageDecoder !== 'undefined') {
    const dec = new ImageDecoder({ data, type: 'image/gif' });
    await dec.tracks.ready;
    const frames = dec.tracks.selectedTrack?.frameCount ?? 1;
    // 帧太多时抽样，控制首屏耗时
    const step = Math.max(1, Math.floor(frames / 24));
    for (let i = 0; i < frames; i += step) {
      const { image } = await dec.decode({ frameIndex: i });
      ctx.clearRect(0, 0, BOX, BOX);
      ctx.drawImage(image, 0, 0, BOX, BOX);
      image.close();
      masks.push(maskFromAlpha(ctx.getImageData(0, 0, BOX, BOX).data, BOX, BOX));
    }
    dec.close();
  } else {
    const bmp = await createImageBitmap(new Blob([data]));
    ctx.drawImage(bmp, 0, 0, BOX, BOX);
    masks.push(maskFromAlpha(ctx.getImageData(0, 0, BOX, BOX).data, BOX, BOX));
  }
  const u = unionMasks(masks);
  return u ? dilate(u) : null;
}

export async function loadHitMaps(onReady: (action: PetAction, mask: HitMask) => void): Promise<void> {
  for (const action of PET_ACTIONS) {
    if (cache.has(action)) {
      onReady(action, cache.get(action)!);
      continue;
    }
    let mask: HitMask | null = null;
    try {
      mask = await decodeUnion(action);
    } catch {
      mask = null;
    }
    const m = mask ?? boxMask(BOX);
    cache.set(action, m);
    onReady(action, m);
  }
}

export const fallbackMask = (): HitMask => boxMask(BOX);
