/** 前端城市目录数据（由 scripts/qilv/sync-catalog.mjs 从 contracts/qilv/catalog.json 生成） */
export type CityStatus = 'open' | 'preview' | 'coming-soon';

export type CatalogCity = {
  id: string;
  name: string;
  aliases: string[];
  status: CityStatus;
  /** 画卷归一化坐标（0–1，艺术布局，不是经纬度） */
  x: number;
  y: number;
  landmark: string;
  /** 地标图缺失时的占位图案 */
  placeholderMotif: string;
  tagline: string;
  intro: string;
  chapters: string[];
};

export type CatalogScene = {id: string; cityId: string; name: string; liveNarration: boolean};
export type CatalogRoute = {from: string; to: string; curve: number};

export type CatalogData = {
  version: number;
  cities: CatalogCity[];
  scenes: CatalogScene[];
  routes: CatalogRoute[];
};
