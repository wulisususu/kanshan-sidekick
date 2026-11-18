import {useMemo, useState, useSyncExternalStore} from 'react';
import {EventCard} from './EventCard';
import type {JourneyController} from './controller';
import {RouteLayer} from '../sandbox/RouteLayer';
import {Traveler} from '../sandbox/Traveler';
import {journeyRoute} from '../sandbox/journeyRoute';
import {catalog as defaultCatalog, type Catalog} from '../catalog';

type Props = {
  /** 旅程状态的持有者：面板卸载不丢状态 */
  controller: JourneyController;
  onClose: () => void;
  offlineNotice?: string;
  /** 在线时的数据来源说明（由会话的 dataMode 得出，如「Mock 后端（示意数据）」） */
  serviceLabel?: string;
  /** 城市目录（默认应用目录） */
  catalog?: Catalog;
};

/**
 * 旅程面板（F6，I1 修订）。只负责渲染与派发：状态在 JourneyController 里。
 * 路线与行进动画直接复用 F3B 的 RouteLayer / Traveler。
 */
export function JourneyPanel({controller, onClose, offlineNotice, serviceLabel, catalog = defaultCatalog}: Props) {
  const {view: state, busy, offline, offerOffline} = useSyncExternalStore(controller.subscribe, controller.getState);
  // 输入框是界面草稿；已有旅程时用旅程的起终点回填，否则取目录里的默认城市
  const defaults = catalog.defaultJourney();
  const [origin, setOrigin] = useState(state.origin || defaults.origin);
  const [destination, setDestination] = useState(state.destination || defaults.destination);
  const [transport, setTransport] = useState(state.transportRaw || '骑行');

  // 途经点按目录解析到画卷坐标；目录外的点插值并标“位置示意”，首尾未知的不画
  const route = useMemo(() => journeyRoute(state.plan?.waypoints.map((w) => w.name) ?? [], catalog), [state.plan, catalog]);
  const routeItems = route.items;

  const activeRoute = routeItems[Math.min(state.legIndex, routeItems.length - 1)] ?? null;
  // 行进进度：按已完成事件数在当前路段上推进，确认到达后走到终点
  const progress = state.phase === 'arrived' ? 1 : Math.min(0.9, 0.15 + state.completed.length * 0.25);
  const sourceBadge = offline ? offlineNotice ?? '离线演示脚本（非实时检索）' : serviceLabel ?? '实时服务';

  const setup = state.phase === 'idle' || state.phase === 'planning';
  const road = state.phase === 'onRoad' || state.phase === 'paused' || state.phase === 'arriving';

  return (
    <div className="journey-panel" data-testid="journey-panel" data-phase={state.phase} aria-busy={busy || undefined}>
      <RouteLayer routes={routeItems} activeId={activeRoute?.id ?? null} />
      {activeRoute ? <Traveler route={activeRoute.route} progress={progress} /> : null}

      {setup ? (
        <div className="journey-setup">
          <h3>想去哪儿？</h3>
          <div className="journey-fields">
            <label>
              从
              <input value={origin} aria-label="起点" list="journey-cities" onChange={(e) => setOrigin(e.target.value)} />
            </label>
            <label>
              到
              <input value={destination} aria-label="终点" list="journey-cities" onChange={(e) => setDestination(e.target.value)} />
            </label>
            <datalist id="journey-cities">
              {catalog.cities.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
            <label>
              怎么去
              <input
                value={transport}
                aria-label="交通方式"
                maxLength={20}
                placeholder="骑行 / 高铁 / 自驾…"
                onChange={(e) => setTransport(e.target.value)}
              />
            </label>
          </div>
          <button className="primary" onClick={() => void controller.plan(origin.trim(), destination.trim(), transport.trim())} disabled={state.phase === 'planning' || busy}>
            {state.phase === 'planning' ? '规划中…' : '出发'}
          </button>
          {state.error ? (
            <p className="journey-error" role="alert">
              {state.error}
            </p>
          ) : null}
          {offerOffline ? (
            <button className="ghost" onClick={() => controller.useOffline()}>
              用离线演示继续
            </button>
          ) : null}
          <button className="link" onClick={onClose}>
            回画卷
          </button>
        </div>
      ) : null}

      {road ? (
        <div className="journey-road">
          <div className="journey-meta">
            <span>
              {state.origin} → {state.destination} · {state.transportRaw}
            </span>
            <span className="journey-source" data-testid="journey-source-badge" data-offline={offline || undefined}>
              {sourceBadge}
            </span>
            {/* D6：没有可信估算时一个数字都不显示 */}
            {state.showEstimate ? (
              <span data-testid="journey-estimate">
                约 {state.plan!.distanceKm} 公里 · {state.plan!.daysApprox} 天
              </span>
            ) : (
              <span data-testid="journey-no-estimate">示意路线（无里程估算）</span>
            )}
          </div>
          {route.unplaced.length ? (
            <p className="journey-note" data-testid="journey-unplaced">
              {route.unplaced.join('、')} 不在画卷上，路线只画出已知的部分
            </p>
          ) : null}
          {route.approximate.length ? (
            <p className="journey-note" data-testid="journey-approximate">
              {route.approximate.join('、')} 的位置为示意
            </p>
          ) : null}

          {state.phase === 'arriving' ? (
            <p className="journey-waiting" data-testid="journey-arriving">
              正在确认到达…
            </p>
          ) : state.phase === 'paused' ? (
            <div className="journey-waiting">
              <p>旅程暂停中</p>
              <button className="primary" onClick={() => controller.resume()}>
                继续旅程
              </button>
            </div>
          ) : state.current ? (
            <>
              <EventCard
                event={state.current}
                busy={busy}
                offlineNotice={offline ? offlineNotice : null}
                onChoose={(optionId) => void controller.reply({choiceId: optionId})}
                onReplyText={(text) => void controller.reply({text})}
                onSkip={() => controller.skip()}
                onFastForward={() => void controller.arrive()}
              />
              {state.replyError ? (
                <p className="journey-error" role="alert" data-testid="journey-reply-error">
                  {state.replyError}（可以再点一次选项重试）
                </p>
              ) : null}
            </>
          ) : (
            <div className="journey-waiting">
              <p>{busy ? '看山在路上找故事…' : '在路上…'}</p>
              <button className="primary" onClick={() => void controller.nextEvent()} disabled={busy || !state.canRequestEvent}>
                看看路上发生了什么
              </button>
              <button className="link" onClick={() => void controller.arrive()} disabled={busy}>
                快进到达
              </button>
            </div>
          )}
          {state.error && state.phase !== 'arriving' ? (
            <p className="journey-error" role="alert" data-testid="journey-error">
              {state.error}
            </p>
          ) : null}
          <button className="link" onClick={onClose}>
            回画卷
          </button>
        </div>
      ) : null}

      {state.phase === 'arrived' ? (
        <div className="journey-arrived" data-testid="journey-arrived">
          <h3>到了 · {state.destination}</h3>
          <p>
            一路上回应了 {state.answeredCount} 件事，跳过 {state.skippedCount} 件。
          </p>
          <button className="ghost" onClick={() => controller.reset()}>
            再规划一段
          </button>
          <button className="primary" onClick={onClose}>
            回画卷
          </button>
        </div>
      ) : null}
    </div>
  );
}
