// 自动生成，请勿手改。来源：contracts/qilv/catalog.json
// 修改城市 / 景点请编辑目录后运行：node scripts/qilv/sync-catalog.mjs
import type {CatalogData} from './types';

export const CATALOG_DATA: CatalogData = {
  "version": 1,
  "cities": [
    {
      "id": "nanjing",
      "name": "南京",
      "aliases": [
        "nj",
        "金陵"
      ],
      "status": "open",
      "x": 0.42,
      "y": 0.46,
      "landmark": "/sandbox/city-nanjing.png",
      "placeholderMotif": "lantern",
      "tagline": "秦淮灯火与红山的动物们",
      "intro": "六朝烟水气，夜里最好看。",
      "chapters": [
        "NJ-HS",
        "NJ-QH"
      ]
    },
    {
      "id": "hangzhou",
      "name": "杭州",
      "aliases": [
        "hz"
      ],
      "status": "open",
      "x": 0.52,
      "y": 0.58,
      "landmark": "/sandbox/city-hangzhou.png",
      "placeholderMotif": "ripple",
      "tagline": "一湖春水，断桥残雪",
      "intro": "西湖边走一走，四季都不一样。",
      "chapters": [
        "HZ-XH"
      ]
    },
    {
      "id": "shanghai",
      "name": "上海",
      "aliases": [
        "sh",
        "魔都"
      ],
      "status": "coming-soon",
      "x": 0.64,
      "y": 0.44,
      "landmark": "/sandbox/city-shanghai.png",
      "placeholderMotif": "tower",
      "tagline": "即将开放",
      "intro": "刘看山还在收拾行李。",
      "chapters": []
    }
  ],
  "scenes": [
    {
      "id": "monkey",
      "cityId": "nanjing",
      "name": "猕猴世界",
      "liveNarration": true
    },
    {
      "id": "panda",
      "cityId": "nanjing",
      "name": "大熊猫",
      "liveNarration": true
    },
    {
      "id": "cat",
      "cityId": "nanjing",
      "name": "猫科星球",
      "liveNarration": true
    },
    {
      "id": "elephant",
      "cityId": "nanjing",
      "name": "亚洲象",
      "liveNarration": true
    },
    {
      "id": "hornbill",
      "cityId": "nanjing",
      "name": "犀鸟",
      "liveNarration": true
    },
    {
      "id": "qh-gate",
      "cityId": "nanjing",
      "name": "夫子庙",
      "liveNarration": true
    },
    {
      "id": "qh-arch",
      "cityId": "nanjing",
      "name": "古秦淮牌坊",
      "liveNarration": true
    },
    {
      "id": "qh-bank",
      "cityId": "nanjing",
      "name": "秦淮河畔",
      "liveNarration": true
    },
    {
      "id": "qh-boat",
      "cityId": "nanjing",
      "name": "夜游画舫",
      "liveNarration": true
    },
    {
      "id": "qh-canal",
      "cityId": "nanjing",
      "name": "河道夜色",
      "liveNarration": true
    },
    {
      "id": "qh-stage",
      "cityId": "nanjing",
      "name": "水岸戏台",
      "liveNarration": true
    },
    {
      "id": "hz-bridge",
      "cityId": "hangzhou",
      "name": "断桥",
      "liveNarration": true
    },
    {
      "id": "hz-causeway",
      "cityId": "hangzhou",
      "name": "苏堤",
      "liveNarration": true
    },
    {
      "id": "hz-ponds",
      "cityId": "hangzhou",
      "name": "三潭印月",
      "liveNarration": true
    },
    {
      "id": "hz-leifeng",
      "cityId": "hangzhou",
      "name": "雷峰塔",
      "liveNarration": true
    }
  ],
  "routes": [
    {
      "from": "nanjing",
      "to": "hangzhou",
      "curve": 0.34
    },
    {
      "from": "nanjing",
      "to": "shanghai",
      "curve": -0.3
    },
    {
      "from": "hangzhou",
      "to": "shanghai",
      "curve": 0.28
    }
  ]
};
