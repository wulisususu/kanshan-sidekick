/**
 * M7.1 小岛视觉与交互精修：
 * - 辉光 / 雨雾通道的深度遮挡逐网格选材质（刘看山立牌不再以整张方形面片写深度，半透明不写深度的网格不参与遮挡）；
 * - 心事剧场切幕的错峰节奏（看山旁白先出来，亮窗卡片一张接一张，「后来呢」排在聚焦的人物卡之后）；
 * - 听雨亭小气泡比看山头顶再抬高一点。
 */
import { describe, expect, it } from 'vitest';
import { depthRole } from '../../../../xieyao-stage/src/painted/pipeline';
import { ACT_IN_MS, ACT_OUT_MS, CARD_STAGGER_MS, enterDelays } from '../../../../xieyao-stage/src/ui/heart';
import { SIT_BUBBLE_LIFT_PX } from '../../../../xieyao-stage/src/ui/sitCompanion';

const opaque = { transparent: false, depthWrite: true };

describe('深度遮挡逐网格选材质', () => {
  it('有自己轮廓深度材质的（刘看山立牌 / 纸偶）一律用自己的，不被通用方块覆盖', () => {
    expect(depthRole({ depthMat: {} }, opaque)).toBe('own');
    // 即便主材质是半透明，也优先按真实轮廓写深度
    expect(depthRole({ depthMat: {} }, { transparent: true, depthWrite: false })).toBe('own');
  });
  it('半透明且不写深度的网格（地面阴影、光池、网兜、半透明水面）在遮挡预渲染里跳过', () => {
    expect(depthRole({}, { transparent: true, depthWrite: false })).toBe('skip');
    expect(depthRole({ noDepth: true }, opaque)).toBe('skip');
  });
  it('其余不透明实体用通用只写深度材质；半透明但仍写深度的照常遮挡', () => {
    expect(depthRole({}, opaque)).toBe('solid');
    expect(depthRole({}, { transparent: true, depthWrite: true })).toBe('solid');
    expect(depthRole({}, undefined)).toBe('solid');
  });
});

describe('心事剧场切幕节奏', () => {
  it('出幕 150–180ms、入幕 300–360ms', () => {
    expect(ACT_OUT_MS).toBeGreaterThanOrEqual(150);
    expect(ACT_OUT_MS).toBeLessThanOrEqual(180);
    expect(ACT_IN_MS).toBeGreaterThanOrEqual(300);
    expect(ACT_IN_MS).toBeLessThanOrEqual(360);
  });
  it('第 2 幕：看山旁白先淡入，三张亮窗卡片错峰 80–100ms 渐亮，后面的提问排在最后一张卡之后', () => {
    const d = enterDelays(['say', 'item', 'card', 'card', 'card', 'item', 'item']);
    expect(d[0]).toBe(0);
    expect(d[2]).toBeGreaterThan(d[0]);
    expect(CARD_STAGGER_MS).toBeGreaterThanOrEqual(80);
    expect(CARD_STAGGER_MS).toBeLessThanOrEqual(100);
    expect(d[3] - d[2]).toBe(CARD_STAGGER_MS);
    expect(d[4] - d[3]).toBe(CARD_STAGGER_MS);
    expect(d[5]).toBeGreaterThan(d[4]);
    // 整幕在 1 秒内落位（不让人干等）
    expect(d[d.length - 1] + ACT_IN_MS).toBeLessThan(1000);
  });
  it('第 3 幕：「后来呢」在聚焦的人物卡之后展开', () => {
    const [card, later, row] = enterDelays(['card', 'later', 'item']);
    expect(later).toBeGreaterThan(card);
    expect(row).toBeGreaterThan(later);
  });
});

describe('听雨亭小气泡', () => {
  it('比看山头顶再抬高 16–20px，不贴着亭子正中的小方灯笼', () => {
    expect(SIT_BUBBLE_LIFT_PX).toBeGreaterThanOrEqual(16);
    expect(SIT_BUBBLE_LIFT_PX).toBeLessThanOrEqual(20);
  });
});
