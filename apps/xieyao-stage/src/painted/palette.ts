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
  /** 饱和度：雨天与深夜偏灰，晚霞饱满。拉开四种天气的反差 */
  sat: number;
  /** 雨丝颜色：要比天空深（浅天）或比天空亮（深天），否则看不见 */
  rainColor: string;
}

export const WEATHER: Record<WeatherId, WeatherPreset> = {
  // 细雨：冷、灰、润。暖灯克制，主角是雨丝和湿润的空气
  drizzle: {
    id: 'drizzle',
    label: '细雨',
    skyTop: '#7F8EA6',
    skyBottom: '#D3CFC6',
    fog: '#BFC0BC',
    fogNear: 44,
    fogFar: 125,
    light: '#E3E4E2',
    lightIntensity: 0.86,
    lightDir: [-0.45, 0.82, 0.42],
    shadow: '#55668E',
    cloud: '#8E99AD',
    cloudAmount: 0.8,
    rain: 0.34,
    wind: 0.22,
    stars: 0,
    glow: 0.5,
    lightning: 0,
    sat: 0.72,
    rainColor: '#4F607C',
  },
  // 暴雨：冷暗压顶。暖窗与路灯第一次成为视觉锚点
  storm: {
    id: 'storm',
    label: '暴雨',
    skyTop: '#323C59',
    skyBottom: '#646C83',
    fog: '#5A6279',
    fogNear: 38,
    fogFar: 108,
    light: '#B9BFCE',
    lightIntensity: 0.66,
    lightDir: [-0.32, 0.88, 0.35],
    shadow: '#2B3354',
    cloud: '#3F4964',
    cloudAmount: 1,
    rain: 1,
    wind: 1,
    stars: 0,
    glow: 1.3,
    lightning: 1,
    sat: 0.7,
    rainColor: '#AEB9CC',
  },
  // 雨停 · 晚霞：暖、亮、饱满。阴影转紫，灯几乎不需要点
  dusk: {
    id: 'dusk',
    label: '雨停 · 晚霞',
    skyTop: '#86AED6',
    skyBottom: '#F8CFA0',
    fog: '#F2D0AE',
    fogNear: 55,
    fogFar: 165,
    light: '#FFC890',
    lightIntensity: 1.18,
    lightDir: [0.7, 0.42, 0.34],
    shadow: '#7A5C9C',
    cloud: '#F09A86',
    cloudAmount: 0.6,
    rain: 0,
    wind: 0.15,
    stars: 0,
    glow: 0.32,
    lightning: 0,
    sat: 1.08,
    rainColor: '#5D6E87',
  },
  // 星星出来了：深靛蓝里只剩窗灯是暖的
  night: {
    id: 'night',
    label: '星星出来了',
    skyTop: '#1C2149',
    skyBottom: '#3B4280',
    fog: '#2C3366',
    fogNear: 50,
    fogFar: 145,
    light: '#9FB0E2',
    lightIntensity: 0.56,
    lightDir: [0.35, 0.85, -0.25],
    shadow: '#1B2046',
    cloud: '#323A78',
    cloudAmount: 0.38,
    rain: 0,
    wind: 0.1,
    stars: 1,
    glow: 1.45,
    lightning: 0,
    sat: 0.85,
    rainColor: '#C9D3E2',
  },
};
