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
  rain: number;
  stars: number;
  /** 窗灯、灯笼的发光强度 */
  glow: number;
  /** 偶发闪电 */
  lightning: number;
}

export const WEATHER: Record<WeatherId, WeatherPreset> = {
  drizzle: {
    id: 'drizzle',
    label: '细雨',
    skyTop: '#8593A8',
    skyBottom: '#D4CDBF',
    fog: '#C2BFB5',
    fogNear: 26,
    fogFar: 95,
    light: '#EAE4D8',
    lightIntensity: 0.85,
    lightDir: [-0.45, 0.8, 0.4],
    shadow: '#56628A',
    cloud: '#9AA2B2',
    cloudAmount: 0.75,
    rain: 0.22,
    stars: 0,
    glow: 0.75,
    lightning: 0,
  },
  storm: {
    id: 'storm',
    label: '暴雨',
    skyTop: '#3E4863',
    skyBottom: '#767B8D',
    fog: '#6F7487',
    fogNear: 18,
    fogFar: 80,
    light: '#C2C6D2',
    lightIntensity: 0.7,
    lightDir: [-0.3, 0.9, 0.3],
    shadow: '#323A58',
    cloud: '#4C556D',
    cloudAmount: 1,
    rain: 1,
    stars: 0,
    glow: 1,
    lightning: 1,
  },
  dusk: {
    id: 'dusk',
    label: '雨停 · 晚霞',
    skyTop: '#8FB8DA',
    skyBottom: '#F7D7AE',
    fog: '#F1DCC0',
    fogNear: 34,
    fogFar: 120,
    light: '#FFE0B5',
    lightIntensity: 1.05,
    lightDir: [0.65, 0.45, 0.35],
    shadow: '#76619A',
    cloud: '#F2A283',
    cloudAmount: 0.55,
    rain: 0,
    stars: 0,
    glow: 0.45,
    lightning: 0,
  },
  night: {
    id: 'night',
    label: '星星出来了',
    skyTop: '#1F2550',
    skyBottom: '#414782',
    fog: '#30376A',
    fogNear: 28,
    fogFar: 105,
    light: '#A9B8E6',
    lightIntensity: 0.6,
    lightDir: [0.35, 0.85, -0.25],
    shadow: '#1E2248',
    cloud: '#3A4180',
    cloudAmount: 0.35,
    rain: 0,
    stars: 1,
    glow: 1.15,
    lightning: 0,
  },
};
