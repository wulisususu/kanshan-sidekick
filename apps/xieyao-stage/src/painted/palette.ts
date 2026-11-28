/**
 * 调色板与天气预设。
 *
 * 源自 painted-animation 的 PAL（MIT，tuzhechen2005 / John Heibel），改动：
 * - 加入知乎蓝作点缀色（只用于 UI 与少量道具，不铺大面）；
 * - 天气预设即"色彩弧"：同一座岛，换的是光、天、雾与阴影色，物体固有色不变。
 *
 * 规则：没有纯黑纯白。最暗用 ink，最亮用 cream；阴影是带色的（偏靛蓝 / 紫），不是变黑。
 */
export const PAL = {
  paper: '#F3EBDC',
  ink: '#2B2233',
  cream: '#FFF5E2',
  night: '#1F2550',
  indigo: '#2F3C7A',
  sky: '#8EC3E6',
  teal: '#3A9C98',
  sap: '#6E9F58',
  ochre: '#E8AA38',
  rose: '#E27A92',
  clay: '#D97757',
  clayDk: '#A84D33',
  clayLt: '#F2A283',
  violet: '#7B5CA8',
  /** 知乎蓝：点缀用 */
  zhihu: '#1772F6',
} as const;

export type WeatherId = 'drizzle' | 'storm' | 'dusk' | 'night';

export interface WeatherPreset {
  id: WeatherId;
  label: string;
  skyTop: string;
  skyBottom: string;
  /** 远处褪向的颜色：远 = 更淡、更偏天色（大气透视） */
  fog: string;
  fogNear: number;
  fogFar: number;
  light: string;
  lightIntensity: number;
  /** [x, y, z]，指向光源 */
  lightDir: [number, number, number];
  /** 阴影面的色调：乘在固有色上 */
  shadow: string;
  /** 天上水彩云团的颜色与浓度 */
  cloud: string;
  cloudAmount: number;
  /** 0..1 降雨强度（drizzle 轻柔，storm 明显但不遮挡画面） */
  rain: number;
  /** 0..1 风力强度（驱动雨丝斜度、雨雾漂移与树冠摇摆） */
  wind: number;
  stars: number;
  /** 窗灯、灯笼与局部暖光的强度 */
  glow: number;
  /** 偶发闪电强度 */
  lightning: number;
}

export const WEATHER: Record<WeatherId, WeatherPreset> = {
  drizzle: {
    id: 'drizzle',
    label: '细雨',
    skyTop: '#8898AE',
    skyBottom: '#D8D1C4',
    fog: '#C6C2B8',
    fogNear: 28,
    fogFar: 98,
    light: '#EEE7DB',
    lightIntensity: 0.9,
    lightDir: [-0.45, 0.82, 0.42],
    shadow: '#58648C',
    cloud: '#9CA6B7',
    cloudAmount: 0.72,
    rain: 0.3,
    wind: 0.25,
    stars: 0,
    glow: 0.82,
    lightning: 0,
  },
  storm: {
    id: 'storm',
    label: '暴雨',
    skyTop: '#384361',
    skyBottom: '#6D758B',
    fog: '#636B82',
    fogNear: 22,
    fogFar: 86,
    light: '#C4C9D6',
    lightIntensity: 0.72,
    lightDir: [-0.32, 0.88, 0.35],
    shadow: '#30395A',
    cloud: '#45506B',
    cloudAmount: 0.95,
    rain: 1,
    wind: 1,
    stars: 0,
    glow: 1.15,
    lightning: 1,
  },
  dusk: {
    id: 'dusk',
    label: '雨停 · 晚霞',
    skyTop: '#8EB7DA',
    skyBottom: '#F7D6AC',
    fog: '#F1DBC0',
    fogNear: 34,
    fogFar: 122,
    light: '#FFE1B6',
    lightIntensity: 1.06,
    lightDir: [0.68, 0.46, 0.36],
    shadow: '#76619A',
    cloud: '#F2A283',
    cloudAmount: 0.52,
    rain: 0,
    wind: 0.18,
    stars: 0,
    glow: 0.58,
    lightning: 0,
  },
  night: {
    id: 'night',
    label: '星星出来了',
    skyTop: '#1F2550',
    skyBottom: '#414884',
    fog: '#30386C',
    fogNear: 30,
    fogFar: 108,
    light: '#A9B8E6',
    lightIntensity: 0.58,
    lightDir: [0.35, 0.85, -0.25],
    shadow: '#1E234A',
    cloud: '#3A4282',
    cloudAmount: 0.34,
    rain: 0,
    wind: 0.12,
    stars: 1,
    glow: 1.25,
    lightning: 0,
  },
};
