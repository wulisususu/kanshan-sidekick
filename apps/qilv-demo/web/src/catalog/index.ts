import {CATALOG_DATA} from './catalog.generated';
import type {CatalogCity, CatalogData, CatalogScene} from './types';

export type {CatalogCity, CatalogData, CatalogScene, CityStatus} from './types';

/** 没有在目录里配置弯度的城市对，旅程路线用这个默认弯度 */
const DEFAULT_CURVE = 0.3;
const MOCK_PREFIX = /^［示意］/;
const norm = (s: string) => s.replace(MOCK_PREFIX, '').trim().toLowerCase();

/**
 * 城市目录查询（I2）。界面、状态机、旅程路线都只通过这里拿城市信息，
 * 不出现任何城市名 / id 的 if-else；新增城市只改 contracts/qilv/catalog.json。
 */
export function createCatalog(data: CatalogData) {
  const byId = new Map(data.cities.map((c) => [c.id, c]));
  const byLabel = new Map<string, CatalogCity>();
  for (const c of data.cities) for (const label of [c.id, c.name, ...c.aliases]) byLabel.set(norm(label), c);
  const scenes = new Map(data.scenes.map((s) => [s.id, s]));
  const chapterOwner = new Map<string, CatalogCity>();
  for (const c of data.cities) for (const ch of c.chapters) chapterOwner.set(ch, c);

  return {
    data,
    cities: data.cities,
    routes: data.routes,
    scenes: data.scenes,
    cityById: (id: string | null | undefined): CatalogCity | undefined => (id ? byId.get(id) : undefined),
    /** 名称 / id / 别名 → 城市（后端返回的名称、mock 的［示意］前缀都能识别） */
    resolveCity: (name: string): CatalogCity | undefined => byLabel.get(norm(name)),
    /** 只有 open 的城市能进入舞台 */
    isPlayable: (cityId: string): boolean => byId.get(cityId)?.status === 'open',
    chaptersOf: (cityId: string): string[] => byId.get(cityId)?.chapters ?? [],
    cityOfChapter: (chapterId: string): CatalogCity | undefined => chapterOwner.get(chapterId),
    sceneOf: (sceneId: string): CatalogScene | undefined => scenes.get(sceneId),
    sceneSupportsLive: (sceneId: string): boolean => scenes.get(sceneId)?.liveNarration === true,
    /** 两城之间的弯度：按目录配置，反向时取相反数，保证来回走同一条弯道 */
    routeCurve: (from: string, to: string): number => {
      if (from === to) return 0;
      for (const r of data.routes) {
        if (r.from === from && r.to === to) return r.curve;
        if (r.from === to && r.to === from) return -r.curve;
      }
      return DEFAULT_CURVE;
    },
    /** 旅程面板的默认起终点：目录里前两个开放城市 */
    defaultJourney: (): {origin: string; destination: string} => {
      const open = data.cities.filter((c) => c.status === 'open');
      return {origin: open[0]?.name ?? '', destination: open[1]?.name ?? open[0]?.name ?? ''};
    },
  };
}

export type Catalog = ReturnType<typeof createCatalog>;

/** 应用使用的默认目录 */
export const catalog: Catalog = createCatalog(CATALOG_DATA);
