import { describe, expect, it } from 'vitest';
import { createFx, onKickFx, onMissFx, snowCounts, updateFx } from '../effects';
import type { Ball } from '../../../../shared/game/juggle';

const ball: Ball = { x: 300, y: 300, vx: 0, vy: 0, r: 15, angle: 0, spin: 0 };
const arena = { width: 1200, height: 800 };
const look = { decor: true, winter: true };
const rng = () => 0.5;

describe('颠球画面反馈（评审反馈：普通踢球效果太短，雪粒只在里程碑出现）', () => {
  it('每一脚都有挤压、两圈光环和雪粒；里程碑再加大光环、更多雪粒和一阵风雪', () => {
    const fx = createFx();
    onKickFx(fx, ball, false, rng);
    expect(fx.squash.k).toBe(1);
    expect(fx.rings).toHaveLength(2);
    expect(fx.sparks).toHaveLength(5);
    expect(fx.gust).toBe(0);
    onKickFx(fx, ball, true, rng);
    expect(fx.rings).toHaveLength(6);
    expect(fx.sparks).toHaveLength(5 + 5 + 14);
    expect(fx.gust).toBe(1);
  });

  it('普通踢球的反馈持续约半秒（不是一闪而过），之后全部清掉，不留残影', () => {
    const fx = createFx();
    onKickFx(fx, ball, false, rng);
    updateFx(fx, 0.3, arena, ball, look, { combo: 1, wind: 0 }, rng);
    expect(fx.rings.length).toBeGreaterThan(0);
    expect(fx.sparks.length).toBeGreaterThan(0);
    expect(fx.squash.k).toBe(0); // 挤压 220ms 内回弹完
    for (let i = 0; i < 10; i++) updateFx(fx, 0.1, arena, ball, look, { combo: 1, wind: 0 }, rng);
    expect(fx.rings).toEqual([]);
    expect(fx.sparks).toEqual([]);
  });

  it('光环和雪粒有上限，连续快速踢也不会越积越多造成闪烁', () => {
    const fx = createFx();
    for (let i = 0; i < 40; i++) onKickFx(fx, ball, i % 10 === 9, rng);
    expect(fx.rings.length).toBeLessThanOrEqual(8);
    expect(fx.sparks.length).toBeLessThanOrEqual(60);
  });

  it('连击越高雪越大，30 连击到上限；漏接时从雪堆溅起雪粒', () => {
    expect(snowCounts(0)).toEqual({ far: 26, near: 10 });
    expect(snowCounts(15).far).toBeGreaterThan(26);
    expect(snowCounts(30)).toEqual({ far: 44, near: 16 });
    expect(snowCounts(99)).toEqual({ far: 44, near: 16 });
    const fx = createFx();
    onMissFx(fx, 500, arena, rng);
    expect(fx.sparks).toHaveLength(10);
    expect(fx.sparks.every((s) => s.vy < 0)).toBe(true); // 向上溅
  });

  it('装饰动效关闭时不留拖尾（踢球效果由调用方不生成）', () => {
    const fx = createFx();
    updateFx(fx, 0.016, arena, ball, { decor: false, winter: true }, { combo: 0, wind: 0 }, rng);
    expect(fx.trail).toEqual([]);
  });
});
