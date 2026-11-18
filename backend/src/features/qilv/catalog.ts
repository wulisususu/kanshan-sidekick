/**
 * 奇旅城市 / 景点注册表（AI-6 I2）。数据来自 contracts/qilv/catalog.json，经
 * scripts/qilv/sync-catalog.mjs 生成到 catalog.generated.ts，这里只提供查询，不写任何具体城市。
 * 新增城市：改目录 → 校验 → 同步，路由、引擎、TaskRuntime、SSE 与表结构都不用动。
 */
export type QilvCityStatus = 'open' | 'preview' | 'coming-soon';

export interface QilvCatalogCity {
  id: string;
  name: string;
  aliases: string[];
  status: QilvCityStatus;
  lat: number;
  lng: number;
}

export interface QilvCatalogScene {
  id: string;
  cityId: string;
  name: string;
  /** false：显式不支持实时讲解（没有可用的检索关键词） */
  liveNarration: boolean;
  searchKeywords: string[];
}

export interface QilvCatalogData {
  version: number;
  cities: QilvCatalogCity[];
  scenes: QilvCatalogScene[];
}

/** 示意数据前缀（mock 规划给途经点加的标记），解析城市名时去掉 */
const MOCK_PREFIX = /^［示意］/;
const norm = (s: string) => s.replace(MOCK_PREFIX, '').trim().toLowerCase();

export interface QilvCatalog {
  readonly data: QilvCatalogData;
  /** 城市名 / id / 别名 → 城市；不在目录里返回 undefined（调用方按 QILV_UNKNOWN_CITY 处理，不凭空估算） */
  resolveCity(name: string): QilvCatalogCity | undefined;
  sceneOf(sceneId: string): QilvCatalogScene | undefined;
  cityOfScene(sceneId: string): QilvCatalogCity | undefined;
}

export function createQilvCatalog(data: QilvCatalogData): QilvCatalog {
  const byLabel = new Map<string, QilvCatalogCity>();
  const byId = new Map<string, QilvCatalogCity>();
  for (const c of data.cities) {
    byId.set(c.id, c);
    for (const label of [c.id, c.name, ...c.aliases]) byLabel.set(norm(label), c);
  }
  const scenes = new Map(data.scenes.map((s) => [s.id, s]));
  return {
    data,
    resolveCity: (name) => byLabel.get(norm(name)),
    sceneOf: (id) => scenes.get(id),
    cityOfScene: (id) => {
      const s = scenes.get(id);
      return s ? byId.get(s.cityId) : undefined;
    },
  };
}
