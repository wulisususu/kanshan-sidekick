import {buildRoute, type Pt} from './routes';
import type {RouteItem} from './RouteLayer';
import type {Catalog} from '../catalog';

export type JourneyRoute = {
  items: RouteItem[];
  /** 目录外、但能在相邻已知城市之间插值的途经点（画在示意位置，界面要标明） */
  approximate: string[];
  /** 无法放到画卷上的途经点（在首尾、前后没有已知城市） */
  unplaced: string[];
};

/**
 * 旅程途经点 → 画卷上的弯道（I2-3）。
 *
 * - 名称先经目录解析为城市，取它的画卷坐标（不用经纬度当 x/y）；
 * - 目录外的中间点按前后已知城市等距插值，并标成“位置示意”；
 * - 首尾的未知点没有参照，不画、不放到画卷中心，交给界面说明。
 */
export function journeyRoute(names: string[], catalog: Catalog): JourneyRoute {
  const known: (Pt | null)[] = names.map((n) => {
    const c = catalog.resolveCity(n);
    return c ? {x: c.x, y: c.y} : null;
  });
  const ids = names.map((n) => catalog.resolveCity(n)?.id ?? null);
  const display = names.map((n) => catalog.resolveCity(n)?.name ?? n.replace(/^［示意］/, ''));

  const pts: (Pt | null)[] = [...known];
  const approximate: string[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (pts[i]) continue;
    let a = i - 1;
    while (a >= 0 && !known[a]) a--;
    let b = i + 1;
    while (b < known.length && !known[b]) b++;
    if (a < 0 || b >= known.length) continue;
    const t = (i - a) / (b - a);
    pts[i] = {x: known[a]!.x + (known[b]!.x - known[a]!.x) * t, y: known[a]!.y + (known[b]!.y - known[a]!.y) * t};
    approximate.push(display[i]);
  }
  const unplaced = display.filter((_, i) => !pts[i]);

  const items: RouteItem[] = [];
  const placed = pts.map((p, i) => ({p, i})).filter((x): x is {p: Pt; i: number} => x.p !== null);
  for (let k = 0; k < placed.length - 1; k++) {
    const {p: from, i} = placed[k];
    const {p: to, i: j} = placed[k + 1];
    const curve = ids[i] && ids[j] ? catalog.routeCurve(ids[i]!, ids[j]!) : 0.3;
    const mark = (idx: number) => (known[idx] ? display[idx] : `${display[idx]}（位置示意）`);
    items.push({id: `leg-${k}`, route: buildRoute(from, to, curve), label: `${mark(i)} → ${mark(j)}`});
  }
  return {items, approximate, unplaced};
}
