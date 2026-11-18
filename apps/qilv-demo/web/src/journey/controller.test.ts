import {describe, expect, it} from 'vitest';
import {JourneyController, memoryJourneyStorage} from './controller';
import {QilvApiClient} from '../api/QilvApiClient';
import {createMockTransport, type ScenarioKind} from '../api/mockTransport';
import {QilvApiError, type QilvEventData} from '../api/types';
import type {QilvTransport} from '../api/transport';

const offlineEvent: QilvEventData = {
  eventId: 'off_1',
  theme: 'scenery',
  narrative: [{text: '离线脚本里的一段路。', kind: 'staged', sourceIds: []}],
  options: [{optionId: 'a', label: '继续'}, {optionId: 'b', label: '歇会儿'}],
  sources: [],
};

const make = (transport: QilvTransport, storage = memoryJourneyStorage()) =>
  new JourneyController({client: new QilvApiClient(transport, {reconnectDelayMs: 0}), offlineEvents: [offlineEvent], storage});

const mock = (kind: ScenarioKind) => createMockTransport({kind});

/** 每个方法都返回指定错误的传输层 */
const failingWith = (err: unknown, okPaths: string[] = []): QilvTransport & {calls: string[]} => {
  const base = createMockTransport({kind: 'event-ok'});
  const calls: string[] = [];
  return {
    calls,
    post: async (path, body, opts) => {
      calls.push(path);
      if (okPaths.some((p) => path.endsWith(p))) return base.post(path, body, opts);
      throw err;
    },
    get: async () => {
      throw err;
    },
    openStream: base.openStream,
  };
};

const onRoad = async (c: JourneyController) => {
  await c.plan('南京', '杭州', '骑行');
  expect(c.getState().view.phase).toBe('onRoad');
};

describe('JourneyController：旅程状态独立于面板组件', () => {
  it('规划 → 事件 → 回应 → 快进（服务端确认后才 arrived）', async () => {
    const c = make(mock('event-ok'));
    await onRoad(c);
    await c.nextEvent();
    expect(c.getState().view.current?.eventId).toBe('ev_1');
    await c.reply({choiceId: 'opt_a'});
    expect(c.getState().view.completed).toHaveLength(1);
    const p = c.arrive();
    expect(c.getState().view.phase, '服务端确认前是 arriving').toBe('arriving');
    await p;
    expect(c.getState().view.phase).toBe('arrived');
    expect(c.getState().view.skippedCount).toBe(1); // 来自服务端统计
  });

  it('并发调用（连点）只发一次请求', async () => {
    const t = mock('event-ok');
    const c = make(t);
    await Promise.all([c.plan('南京', '杭州', '骑行'), c.plan('南京', '杭州', '骑行')]);
    await Promise.all([c.nextEvent(), c.nextEvent()]);
    expect(t.calls.filter((x) => x.path.endsWith('/journey/plan'))).toHaveLength(1);
    expect(t.calls.filter((x) => x.path.endsWith('/journey/event'))).toHaveLength(1);
  });

  it('状态持久化：新建控制器（页面刷新 / 面板重开）恢复同一段旅程', async () => {
    const storage = memoryJourneyStorage();
    const c1 = make(mock('event-ok'), storage);
    await onRoad(c1);
    await c1.nextEvent();
    const c2 = make(mock('event-ok'), storage);
    const v = c2.getState().view;
    expect(v.phase).toBe('onRoad');
    expect(v.journeyId).toBe('jny_mock_1');
    expect(v.current?.eventId).toBe('ev_1');
  });

  it('恢复时处在 arriving：重新确认到达（到达接口幂等）', async () => {
    const storage = memoryJourneyStorage();
    const c1 = make(failingWith(new QilvApiError('NETWORK_ERROR', 0), ['/journey/plan']), storage);
    await onRoad(c1);
    // 模拟到达请求发出后页面被关：直接写入 arriving
    storage.save({...storage.load()!, core: {...storage.load()!.core, phase: 'arriving'}});
    const t = mock('arrive-ok');
    const c2 = make(t, storage);
    await c2.ready;
    expect(t.calls.some((x) => x.path.endsWith('/journey/arrive'))).toBe(true);
    expect(c2.getState().view.phase).toBe('arrived');
  });

  it('恢复时有未取回的事件任务：按 taskId 从快照 / 事件流取回，不重复创建', async () => {
    const storage = memoryJourneyStorage();
    const c1 = make(mock('event-ok'), storage);
    await onRoad(c1);
    storage.save({...storage.load()!, pendingEventTaskId: 'tsk_mock_1'});
    const t = mock('event-ok');
    const c2 = make(t, storage);
    await c2.ready;
    expect(c2.getState().view.current?.eventId).toBe('ev_1');
    expect(t.calls.filter((x) => x.path.endsWith('/journey/event'))).toHaveLength(0);
    expect(storage.load()!.pendingEventTaskId).toBeNull();
  });

  it('恢复时处在 planning（请求结果已丢失）→ 回到 idle 并提示重新出发', () => {
    const storage = memoryJourneyStorage();
    storage.save({core: {...make(mock('event-ok')).getState().view, phase: 'planning'}, offline: false, pendingEventTaskId: null});
    expect(make(mock('event-ok'), storage).getState().view.phase).toBe('idle');
  });

  it('reset 清空状态与存储', async () => {
    const storage = memoryJourneyStorage();
    const c = make(mock('event-ok'), storage);
    await onRoad(c);
    c.reset();
    expect(c.getState().view.phase).toBe('idle');
    expect(storage.load()).toBeNull();
  });
});

describe('回应失败：可重试，不悄悄当作跳过', () => {
  it('回应请求失败 → REPLY_FAILED，事件保留；重试用同一个 Idempotency-Key', async () => {
    const base = mock('event-ok');
    let fail = true;
    const keys: (string | undefined)[] = [];
    const t: QilvTransport = {
      ...base,
      post: async (path, body, opts) => {
        if (path.endsWith('/journey/reply')) {
          keys.push(opts?.idempotencyKey);
          if (fail) throw new QilvApiError('NETWORK_ERROR', 0);
        }
        return base.post(path, body, opts);
      },
    };
    const c = make(t);
    await onRoad(c);
    await c.nextEvent();
    await c.reply({choiceId: 'opt_a'});
    const v = c.getState().view;
    expect(v.current?.eventId).toBe('ev_1');
    expect(v.completed).toHaveLength(0);
    expect(v.replyError).toBeTruthy();
    fail = false;
    await c.reply({choiceId: 'opt_a'});
    expect(c.getState().view.completed).toHaveLength(1);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it('服务端已处理回应但响应丢失 → 刷新重建控制器 → 用同一个 Key 重试，恢复第一次的回应（不是 409）', async () => {
    // 模拟服务端：按 Idempotency-Key 回放；同一事件换 key 再回应 → 409 QILV_EVENT_ANSWERED
    const base = mock('event-ok');
    const answered = new Map<string, {key: string; data: unknown}>();
    let dropNextResponse = true;
    const keys: (string | undefined)[] = [];
    const t: QilvTransport = {
      ...base,
      post: async (path, body, opts) => {
        if (!path.endsWith('/journey/reply')) return base.post(path, body, opts);
        const key = opts?.idempotencyKey;
        keys.push(key);
        const eventId = (body as {eventId: string}).eventId;
        const prev = answered.get(eventId);
        if (prev) {
          if (prev.key === key) return prev.data as never;
          throw new QilvApiError('QILV_EVENT_ANSWERED', 409, '这个路上事件已经回应过了', {fromServer: true});
        }
        const data = {reply: '第一次的回应', nextLegIndex: 1, finished: false};
        answered.set(eventId, {key: key ?? '', data});
        if (dropNextResponse) {
          dropNextResponse = false;
          throw new QilvApiError('NETWORK_ERROR', 0); // 服务端成功了，客户端没收到响应
        }
        return data as never;
      },
    };
    const storage = memoryJourneyStorage();
    const c1 = make(t, storage);
    await onRoad(c1);
    await c1.nextEvent();
    await c1.reply({choiceId: 'opt_a'});
    expect(c1.getState().view.replyError, '第一次：客户端只看到网络错误').toBeTruthy();

    // 刷新页面：新控制器从存储恢复
    const c2 = make(t, storage);
    expect(c2.getState().view.current?.eventId).toBe('ev_1');
    await c2.reply({choiceId: 'opt_a'});
    const v = c2.getState().view;
    expect(keys[1], '刷新后必须沿用第一次的 Idempotency-Key').toBe(keys[0]);
    expect(v.replyError).toBeNull();
    expect(v.completed).toEqual([{eventId: 'ev_1', reply: '第一次的回应', skipped: false}]);
    expect(v.legIndex).toBe(1);
  });

  it('回应成功后清掉持久化的 Key；reset 也清空', async () => {
    const storage = memoryJourneyStorage();
    const c = make(mock('event-ok'), storage);
    await onRoad(c);
    await c.nextEvent();
    await c.reply({choiceId: 'opt_a'});
    expect(storage.load()!.replyKeys ?? {}).toEqual({});
    await c.nextEvent();
    c.reset();
    expect(storage.load()).toBeNull();
  });

  it('旧版存储里没有 replyKeys 字段：照常恢复', () => {
    const storage = memoryJourneyStorage();
    const view = make(mock('event-ok')).getState().view;
    storage.save({core: {...view, phase: 'onRoad', journeyId: 'jny_old'}, offline: false, pendingEventTaskId: null} as never);
    expect(make(mock('event-ok'), storage).getState().view.journeyId).toBe('jny_old');
  });

  it('持久化的旅程状态里没有会话 token', async () => {
    const storage = memoryJourneyStorage();
    const c = make(mock('event-ok'), storage);
    await onRoad(c);
    await c.nextEvent();
    const text = JSON.stringify(storage.load());
    expect(text).not.toMatch(/token|Bearer|sessionToken/i);
  });

  it('到达请求失败 → 回到 onRoad 并带错误', async () => {
    const c = make(failingWith(new QilvApiError('NETWORK_ERROR', 0), ['/journey/plan']));
    await onRoad(c);
    await c.arrive();
    expect(c.getState().view.phase).toBe('onRoad');
    expect(c.getState().view.error).toBeTruthy();
  });
});

describe('离线与真实模式明确区分', () => {
  it('后端不可达（NETWORK_ERROR）→ 自动离线，并标记 offline', async () => {
    const c = make(failingWith(new QilvApiError('NETWORK_ERROR', 0)));
    await onRoad(c);
    expect(c.getState().offline).toBe(true);
    expect(c.getState().view.journeyId).toBe('offline');
    expect(c.getState().view.showEstimate).toBe(false);
  });

  it('后端业务错误（额度用尽）→ 不自动离线：显示错误，提供“用离线演示继续”', async () => {
    const c = make(failingWith(new QilvApiError('QUOTA_EXHAUSTED', 429, '今日额度已用完', {fromServer: true})));
    await c.plan('南京', '杭州', '骑行');
    const s = c.getState();
    expect(s.view.phase).toBe('idle');
    expect(s.view.error).toContain('额度');
    expect(s.offline).toBe(false);
    expect(s.offerOffline).toBe(true);
    c.useOffline();
    expect(c.getState().offline).toBe(true);
    expect(c.getState().view.phase).toBe('onRoad');
  });

  it('未知城市 → 只提示错误，不提供离线', async () => {
    const c = make(failingWith(new QilvApiError('QILV_UNKNOWN_CITY', 404, '看山还没去过这个地方', {fromServer: true})));
    await c.plan('火星', '杭州', '骑行');
    expect(c.getState().view.error).toContain('没去过');
    expect(c.getState().offerOffline).toBe(false);
  });

  it('真实旅程途中断网：事件请求报错可重试，不混入离线事件', async () => {
    const c = make(failingWith(new QilvApiError('NETWORK_ERROR', 0), ['/journey/plan']));
    await onRoad(c);
    await c.nextEvent();
    const s = c.getState();
    expect(s.offline).toBe(false);
    expect(s.view.current).toBeNull();
    expect(s.view.error).toBeTruthy();
  });

  it('事件任务失败（task.error）→ 显示失败原因，不显示事件', async () => {
    const c = make(mock('task-error'));
    await onRoad(c);
    await c.nextEvent();
    expect(c.getState().view.current).toBeNull();
    expect(c.getState().view.error).toContain('不可用');
  });

  it('创建事件时服务端说已到达 → 走到达确认，不留在路上', async () => {
    const c = make(failingWith(new QilvApiError('QILV_JOURNEY_ARRIVED', 409, '已到达', {fromServer: true}), ['/journey/plan', '/journey/arrive']));
    await onRoad(c);
    await c.nextEvent();
    expect(c.getState().view.phase).toBe('arrived');
  });
});
