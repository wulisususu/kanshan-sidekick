import {QilvApiError, type SourceCard} from './types';
import type {QilvTransport, RequestOptions, StreamHandlers} from './transport';

/**
 * 前端单测用的传输替身。帧格式与后端 core/tasks/sse.ts 完全一致：
 *   id: {taskId}:{seq}
 *   event: {type}
 *   data: {TaskEventEnvelope JSON}
 * —— data 是完整信封，业务数据在 envelope.data 里。
 * 注意：它只用于单测；联调必须走真实 Fastify（见 src/integration/*.live.test.ts）。
 */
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
  | 'close-without-terminal'
  | 'close-without-terminal-then-done'
  | 'replay-duplicates'
  | 'foreign-envelope'
  | 'task-error'
  | 'task-cancelled'
  | 'plan-null-estimate'
  | 'plan-with-estimate'
  | 'journey-arrived'
  | 'event-ok'
  | 'event-staged'
  | 'event-none'
  | 'reply-ok'
  | 'arrive-ok';

export type Scenario = {kind: ScenarioKind};

export type MockCall = {
  kind: 'post' | 'get' | 'stream';
  path: string;
  body?: unknown;
  lastEventId?: string;
  opts?: RequestOptions;
};

export type MockTransport = QilvTransport & {calls: MockCall[]};

export const MOCK_TASK_ID = 'tsk_mock_1';

const src = (title: string): SourceCard => ({
  title,
  url: `https://www.zhihu.com/question/1/answer/${encodeURIComponent(title)}`,
  authorName: null,
  voteUpCount: null,
  excerpt: null,
  capturedAt: null,
});

export const MOCK_SOURCES: SourceCard[] = [src('断桥残雪介绍'), src('西湖游记')];

/** sourceIds 引用来源卡 url（与后端一致） */
export const MOCK_LINES = [
  {index: 0, text: '到杭州了，先看断桥。', kind: 'link' as const, sourceIds: [] as string[]},
  {index: 1, text: '断桥是单孔石拱桥，拱跨 6.1 米。', kind: 'fact' as const, sourceIds: [MOCK_SOURCES[0].url]},
  {index: 2, text: '有人说雪后看最好。', kind: 'story' as const, sourceIds: [MOCK_SOURCES[1].url]},
];

type Frame = {id: string; event: string; data: string};

/** 按后端格式造一帧：data 为完整 TaskEventEnvelope */
export const envelopeFrame = (taskId: string, seq: number, type: string, data: unknown): Frame => {
  const eventId = `${taskId}:${seq}`;
  return {id: eventId, event: type, data: JSON.stringify({eventId, taskId, type, occurredAt: '2026-11-18T00:00:00Z', data})};
};

const taskCreated = (journeyId: string | null = null) => ({
  taskId: MOCK_TASK_ID,
  status: 'submitting',
  kind: 'qilv',
  createdAt: '2026-11-18T00:00:00Z',
  journeyId,
});

/** 把帧按微任务顺序推给订阅者，模拟流式到达 */
const emit = (handlers: StreamHandlers, frames: Frame[], done: 'close' | 'error', errCode?: string, errStatus = 0) => {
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
    else handlers.onError(new QilvApiError(errCode ?? 'NETWORK_ERROR', errStatus, undefined, {fromServer: errStatus > 0}));
  })();
  return () => {
    cancelled = true;
  };
};

export function createMockTransport(scenario: Scenario): MockTransport {
  const calls: MockCall[] = [];
  let streamAttempt = 0;
  const T = MOCK_TASK_ID;
  const f = (seq: number, type: string, data: unknown) => envelopeFrame(T, seq, type, data);

  // seq 1..3 台词，4 来源，5 终态
  const lineFrames = MOCK_LINES.map((l, i) => f(i + 1, 'qilv.line', l));
  const sourcesFrame = f(4, 'qilv.sources', {sources: MOCK_SOURCES});
  const doneFrame = (seq = 5) => f(seq, 'task.done', {status: 'succeeded', finishedAt: '2026-11-18T00:00:03Z'});

  const post = async <T,>(path: string, body: unknown, opts?: RequestOptions): Promise<T> => {
    calls.push({kind: 'post', path, body, opts});

    if (path.endsWith('/qilv/narrate') || path.endsWith('/qilv/journey/event')) {
      if (scenario.kind === 'unauthorized') throw new QilvApiError('AUTH_REQUIRED', 401, undefined, {fromServer: true});
      if (scenario.kind === 'quota') throw new QilvApiError('QUOTA_EXHAUSTED', 429, undefined, {fromServer: true});
      if (scenario.kind === 'journey-arrived') throw new QilvApiError('QILV_JOURNEY_ARRIVED', 409, undefined, {fromServer: true});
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

    if (path.endsWith('/cancel')) return {taskId: T, status: 'cancelled', updatedAt: '2026-11-18T00:00:01Z'} as T;
    throw new QilvApiError('INTERNAL_ERROR', 500, `mock 未实现 ${path}`);
  };

  const get = async <T,>(path: string): Promise<T> => {
    calls.push({kind: 'get', path});
    if (scenario.kind === 'close-without-terminal') {
      // 任务仍在服务端运行：不能被当成成功
      return {taskId: T, status: 'running', qilvNarration: {lines: MOCK_LINES.slice(0, 1)}, qilvEvent: null, sources: [], error: null, lastEventId: `${T}:1`} as T;
    }
    // 任务快照：游标过期后用它补齐
    return {
      taskId: T,
      status: 'succeeded',
      qilvNarration: {lines: MOCK_LINES},
      qilvEvent: null,
      sources: MOCK_SOURCES,
      error: null,
      lastEventId: `${T}:5`,
    } as T;
  };

  const openStream = (path: string, lastEventId: string | undefined, handlers: StreamHandlers) => {
    calls.push({kind: 'stream', path, lastEventId});
    streamAttempt += 1;

    switch (scenario.kind) {
      case 'narrate-ok':
        return emit(handlers, [...lineFrames, sourcesFrame, doneFrame()], 'close');

      case 'narrate-out-of-order':
        // 事件 id 仍递增，但台词 index 乱序（服务端不保证 index 与 seq 同序）
        return emit(handlers, [f(1, 'qilv.line', MOCK_LINES[2]), f(2, 'qilv.line', MOCK_LINES[0]), f(3, 'qilv.line', MOCK_LINES[1]), sourcesFrame, doneFrame()], 'close');

      case 'narrate-empty':
        return emit(handlers, [f(1, 'task.status', {status: 'running', stage: 'searching'}), doneFrame(2)], 'close');

      case 'narrate-slow':
        // 永不推送，用于验证中止
        return () => {};

      case 'duplicate-lines':
        // 同一 index 出现在两个不同事件里：按 index 去重
        return emit(handlers, [lineFrames[0], f(2, 'qilv.line', MOCK_LINES[0]), f(3, 'qilv.line', MOCK_LINES[1]), sourcesFrame, doneFrame()], 'close');

      case 'drop-then-resume':
        if (streamAttempt === 1) return emit(handlers, [lineFrames[0], lineFrames[1]], 'error');
        return emit(handlers, [lineFrames[2], sourcesFrame, doneFrame()], 'close');

      case 'replay-duplicates':
        // 重连后服务端从游标之前开始重放（或代理重复投递）：同 eventId 只处理一次
        if (streamAttempt === 1) return emit(handlers, [lineFrames[0], lineFrames[1]], 'close');
        return emit(handlers, [lineFrames[0], lineFrames[1], lineFrames[2], sourcesFrame, doneFrame()], 'close');

      case 'cursor-expired':
        if (streamAttempt === 1) return emit(handlers, [lineFrames[0]], 'error');
        return emit(handlers, [], 'error', 'EVENT_CURSOR_EXPIRED', 409);

      case 'close-without-terminal':
        // 每次都只给一句就关闭：从未见到终态
        return emit(handlers, streamAttempt === 1 ? [lineFrames[0]] : [], 'close');

      case 'close-without-terminal-then-done':
        if (streamAttempt === 1) return emit(handlers, [lineFrames[0]], 'close');
        return emit(handlers, [lineFrames[1], lineFrames[2], sourcesFrame, doneFrame()], 'close');

      case 'foreign-envelope':
        // 信封 taskId 与订阅不符的帧必须丢弃；心跳注释被解析器丢弃，这里用一个空 data 的坏帧代替
        return emit(
          handlers,
          [envelopeFrame('tsk_someone_else', 1, 'qilv.line', {index: 9, text: '别人的台词', kind: 'link', sourceIds: []}), {id: '', event: '', data: '{bad json'}, lineFrames[0], sourcesFrame, doneFrame()],
          'close',
        );

      case 'task-error':
        return emit(handlers, [lineFrames[0], f(2, 'task.error', {code: 'UPSTREAM_UNAVAILABLE', message: '讲解模型暂时不可用，稍后再试', retryable: true})], 'close');

      case 'task-cancelled':
        return emit(handlers, [lineFrames[0], f(2, 'task.done', {status: 'cancelled', finishedAt: '2026-11-18T00:00:01Z'})], 'close');

      case 'event-ok':
      case 'event-staged': {
        const narrative =
          scenario.kind === 'event-staged'
            ? [
                {text: '路边下起了雨。', kind: 'staged' as const, sourceIds: []},
                {text: '有人说这段路雨天容易打滑。', kind: 'story' as const, sourceIds: [MOCK_SOURCES[1].url]},
              ]
            : [{text: '骑到半路遇上一场太阳雨。', kind: 'story' as const, sourceIds: [MOCK_SOURCES[1].url]}];
        return emit(
          handlers,
          [
            f(1, 'qilv.event', {
              eventId: 'ev_1',
              theme: 'condition',
              narrative,
              options: [
                {optionId: 'opt_a', label: '找地方躲雨'},
                {optionId: 'opt_b', label: '冒雨继续'},
              ],
              sources: MOCK_SOURCES,
            }),
            doneFrame(2),
          ],
          'close',
        );
      }

      case 'event-none':
        // 生成期间旅程已被快进到达：任务成功但没有事件
        return emit(handlers, [f(1, 'task.status', {status: 'running', stage: 'searching'}), doneFrame(2)], 'close');

      default:
        return emit(handlers, [doneFrame(1)], 'close');
    }
  };

  return {post, get, openStream, calls};
}
