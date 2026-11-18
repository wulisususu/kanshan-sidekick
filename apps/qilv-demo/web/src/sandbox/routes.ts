/**
 * 冒险路线的几何（F3B）。
 *
 * 纯函数，与渲染完全分离：这里只算弯道形状，不碰 DOM、不管颜色动画。
 * 这样弯曲程度、方向、取样点都能直接单测，而不必靠看截图判断。
 *
 * 弯道用二次贝塞尔：控制点取 AB 中点沿垂直方向偏移 curve × |AB|。
 * curve 的正负决定弯向哪一侧，绝对值决定弯多少。
 */
export type Pt = {x: number; y: number};
export type Viewport = {width: number; height: number};

export type Route = {
  from: Pt;
  to: Pt;
  control: Pt;
  /** 可直接塞进 <path d> 的二次贝塞尔路径串 */
  d: string;
};

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * @param curve 弯曲系数，0 为直线；正负对应弯向连线两侧
 * @param viewport 几何与视觉分离：传入则按像素输出 d，否则用归一化坐标
 */
export function buildRoute(from: Pt, to: Pt, curve: number, viewport?: Viewport): Route {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);

  // 两点重合时没有可用的法向量，退化为直线，避免 0 除产生 NaN
  const nx = len === 0 ? 0 : -dy / len;
  const ny = len === 0 ? 0 : dx / len;
  const offset = curve * len;

  const control: Pt = {x: mx + nx * offset, y: my + ny * offset};

  const sx = viewport ? viewport.width : 1;
  const sy = viewport ? viewport.height : 1;
  const d = `M ${round(from.x * sx)} ${round(from.y * sy)} Q ${round(control.x * sx)} ${round(control.y * sy)} ${round(to.x * sx)} ${round(to.y * sy)}`;

  return {from, to, control, d};
}

/** 取路线上 t∈[0,1] 处的点；t 越界会被夹紧，角色不会跑出路线 */
export function pointAt(route: Route, t: number): Pt {
  const u = clamp01(t);
  const inv = 1 - u;
  const {from, control, to} = route;
  return {
    x: inv * inv * from.x + 2 * inv * u * control.x + u * u * to.x,
    y: inv * inv * from.y + 2 * inv * u * control.y + u * u * to.y,
  };
}

/** 路线在 t 处的朝向角（度），用于让角色面朝前进方向 */
export function headingAt(route: Route, t: number): number {
  const u = clamp01(t);
  const {from, control, to} = route;
  const dx = 2 * (1 - u) * (control.x - from.x) + 2 * u * (to.x - control.x);
  const dy = 2 * (1 - u) * (control.y - from.y) + 2 * u * (to.y - control.y);
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}
