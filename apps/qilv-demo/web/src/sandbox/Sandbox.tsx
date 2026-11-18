import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import sandboxJson from './sandbox.json';
import {RouteLayer, type RouteItem} from './RouteLayer';
import {Traveler} from './Traveler';
import {buildRoute} from './routes';
import {tourProgress} from './tour';
import {Scenery} from './Scenery';
import contentJson from '../content.json';
import {catalog as defaultCatalog, type Catalog, type CatalogCity, type CityStatus} from '../catalog';

export type {CityStatus};

const chapterTitles = new Map(
  (contentJson as unknown as {chapters: {id: string; title: string}[]}).chapters.map((c) => [c.id, c.title]),
);
export type SandboxCity = CatalogCity;
type SandboxConfig = {
  world: {base: string; layers: {far: string; near: string}};
  cities: SandboxCity[];
  routes: {from: string; to: string; curve: number}[];
};

/** 美术图层来自 sandbox.json；城市与路线来自统一城市目录 */
export const sandboxConfig: SandboxConfig = {
  world: (sandboxJson as unknown as Pick<SandboxConfig, 'world'>).world,
  cities: defaultCatalog.cities,
  routes: defaultCatalog.routes,
};

/** 只有 open 的城市能进入舞台。preview 是"可看不可玩"：章节尚未创建。 */
export const isPlayable = (c: {status: CityStatus}) => c.status === 'open';

const STATUS_BADGE: Record<CityStatus, string> = {
  open: '可游玩',
  preview: '章节制作中',
  'coming-soon': '即将开放',
};

type Props = {
  onEnterCity: (cityId: string) => void;
  /** 镜头推进时由外部传入，用于让被选中的城市作为推进原点 */
  zoomingCityId?: string | null;
  /** 覆盖城市列表；仅用于测试各状态态的表现 */
  cities?: SandboxCity[];
  /** 城市目录（默认应用目录；测试注入虚拟城市） */
  catalog?: Catalog;
};

export function Sandbox({onEnterCity, zoomingCityId = null, cities: citiesProp, catalog = defaultCatalog}: Props) {
  const cities = citiesProp ?? catalog.cities;
  // 按 x 排序用于方向键导航：画卷上"左右相邻"就是地理上的东西相邻
  const ordered = useMemo(() => [...cities].sort((a, b) => a.x - b.x), [cities]);

  const [baseFailed, setBaseFailed] = useState(false);
  const [farFailed, setFarFailed] = useState(false);
  const [nearFailed, setNearFailed] = useState(false);
  const [landmarkFailed, setLandmarkFailed] = useState<Record<string, boolean>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [blockedId, setBlockedId] = useState<string | null>(null);

  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const active = activeId ? cities.find((c) => c.id === activeId) ?? null : null;

  // ───────── 冒险路线：按配置把城市两两连成弯道 ─────────
  const routeItems: RouteItem[] = useMemo(() => {
    const byId = new Map(cities.map((c) => [c.id, c]));
    return catalog.routes.flatMap(({from, to, curve}) => {
      const a = byId.get(from);
      const b = byId.get(to);
      if (!a || !b) return [];
      return [{
        id: `${from}-${to}`,
        route: buildRoute({x: a.x, y: a.y}, {x: b.x, y: b.y}, curve),
        label: `${a.name} → ${b.name}`,
      }];
    });
  }, [cities, catalog]);

  // 悬停某个城市时，高亮通往它的那条路线
  const activeRouteId = useMemo(() => {
    if (!activeId) return null;
    return routeItems.find((r) => r.id.endsWith(`-${activeId}`) || r.id.startsWith(`${activeId}-`))?.id ?? null;
  }, [activeId, routeItems]);

  // 旅行者沿当前高亮路线来回走；没有高亮时走第一条
  const tourRoute = (activeRouteId ? routeItems.find((r) => r.id === activeRouteId) : routeItems[0]) ?? null;
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (!tourRoute) return;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setProgress(0.5);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const CYCLE = 11000;
    const tick = (now: number) => {
      // 来回走、到站歇一下、起步与到站缓入缓出（节奏见 tour.ts）
      // 只在两城之间的路段上走（0.16–0.84），到站时停在城门外，不钻进地标与城市名底下
      setProgress(0.16 + 0.68 * tourProgress((now - start) / CYCLE));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [tourRoute]);

  const activate = useCallback(
    (city: SandboxCity) => {
      if (isPlayable(city)) {
        onEnterCity(city.id);
        return;
      }
      // 不可玩：绝不进入不存在的舞台，改为抖一下提示（800ms 后自动复位）
      setBlockedId(city.id);
      if (blockTimer.current) window.clearTimeout(blockTimer.current);
      blockTimer.current = window.setTimeout(() => setBlockedId((id) => (id === city.id ? null : id)), 800);
    },
    [onEnterCity],
  );
  // 卸载时清掉复位定时器，避免卸载后再更新状态
  const blockTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (blockTimer.current) window.clearTimeout(blockTimer.current);
    },
    [],
  );

  const moveFocus = useCallback(
    (fromId: string, delta: number) => {
      const i = ordered.findIndex((c) => c.id === fromId);
      const next = ordered[i + delta];
      if (!next) return;
      refs.current[next.id]?.focus();
      setActiveId(next.id);
    },
    [ordered],
  );

  return (
    <div className="sandbox" data-testid="sandbox">
      {/* 底图：缺失时用 CSS 渐变画卷兜底，热点照常可用 */}
      {baseFailed ? (
        <div className="sandbox-base-placeholder" data-testid="sandbox-base-placeholder" aria-hidden>
          <Scenery />
          <span className="sandbox-placeholder-note">示意画卷（底图待交付）</span>
        </div>
      ) : (
        <img className="sandbox-base" src={sandboxConfig.world.base} alt="旅行画卷" onError={() => setBaseFailed(true)} draggable={false} />
      )}

      {/* 视差层：可选，失败就跳过 */}
      {!farFailed && (
        <img className="sandbox-layer far" src={sandboxConfig.world.layers.far} alt="" aria-hidden onError={() => setFarFailed(true)} draggable={false} />
      )}
      {!nearFailed && (
        <img className="sandbox-layer near" src={sandboxConfig.world.layers.near} alt="" aria-hidden onError={() => setNearFailed(true)} draggable={false} />
      )}

      <RouteLayer routes={routeItems} activeId={activeRouteId} />

      {/* 首屏引导：这是什么、哪些能进 */}
      <div className="sandbox-legend" data-testid="sandbox-legend">
        <h2 className="sandbox-title">旅行画卷</h2>
        <p className="sandbox-sub">选一座城，跟刘看山走进去</p>
        <ul className="sandbox-keys">
          <li className="key-open">
            <span className="key-dot" aria-hidden />
            可游玩
          </li>
          <li className="key-soon">
            <span className="key-dot" aria-hidden />
            即将开放
          </li>
        </ul>
      </div>

      <div className="sandbox-hotspots">
        {cities.map((c) => {
          const playable = isPlayable(c);
          const failed = landmarkFailed[c.id];
          return (
            <button
              key={c.id}
              ref={(el) => {
                refs.current[c.id] = el;
              }}
              type="button"
              className={`city-hotspot status-${c.status}`}
              style={{left: `${c.x * 100}%`, top: `${c.y * 100}%`}}
              data-city={c.id}
              data-active={activeId === c.id ? 'true' : undefined}
              data-blocked={blockedId === c.id ? 'true' : undefined}
              data-zooming={zoomingCityId === c.id ? 'true' : undefined}
              aria-disabled={playable ? undefined : 'true'}
              onMouseEnter={() => setActiveId(c.id)}
              onMouseLeave={() => setActiveId((id) => (id === c.id ? null : id))}
              onFocus={() => setActiveId(c.id)}
              onBlur={() => setActiveId((id) => (id === c.id ? null : id))}
              onClick={() => activate(c)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                  e.preventDefault();
                  moveFocus(c.id, 1);
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  moveFocus(c.id, -1);
                }
              }}
            >
              <span className="city-landmark">
                {failed ? (
                  <span className="city-motif" data-testid={`motif-${c.id}`} data-motif={c.placeholderMotif} aria-hidden />
                ) : (
                  <img src={c.landmark} alt="" aria-hidden onError={() => setLandmarkFailed((m) => ({...m, [c.id]: true}))} draggable={false} />
                )}
              </span>
              <span className="city-name">{c.name}</span>
              <span className="city-badge">{STATUS_BADGE[c.status]}</span>
            </button>
          );
        })}

        {/* 旅行者沿弯道行进；GIF 缺失时三级降级到可见的中性占位（D7） */}
        {tourRoute ? <Traveler route={tourRoute.route} progress={progress} /> : null}
      </div>

      {active ? (
        <aside
          className={`city-info status-${active.status}`}
          data-testid="city-info"
          // 卡片放在地标侧面（画卷左半边放右侧，右半边放左侧），城市靠上时也不会被画框切掉
          data-side={active.x < 0.6 ? 'right' : 'left'}
          style={{left: `${active.x * 100}%`, top: `${active.y * 100}%`}}
        >
          <h3 className="city-info-name">{active.name}</h3>
          <p className="city-info-tagline">{active.tagline}</p>
          <p className="city-info-intro">{active.intro}</p>
          {isPlayable(active) ? (
            <p className="city-info-cta" data-testid="city-info-cta">
              点击进入 ·{' '}
              {catalog
                .chaptersOf(active.id)
                .map((id) => chapterTitles.get(id) ?? id)
                .join(' / ')}
            </p>
          ) : active.tagline === STATUS_BADGE[active.status] ? null : (
            // tagline 已经写了“即将开放”时不再重复一枚同样的状态签
            <span className={`city-info-status status-${active.status}`}>{STATUS_BADGE[active.status]}</span>
          )}
        </aside>
      ) : null}
    </div>
  );
}
