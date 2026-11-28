import { describe, expect, it } from 'vitest';
import { clampStageBounds, clampStageSize, defaultStageBounds, expandedStageBounds, restoreStageBounds, STAGE_MIN } from '../geometry/stage';

const wa1080 = { x: 0, y: 0, width: 1920, height: 1040 };
const inside = (r: { x: number; y: number; width: number; height: number }, wa: typeof wa1080) =>
  r.x >= wa.x && r.y >= wa.y && r.x + r.width <= wa.x + wa.width && r.y + r.height <= wa.y + wa.height;

describe('谢邀·入戏 小岛窗口几何', () => {
  it('默认约 760×520（1080p 工作区），面积约占 1/5~1/4', () => {
    const r = defaultStageBounds(wa1080, null);
    expect(r.width).toBe(760);
    expect(r.height).toBe(520);
    const share = (r.width * r.height) / (wa1080.width * wa1080.height);
    expect(share).toBeGreaterThan(0.18);
    expect(share).toBeLessThan(0.26);
    expect(inside(r, wa1080)).toBe(true);
  });

  it('默认放在桌宠旁边、不压住桌宠，底边和桌宠对齐', () => {
    const pet = { x: 1700, y: 840, width: 160, height: 160 };
    const r = defaultStageBounds(wa1080, pet);
    expect(r.x + r.width).toBeLessThanOrEqual(pet.x);
    expect(r.y + r.height).toBe(pet.y + pet.height);
    const petLeft = { x: 40, y: 840, width: 160, height: 160 };
    const r2 = defaultStageBounds(wa1080, petLeft);
    expect(r2.x).toBeGreaterThanOrEqual(petLeft.x + petLeft.width);
  });

  it('不小于 460×340，不大于工作区', () => {
    expect(clampStageSize({ width: 100, height: 80 }, wa1080)).toEqual(STAGE_MIN);
    expect(clampStageSize({ width: 5000, height: 5000 }, wa1080)).toEqual({ width: 1920, height: 1040 });
    // 工作区本身比最小值还小：以工作区为准
    expect(clampStageSize({ width: 100, height: 80 }, { x: 0, y: 0, width: 400, height: 300 })).toEqual({ width: 400, height: 300 });
  });

  it('记住的几何：换屏后收进工作区；完全跑到屏幕外则回退默认', () => {
    const saved = { x: 1500, y: 800, width: 900, height: 600 };
    const r = restoreStageBounds(saved, wa1080, null);
    expect(r.width).toBe(900);
    expect(inside(r, wa1080)).toBe(true);
    const off = restoreStageBounds({ x: 4000, y: 100, width: 800, height: 500 }, wa1080, null);
    expect(off).toEqual(defaultStageBounds(wa1080, null));
    expect(restoreStageBounds(null, wa1080, null)).toEqual(defaultStageBounds(wa1080, null));
    expect(restoreStageBounds({ x: Number.NaN, y: 0, width: 800, height: 500 }, wa1080, null)).toEqual(defaultStageBounds(wa1080, null));
  });

  it('副屏（负坐标）也能正确收进来', () => {
    const wa = { x: -1280, y: 0, width: 1280, height: 984 };
    const r = clampStageBounds({ x: -2000, y: -50, width: 760, height: 520 }, wa);
    expect(inside(r, wa)).toBe(true);
  });

  it('展开大窗：工作区约 86%，居中', () => {
    const r = expandedStageBounds(wa1080);
    expect(r.width).toBe(Math.round(1920 * 0.86));
    expect(Math.abs(r.x + r.width / 2 - 960)).toBeLessThanOrEqual(1);
    expect(inside(r, wa1080)).toBe(true);
  });
});
