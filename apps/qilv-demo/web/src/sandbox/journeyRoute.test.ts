import {describe, expect, it} from 'vitest';
import {journeyRoute} from './journeyRoute';
import {catalog, createCatalog} from '../catalog';
import {withTestville} from '../catalog/testFixtures';

const nj = catalog.cityById('nanjing')!;
const hz = catalog.cityById('hangzhou')!;

describe('旅程路线：途经点 → 画卷坐标（I2-3）', () => {
  it('后端名称、mock 的［示意］前缀都解析到目录城市的画卷坐标，不落到画卷中央', () => {
    const r = journeyRoute(['［示意］南京', '［示意］杭州'], catalog);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].route.from).toEqual({x: nj.x, y: nj.y});
    expect(r.items[0].route.to).toEqual({x: hz.x, y: hz.y});
    expect(r.unplaced).toEqual([]);
    expect(r.approximate).toEqual([]);
  });

  it('反向路线（杭州 → 南京）起终点正确', () => {
    const r = journeyRoute(['杭州', '南京'], catalog);
    expect(r.items[0].route.from).toEqual({x: hz.x, y: hz.y});
    expect(r.items[0].route.to).toEqual({x: nj.x, y: nj.y});
    expect(r.items[0].label).toBe('杭州 → 南京');
  });

  it('目录外的途经点（模型给出的湖州）：在相邻已知城市之间插值，并明确标为位置示意', () => {
    const r = journeyRoute(['南京', '湖州', '杭州'], catalog);
    expect(r.items).toHaveLength(2);
    const mid = r.items[0].route.to;
    expect(mid.x).toBeCloseTo((nj.x + hz.x) / 2, 5);
    expect(mid.y).toBeCloseTo((nj.y + hz.y) / 2, 5);
    expect(mid).not.toEqual({x: 0.5, y: 0.5});
    expect(r.approximate).toEqual(['湖州']);
    expect(r.items[0].label).toContain('位置示意');
  });

  it('起点或终点都不认识：不画线、不假装在画卷中心，返回无法标注的名称', () => {
    const r = journeyRoute(['火星', '木星'], catalog);
    expect(r.items).toEqual([]);
    expect(r.unplaced).toEqual(['火星', '木星']);
  });

  it('首尾的未知点无法插值：只画已知部分', () => {
    const r = journeyRoute(['火星', '南京', '杭州'], catalog);
    expect(r.items).toHaveLength(1);
    expect(r.unplaced).toEqual(['火星']);
  });

  it('新增的虚拟城市只靠目录就能画路线（不改 JourneyPanel）', () => {
    const tv = createCatalog(withTestville());
    const r = journeyRoute(['南京', '测试城'], tv);
    expect(r.items[0].route.to).toEqual({x: 0.3, y: 0.3});
  });
});
