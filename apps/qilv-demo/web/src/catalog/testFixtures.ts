import {CATALOG_DATA} from './catalog.generated';
import type {CatalogData} from './types';

/** 只在测试里使用的虚拟城市（I2 验收：新增城市只改目录数据，不改业务代码）。不要在应用代码里引用。 */
export const withTestville = (): CatalogData => ({
  ...CATALOG_DATA,
  cities: [
    ...CATALOG_DATA.cities,
    {
      id: 'testville',
      name: '测试城',
      aliases: ['tv'],
      status: 'open',
      x: 0.3,
      y: 0.3,
      landmark: '/sandbox/city-testville.png',
      placeholderMotif: 'lantern',
      tagline: '测试用',
      intro: '只在测试里存在。',
      chapters: ['TV-01'],
    },
  ],
  scenes: [...CATALOG_DATA.scenes, {id: 'tv-gate', cityId: 'testville', name: '测试城门', liveNarration: true}],
  routes: [...CATALOG_DATA.routes, {from: 'testville', to: 'nanjing', curve: 0.2}],
});
