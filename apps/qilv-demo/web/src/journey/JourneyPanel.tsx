import {useCallback, useMemo, useReducer, useState} from 'react';
import {createJourneyState, journeyReducer} from './machine';
import {EventCard} from './EventCard';
import {RouteLayer, type RouteItem} from '../sandbox/RouteLayer';
import {Traveler} from '../sandbox/Traveler';
import {buildRoute, type Pt} from '../sandbox/routes';
import {sandboxConfig} from '../sandbox/Sandbox';
import type {QilvApiClient} from '../api/QilvApiClient';
import {shouldFallbackOffline} from '../api/offlineFallback';
import type {QilvEventData} from '../api/types';

type Props = {
  client: QilvApiClient;
  onClose: () => void;
  /** API 不可用时的内置事件脚本，保证演示闭环 */
  offlineEvents?: QilvEventData[];
  offlineNotice?: string;
};

const cityPt = (name: string): Pt => {
  const c = sandboxConfig.cities.find((x) => x.name === name);
  return c ? {x: c.x, y: c.y} : {x: 0.5, y: 0.5};
};

/**
 * 旅程面板（F6）。
 *
 * 叠在沙盘之上：路线与行进动画直接复用 F3B 的 RouteLayer / Traveler，
 * 这里只做玩法——规划、事件、回应、到达。
 */
export function JourneyPanel({client, onClose, offlineEvents = [], offlineNotice}: Props) {
  const [state, dispatch] = useReducer(journeyReducer, undefined, createJourneyState);
  const [origin, setOrigin] = useState('南京');
  const [destination, setDestination] = useState('杭州');
  const [transport, setTransport] = useState('骑行');
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);

  // 路线：起终点取沙盘坐标，几何交给 F3B 的纯函数
  const routeItems: RouteItem[] = useMemo(() => {
    if (!state.plan) return [];
    const names = state.plan.waypoints.map((w) => w.name);
    const items: RouteItem[] = [];
    for (let i = 0; i < names.length - 1; i++) {
      items.push({
        id: `leg-${i}`,
        route: buildRoute(cityPt(names[i]), cityPt(names[i + 1]), 0.3),
        label: `${names[i]} → ${names[i + 1]}`,
      });
    }
    return items;
  }, [state.plan]);

  const activeRoute = routeItems[Math.min(state.legIndex, routeItems.length - 1)] ?? null;
  // 行进进度：按已完成事件数在当前路段上推进，到达时走到终点
  const progress = state.phase === 'arrived' ? 1 : Math.min(0.9, 0.15 + state.completed.length * 0.25);

  const plan = useCallback(async () => {
    if (state.phase === 'planning') return;
    dispatch({type: 'PLAN', origin, destination, transport});
    setBusy(true);
    try {
      const data = await client.planJourney({origin, destination, transport});
      dispatch({type: 'PLANNED', plan: data});
    } catch (err) {
      if (shouldFallbackOffline(err)) {
        setOffline(true);
        // 离线也要能跑完：用沙盘坐标拼一条示意路线，估算一律为 null
        dispatch({
          type: 'PLANNED',
          plan: {
            journeyId: 'offline',
            distanceKm: null,
            daysApprox: null,
            waypoints: [
              {name: origin, lat: 0, lng: 0},
              {name: destination, lat: 0, lng: 0},
            ],
            transport: {raw: transport, category: 'other'},
            routeForDisplay: {points: [[0, 0], [1, 1]]},
            capturedAt: new Date().toISOString(),
            disclaimer: '离线示意路线，不含里程与天数估算。',
          },
        });
      } else {
        dispatch({type: 'PLAN_FAILED', message: (err as Error).message});
      }
    } finally {
      setBusy(false);
    }
  }, [client, destination, origin, state.phase, transport]);

  const nextEvent = useCallback(async () => {
    if (!state.canRequestEvent || !state.journeyId) return;
    setBusy(true);
    try {
      if (offline) {
        const ev = offlineEvents[state.completed.length % Math.max(1, offlineEvents.length)];
        if (ev) dispatch({type: 'EVENT_ARRIVED', event: ev});
        return;
      }
      const created = await client.createJourneyEvent({
        journeyId: state.journeyId,
        legIndex: state.legIndex,
        excludeEventIds: state.completed.map((c) => c.eventId),
      });
      const ev = await client.collectEvent(created.taskId);
      if (ev) dispatch({type: 'EVENT_ARRIVED', event: ev});
    } catch (err) {
      const code = (err as {code?: string}).code;
      if (code === 'QILV_JOURNEY_ARRIVED') {
        dispatch({type: 'FAST_FORWARD'});
      } else if (shouldFallbackOffline(err)) {
        setOffline(true);
        const ev = offlineEvents[0];
        if (ev) dispatch({type: 'EVENT_ARRIVED', event: ev});
      }
    } finally {
      setBusy(false);
    }
  }, [client, offline, offlineEvents, state.canRequestEvent, state.completed, state.journeyId, state.legIndex]);

  const reply = useCallback(
    async (payload: {choiceId?: string; text?: string}) => {
      if (!state.current || !state.journeyId || busy) return;
      const eventId = state.current.eventId;
      setBusy(true);
      try {
        if (offline) {
          dispatch({type: 'REPLIED', eventId, reply: '记下了。', nextLegIndex: state.legIndex + 1, finished: false});
          return;
        }
        const r = await client.replyEvent({journeyId: state.journeyId, eventId, ...payload});
        dispatch({type: 'REPLIED', eventId, reply: r.reply, nextLegIndex: r.nextLegIndex, finished: r.finished});
      } catch {
        // 回应失败不该把人卡在事件里，按跳过处理
        dispatch({type: 'SKIP'});
      } finally {
        setBusy(false);
      }
    },
    [busy, client, offline, state.current, state.journeyId, state.legIndex],
  );

  const finish = useCallback(async () => {
    dispatch({type: 'FAST_FORWARD'});
    if (!state.journeyId || offline) return;
    try {
      const data = await client.arrive({journeyId: state.journeyId});
      dispatch({type: 'ARRIVED', answeredCount: data.answeredCount, skippedCount: data.skippedCount});
    } catch {
      // 到达统计拿不到不影响闭环
    }
  }, [client, offline, state.journeyId]);

  return (
    <div className="journey-panel" data-testid="journey-panel" data-phase={state.phase}>
      <RouteLayer routes={routeItems} activeId={activeRoute?.id ?? null} />
      {activeRoute ? <Traveler route={activeRoute.route} progress={progress} /> : null}

      {state.phase === 'idle' || state.phase === 'planning' ? (
        <div className="journey-setup">
          <h3>想去哪儿？</h3>
          <div className="journey-fields">
            <label>
              从
              <input value={origin} aria-label="起点" onChange={(e) => setOrigin(e.target.value)} />
            </label>
            <label>
              到
              <input value={destination} aria-label="终点" onChange={(e) => setDestination(e.target.value)} />
            </label>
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
          <button className="primary" onClick={plan} disabled={state.phase === 'planning'}>
            {state.phase === 'planning' ? '规划中…' : '出发'}
          </button>
          {state.error ? <p className="journey-error">{state.error}</p> : null}
          <button className="link" onClick={onClose}>
            回画卷
          </button>
        </div>
      ) : null}

      {state.phase === 'onRoad' || state.phase === 'paused' ? (
        <div className="journey-road">
          <div className="journey-meta">
            <span>
              {state.origin} → {state.destination} · {state.transportRaw}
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

          {state.current ? (
            <EventCard
              event={state.current}
              busy={busy}
              offlineNotice={offline ? offlineNotice : null}
              onChoose={(optionId) => reply({choiceId: optionId})}
              onReplyText={(text) => reply({text})}
              onSkip={() => dispatch({type: 'SKIP'})}
              onFastForward={finish}
            />
          ) : (
            <div className="journey-waiting">
              <p>在路上…</p>
              <button className="primary" onClick={nextEvent} disabled={busy || !state.canRequestEvent}>
                看看路上发生了什么
              </button>
              <button className="link" onClick={finish}>
                快进到达
              </button>
            </div>
          )}
          <button className="link" onClick={onClose}>
            回画卷
          </button>
        </div>
      ) : null}

      {state.phase === 'arrived' ? (
        <div className="journey-arrived" data-testid="journey-arrived">
          <h3>到了 · {state.destination}</h3>
          <p>
            一路上回应了 {state.completed.filter((c) => !c.skipped).length} 件事，跳过 {state.completed.filter((c) => c.skipped).length} 件。
          </p>
          <button className="primary" onClick={onClose}>
            回画卷
          </button>
        </div>
      ) : null}
    </div>
  );
}
