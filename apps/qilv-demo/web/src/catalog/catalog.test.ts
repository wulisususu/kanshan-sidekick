import {describe, expect, it} from 'vitest';
import contentJson from '../content.json';
import {catalog, createCatalog} from './index';
import {CATALOG_DATA} from './catalog.generated';
import {withTestville} from './testFixtures';

const content = contentJson as unknown as {chapters: {id: string; city: string; start: string}[]; scenes: Record<string, {name: string}>};

describe('前端城市目录（由 contracts/qilv/catalog.json 生成）', () => {
  it('与 content.json 对齐：每个场景都登记且名称一致，每个章节都挂在某个城市下', () => {
    expect(catalog.scenes.map((s) => s.id).sort()).toEqual(Object.keys(content.scenes).sort());
    for (const s of catalog.scenes) expect(s.name).toBe(content.scenes[s.id].name);
    for (const ch of content.chapters) expect(catalog.cityOfChapter(ch.id)?.name).toBe(ch.city);
  });

  it('前端视图不含经纬度与检索关键词（与后端数据分离）', () => {
    const text = JSON.stringify(CATALOG_DATA);
    expect(text).not.toContain('lat');
    expect(text).not.toContain('searchKeywords');
  });

  it('城市名解析：名称 / id / 别名，忽略大小写、空白与 mock 的［示意］前缀', () => {
    expect(catalog.resolveCity('南京')?.id).toBe('nanjing');
    expect(catalog.resolveCity('［示意］南京')?.id).toBe('nanjing');
    expect(catalog.resolveCity(' HZ ')?.id).toBe('hangzhou');
    expect(catalog.resolveCity('湖州')).toBeUndefined();
  });

  it('只有 open 城市可进入；上海内容未完成，不能开放', () => {
    expect(catalog.isPlayable('nanjing')).toBe(true);
    expect(catalog.isPlayable('hangzhou')).toBe(true);
    expect(catalog.isPlayable('shanghai')).toBe(false);
    expect(catalog.isPlayable('nowhere')).toBe(false);
  });

  it('默认旅程取目录里前两个开放城市，而不是写死的城市名', () => {
    const open = catalog.cities.filter((c) => c.status === 'open');
    expect(catalog.defaultJourney()).toEqual({origin: open[0].name, destination: open[1].name});
  });

  it('沙盘路线弯度：正向取配置值，反向取相反数；没有配置的城市对给默认弯度', () => {
    expect(catalog.routeCurve('nanjing', 'hangzhou')).toBe(0.34);
    expect(catalog.routeCurve('hangzhou', 'nanjing')).toBe(-0.34);
    expect(catalog.routeCurve('nanjing', 'nanjing')).toBe(0);
  });

  it('场景是否支持实时讲解来自目录', () => {
    expect(catalog.sceneSupportsLive('hz-bridge')).toBe(true);
    expect(catalog.sceneSupportsLive('ghost')).toBe(false);
  });
});

describe('虚拟城市 fixture：新增城市只改目录数据', () => {
  const tv = createCatalog(withTestville());
  it('新城市可解析、可进入、带章节，原有城市不受影响', () => {
    expect(tv.resolveCity('tv')?.id).toBe('testville');
    expect(tv.isPlayable('testville')).toBe(true);
    expect(tv.chaptersOf('testville')).toEqual(['TV-01']);
    expect(tv.isPlayable('nanjing')).toBe(true);
    expect(tv.chaptersOf('nanjing')).toEqual(catalog.chaptersOf('nanjing'));
  });
  it('新路线参与沙盘绘制', () => {
    expect(tv.routeCurve('nanjing', 'testville')).toBe(-0.2);
  });
});
