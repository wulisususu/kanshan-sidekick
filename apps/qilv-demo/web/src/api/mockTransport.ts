import {QilvApiError, type SourceCard} from './types';
import type {QilvTransport, StreamHandlers} from './transport';

/** 八个验收剧本 + 若干补充剧本 */
export type ScenarioKind =
  | 'narrate-ok'
  | 'narrate-out-of-order'
  | 'narrate-empty'
  | 'narrate-slow'
  | 'duplicate-lines'
  | 'unauthorized'
  | 'quota'
  | 'drop-then-resume'
  | 'cursor-expired'
  | 'plan-null-estimate'
  | 'plan-with-estimate'
  | 'journey-arrived'
  | 'event-ok'
  | 'event-staged'
  | 'reply-ok'
  | 'arrive-ok';

export type Scenario = {kind: ScenarioKind};

export type MockCall = {
  kind: 'post' | 'get' | 'stream';
  path: string;
  body?: unknown;
  lastEventId?: string;
};

export type MockTransport = QilvTransport & {calls: MockCall[]};

const src = (title: string): SourceCard => ({
  title,
  url: `https://www.zhihu.com/answer/${encodeURIComponent(title)}`,
  authorName: null,
  voteUpCount: null,
  excerpt: null,
  capturedAt: null,
});

const SOURCES: SourceCard[] = [src('断桥残雪介绍'), src('西湖游记')];

const LINES = [
  {index: 0, text: '到杭州了，先看断桥。', kind: 'link' as const, sourceIds: []},
  {index: 1, text: '断桥是单孔石拱桥，拱跨 6.1 米。', kind: 'fact' as const, sourceIds: ['s0']},
  {index: 2, text: '有人说雪后看最好。', kind: 'story' as const, sourceIds: ['s1']},
];

const frame = (id: string, event: string, data: unknown) => ({id, event, data: JSON.stringify(data)});

const taskCreated = (journeyId: string | null = null) => ({
  taskId: 'tsk_mock_1',
  status: 'submitting',
  kind: 'qilv',
  createdAt: '2026-11-18T00:00:00Z',
  journeyId,
});

/** 把帧按微任务顺序推给订阅者，模拟流式到达 */
const emit = (handlers: StreamHandlers, frames: {id: string; event: string; data: string}[], done: 'close' | 'error', errCode?: string) => {
  let cancelled = false;
  (async () => {
    for (const f of frames) {
      await Promise.resolve();
      if (cancelled) return;
      handlers.onFrame(f);
    }
    await Promise.resolve();
    if (cancelled) return;
    if (done === 'close') handlers.onClose();
    else handlers.onError(new QilvApiError(errCode ?? 'NETWORK', 0));
  })();
  return () => {
    cancelled = true;
  };
};

export function createMockTransport(scenario: Scenario): MockTransport {
  const calls: MockCall[] = [];
  let streamAttempt = 0;

  const post = async <T,>(path: string, body: unknown): Promise<T> => {
    calls.push({kind: 'post', path, body});

    if (path.endsWith('/qilv/narrate') || path.endsWith('/qilv/journey/event')) {
      if (scenario.kind === 'unauthorized') throw new QilvApiError('UNAUTHORIZED', 401);
      if (scenario.kind === 'quota') throw new QilvApiError('QUOTA_EXHAUSTED', 429);
      if (scenario.kind === 'journey-arrived') throw new QilvApiError('QILV_JOURNEY_ARRIVED', 409);
      const jid = path.endsWith('/journey/event') ? ((body as {journeyId: string}).journeyId ?? null) : null;
      return taskCreated(jid) as T;
    }

    if (path.endsWith('/qilv/journey/plan')) {
      const nullEstimate = scenario.kind === 'plan-null-estimate';
      return {
        journeyId: 'jny_mock_1',
        distanceKm: nullEstimate ? null : 248,
        daysApprox: nullEstimate ? null : 1.5,
        waypoints: [
          {name: '南京', lat: 32.06, lng: 118.8},
          {name: '杭州', lat: 30.26, lng: 120.15},
        ],
        transport: {raw: nullEstimate ? '骑行' : '高铁', category: nullEstimate ? 'ride' : 'rail'},
        routeForDisplay: {points: [[118.8, 32.06], [119.5, 31.2], [120.15, 30.26]]},
        capturedAt: '2026-11-18T00:00:00Z',
        disclaimer: '里程与天数为估算，不是导航结果。',
      } as T;
    }

    if (path.endsWith('/qilv/journey/reply')) {
      const b = body as {text?: string};
      return {reply: '好，记下了。', nextLegIndex: b.text ? 2 : 1, finished: Boolean(b.text)} as T;
    }

    if (path.endsWith('/qilv/journey/arrive')) {
      return {arrivedAt: '2026-11-18T02:00:00Z', answeredCount: 2, skippedCount: 1} as T;
    }

    if (path.endsWith('/cancel')) return undefined as T;
    throw new QilvApiError('INTERNAL_ERROR', 500, `mock 未实现 ${path}`);
  };

  const get = async <T,>(path: string): Promise<T> => {
    calls.push({kind: 'get', path});
    // 任务快照：游标过期后用它补齐
    return {
      taskId: 'tsk_mock_1',
      status: 'succeeded',
      qilvNarration: {lines: LINES},
      sources: SOURCES,
    } as T;
  };

  const openStream = (path: string, lastEventId: string | undefined, handlers: StreamHandlers) => {
    calls.push({kind: 'stream', path, lastEventId});
    streamAttempt += 1;

    const lineFrames = LINES.map((l, i) => frame(`evt-${i}`, 'qilv.line', l));
    const sourcesFrame = frame('evt-src', 'qilv.sources', {sources: SOURCES});
    const doneFrame = frame('evt-done', 'task.done', {status: 'succeeded'});
    // 心跳注释帧必须被解析器丢弃，这里混进去验证
    const heartbeat = {id: '', event: '', data: ''};

    switch (scenario.kind) {
      case 'narrate-ok':
        return emit(handlers, [...lineFrames, sourcesFrame, doneFrame], 'close');

      case 'narrate-out-of-order':
        return emit(handlers, [lineFrames[2], lineFrames[0], lineFrames[1], sourcesFrame, doneFrame], 'close');

      case 'narrate-empty':
        return emit(handlers, [frame('evt-s', 'task.status', {status: 'running'}), doneFrame], 'close');

      case 'narrate-slow':
        // 永不推送，用于验证中止
        return () => {};

      case 'duplicate-lines':
        return emit(handlers, [lineFrames[0], lineFrames[0], lineFrames[1], sourcesFrame, doneFrame], 'close');

      case 'drop-then-resume':
        if (streamAttempt === 1) {
          // 收到 evt-0、evt-1 后断开
          return emit(handlers, [lineFrames[0], lineFrames[1]], 'error');
        }
        return emit(handlers, [lineFrames[2], sourcesFrame, doneFrame], 'close');

      case 'cursor-expired':
        if (streamAttempt === 1) return emit(handlers, [lineFrames[0]], 'error');
        return emit(handlers, [], 'error', 'EVENT_CURSOR_EXPIRED');

      case 'event-ok':
      case 'event-staged': {
        const narrative =
          scenario.kind === 'event-staged'
            ? [
                {text: '路边下起了雨。', kind: 'staged' as const, sourceIds: []},
                {text: '有人说这段路雨天容易打滑。', kind: 'story' as const, sourceIds: ['s1']},
              ]
            : [{text: '骑到半路遇上一场太阳雨。', kind: 'story' as const, sourceIds: ['s1']}];
        return emit(
          handlers,
          [
            frame('evt-e', 'qilv.event', {
              eventId: 'ev_1',
              theme: 'condition',
              narrative,
              options: [
                {optionId: 'opt_a', label: '找地方躲雨'},
                {optionId: 'opt_b', label: '冒雨继续'},
              ],
              sources: SOURCES,
            }),
            doneFrame,
          ],
          'close',
        );
      }

      default:
        return emit(handlers, [heartbeat, doneFrame], 'close');
    }
  };

  return {post, get, openStream, calls};
}
