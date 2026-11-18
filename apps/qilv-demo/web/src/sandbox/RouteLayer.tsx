import type {Route} from './routes';

export type RouteItem = {id: string; route: Route; label: string};

type Props = {
  routes: RouteItem[];
  /** 当前正在走的路线，会被高亮 */
  activeId?: string | null;
};

/**
 * 冒险路线图层（F3B）。
 *
 * 几何来自 routes.ts 的纯函数，这里只负责画：
 * 底下一条暗色轨道，上面一条用 stroke-dasharray 做的流动光带。
 * 全部是原生 SVG + CSS，不引任何绘图库，也不需要素材。
 */
export function RouteLayer({routes, activeId = null}: Props) {
  return (
    <svg className="route-layer" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden={routes.length === 0}>
      {routes.map(({id, route, label}) => {
        const active = activeId === id;
        return (
          <g key={id} className={`route-group${active ? ' active' : ''}`}>
            {/*
              注意：本 SVG 的 viewBox 是 0 0 1 1，滤镜区域按用户坐标系计算，
              CSS filter 的 blur/drop-shadow 会被裁掉（实测包围盒不扩展）。
              所以辉光用「由宽到窄、由暗到亮的多层描边」叠出来，不用滤镜。
            */}
            <path className="route-halo-outer" data-testid={`route-glow-${id}`} d={route.d} />
            <path className="route-halo-inner" d={route.d} />
            {/* 轨道：暗色底线，让光带在任何底图上都读得出来 */}
            <path
              className="route-track"
              data-testid={`route-${id}`}
              data-active={active ? 'true' : undefined}
              d={route.d}
              role="img"
              aria-label={label}
            />
            {/* 光带：虚线偏移动画形成"向前流动"的感觉 */}
            <path
              className="route-flow"
              data-testid={`route-flow-${id}`}
              d={route.d}
              strokeDasharray="14 18"
            />
          </g>
        );
      })}
    </svg>
  );
}
