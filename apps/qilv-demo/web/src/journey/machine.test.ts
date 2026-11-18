import {describe, expect, it} from 'vitest';
import {createJourneyState, journeyReducer, type JourneyAction, type JourneyView} from './machine';
import type {QilvEventData, QilvJourneyPlanData} from '../api/types';

const run = (state: JourneyView, ...actions: JourneyAction[]) => actions.reduce((s, a) => journeyReducer(s, a), state);

const planData = (over: Partial<QilvJourneyPlanData> = {}): QilvJourneyPlanData => ({
  journeyId: 'jny_1',
  distanceKm: null,
  daysApprox: null,
  waypoints: [
    {name: '南京', lat: 32.06, lng: 118.8},
    {name: '杭州', lat: 30.26, lng: 120.15},
  ],
  transport: {raw: '骑行', category: 'ride'},
  routeForDisplay: {points: [[118.8, 32.06], [120.15, 30.26]]},
  capturedAt: '2026-11-18T00:00:00Z',
  disclaimer: '里程为估算，不是导航结果。',
  ...over,
});

const eventData = (over: Partial<QilvEventData> = {}): QilvEventData => ({
  eventId: 'ev_1',
  theme: 'scenery',
  narrative: [{text: '路边开着油菜花。', kind: 'story', sourceIds: ['https://www.zhihu.com/question/1/answer/1']}],
  options: [
    {optionId: 'opt_a', label: '停下来看看'},
    {optionId: 'opt_b', label: '继续赶路'},
  ],
  sources: [],
  ...over,
});

const planned = () =>
  run(createJourneyState(), {type: 'PLAN', origin: '南京', destination: '杭州', transport: '骑行'}, {type: 'PLANNED', plan: planData()});

describe('1. 规划', () => {
  it('初始为 idle', () => {
    expect(createJourneyState().phase).toBe('idle');
  });

  it('PLAN 进入 planning 并记下自由文本交通方式', () => {
    const s = run(createJourneyState(), {type: 'PLAN', origin: '南京', destination: '杭州', transport: '骑行'});
    expect(s.phase).toBe('planning');
    expect(s.origin).toBe('南京');
    expect(s.destination).toBe('杭州');
    expect(s.transportRaw).toBe('骑行');
  });

  it('规划失败回到 idle 并带上错误，不卡在 planning', () => {
    const s = run(
      createJourneyState(),
      {type: 'PLAN', origin: '南京', destination: '杭州', transport: '骑行'},
      {type: 'PLAN_FAILED', message: '未知城市'},
    );
    expect(s.phase).toBe('idle');
    expect(s.error).toBe('未知城市');
  });
});

describe('2. 收到 plan → onRoad，估算为 null 时不展示数字（D6）', () => {
  it('PLANNED 进入 onRoad，waypoints 非空', () => {
    const s = planned();
    expect(s.phase).toBe('onRoad');
    expect(s.plan!.waypoints.length).toBeGreaterThanOrEqual(2);
    expect(s.journeyId).toBe('jny_1');
  });

  it('distanceKm 与 daysApprox 均为 null → showEstimate=false', () => {
    expect(planned().showEstimate).toBe(false);
  });

  it('有任一估算值 → showEstimate=true', () => {
    const s = run(
      createJourneyState(),
      {type: 'PLAN', origin: '南京', destination: '杭州', transport: '高铁'},
      {type: 'PLANNED', plan: planData({distanceKm: 248, daysApprox: 0.2})},
    );
    expect(s.showEstimate).toBe(true);
  });
});

describe('3. 事件推进：选项回应或自由文字回应', () => {
  it('选项回应后事件入 completed，legIndex 前进', () => {
    const s = run(
      planned(),
      {type: 'EVENT_ARRIVED', event: eventData()},
      {type: 'REPLIED', eventId: 'ev_1', reply: '好的', nextLegIndex: 1, finished: false},
    );
    expect(s.completed.map((c) => c.eventId)).toEqual(['ev_1']);
    expect(s.legIndex).toBe(1);
    expect(s.current).toBeNull();
    expect(s.phase).toBe('onRoad');
  });

  it('自由文字回应同样记入 completed', () => {
    const s = run(
      planned(),
      {type: 'EVENT_ARRIVED', event: eventData({eventId: 'ev_2'})},
      {type: 'REPLIED', eventId: 'ev_2', reply: '明白', nextLegIndex: 2, finished: false},
    );
    expect(s.completed).toHaveLength(1);
    expect(s.completed[0].reply).toBe('明白');
  });

  it('finished=true 时进入 arrived', () => {
    const s = run(
      planned(),
      {type: 'EVENT_ARRIVED', event: eventData()},
      {type: 'REPLIED', eventId: 'ev_1', reply: '到啦', nextLegIndex: 2, finished: true},
    );
    expect(s.phase).toBe('arrived');
  });

  it('回应的 eventId 与当前事件不符时忽略（迟到的回调）', () => {
    const base = run(planned(), {type: 'EVENT_ARRIVED', event: eventData()});
    const s = journeyReducer(base, {type: 'REPLIED', eventId: 'ev_stale', reply: 'x', nextLegIndex: 9, finished: false});
    expect(s).toEqual(base);
    expect(s.legIndex).toBe(0);
  });

  it('同一事件重复 EVENT_ARRIVED 不会叠加', () => {
    const s = run(planned(), {type: 'EVENT_ARRIVED', event: eventData()}, {type: 'EVENT_ARRIVED', event: eventData()});
    expect(s.current!.eventId).toBe('ev_1');
    expect(s.completed).toHaveLength(0);
  });
});

describe('4. 返回沙盘不丢已完成事件', () => {
  it('BACK_TO_SANDBOX 再 RESUME 后 completed 不变', () => {
    const before = run(
      planned(),
      {type: 'EVENT_ARRIVED', event: eventData()},
      {type: 'REPLIED', eventId: 'ev_1', reply: '好', nextLegIndex: 1, finished: false},
    );
    const after = run(before, {type: 'BACK_TO_SANDBOX'}, {type: 'RESUME'});
    expect(after.completed).toEqual(before.completed);
    expect(after.legIndex).toBe(before.legIndex);
    expect(after.phase).toBe('onRoad');
  });

  it('离开时清掉进行中的事件，避免迟到回调写回旧事件', () => {
    const s = run(planned(), {type: 'EVENT_ARRIVED', event: eventData()}, {type: 'BACK_TO_SANDBOX'});
    expect(s.phase).toBe('paused');
    expect(s.current).toBeNull();
  });

  it('已到达的旅程 RESUME 后仍是 arrived', () => {
    const s = run(planned(), {type: 'FAST_FORWARD'}, {type: 'ARRIVED', answeredCount: 0, skippedCount: 0}, {type: 'BACK_TO_SANDBOX'}, {type: 'RESUME'});
    expect(s.phase).toBe('arrived');
  });
});

describe('5. 幂等守卫：重复点击不重复创建任务', () => {
  it('planning 中再次 PLAN 被忽略', () => {
    const base = run(createJourneyState(), {type: 'PLAN', origin: '南京', destination: '杭州', transport: '骑行'});
    const s = journeyReducer(base, {type: 'PLAN', origin: '上海', destination: '杭州', transport: '高铁'});
    expect(s).toEqual(base);
    expect(s.origin).toBe('南京');
  });

  it('连点 5 次 PLAN 只产生一次规划', () => {
    const clicks = Array.from({length: 5}, () => ({type: 'PLAN', origin: '南京', destination: '杭州', transport: '骑行'}) as const);
    const s = run(createJourneyState(), ...clicks);
    expect(s.phase).toBe('planning');
    expect(s.origin).toBe('南京');
  });

  it('已有进行中的事件时不再请求新事件', () => {
    const s = run(planned(), {type: 'EVENT_ARRIVED', event: eventData()});
    expect(s.canRequestEvent).toBe(false);
  });

  it('onRoad 且无进行中事件时才可请求', () => {
    expect(planned().canRequestEvent).toBe(true);
  });
});

describe('6. 快进到达：服务端确认后才算到达（I1-4）', () => {
  it('FAST_FORWARD 进入 arriving（等待服务端确认），不直接显示 arrived', () => {
    const s = run(planned(), {type: 'FAST_FORWARD'});
    expect(s.phase).toBe('arriving');
    expect(s.current).toBeNull();
  });

  it('服务端确认（ARRIVED）后才进入 arrived', () => {
    const s = run(planned(), {type: 'FAST_FORWARD'}, {type: 'ARRIVED', answeredCount: 1, skippedCount: 2});
    expect(s.phase).toBe('arrived');
    expect(s.skippedCount).toBe(2);
  });

  it('到达请求失败 → 回到 onRoad 并带错误，可重试', () => {
    const s = run(planned(), {type: 'FAST_FORWARD'}, {type: 'ARRIVE_FAILED', message: '网络断了'});
    expect(s.phase).toBe('onRoad');
    expect(s.error).toBe('网络断了');
  });

  it('arriving 与 arrived 都不可再请求事件（对应后端 409 QILV_JOURNEY_ARRIVED）', () => {
    expect(run(planned(), {type: 'FAST_FORWARD'}).canRequestEvent).toBe(false);
    expect(run(planned(), {type: 'FAST_FORWARD'}, {type: 'ARRIVED', answeredCount: 0, skippedCount: 0}).canRequestEvent).toBe(false);
  });

  it('到达途中 / 到达后迟到的 EVENT_ARRIVED 被丢弃', () => {
    for (const base of [run(planned(), {type: 'FAST_FORWARD'}), run(planned(), {type: 'FAST_FORWARD'}, {type: 'ARRIVED', answeredCount: 0, skippedCount: 0})]) {
      const s = journeyReducer(base, {type: 'EVENT_ARRIVED', event: eventData()});
      expect(s).toEqual(base);
      expect(s.current).toBeNull();
    }
  });

  it('ARRIVED 带回统计数字', () => {
    const s = run(planned(), {type: 'ARRIVED', answeredCount: 2, skippedCount: 1});
    expect(s.phase).toBe('arrived');
    expect(s.answeredCount).toBe(2);
    expect(s.skippedCount).toBe(1);
  });
});

describe('7. staged 情境演绎必须明示', () => {
  it('narrative 含 staged → needsStagedBadge=true', () => {
    const s = run(planned(), {
      type: 'EVENT_ARRIVED',
      event: eventData({
        narrative: [
          {text: '天忽然下起雨。', kind: 'staged', sourceIds: []},
          {text: '有人说这段路雨天打滑。', kind: 'story', sourceIds: ['https://www.zhihu.com/question/1/answer/1']},
        ],
      }),
    });
    expect(s.needsStagedBadge).toBe(true);
  });

  it('全部有来源时不需要角标', () => {
    const s = run(planned(), {type: 'EVENT_ARRIVED', event: eventData()});
    expect(s.needsStagedBadge).toBe(false);
  });

  it('没有进行中事件时不需要角标', () => {
    expect(planned().needsStagedBadge).toBe(false);
  });
});

describe('回应失败可重试（I1-4：不能悄悄当成跳过）', () => {
  it('REPLY_FAILED 保留当前事件、不前进、不计入 completed，并记下错误', () => {
    const base = run(planned(), {type: 'EVENT_ARRIVED', event: eventData()});
    const s = journeyReducer(base, {type: 'REPLY_FAILED', eventId: 'ev_1', message: '回应没送到'});
    expect(s.current?.eventId).toBe('ev_1');
    expect(s.legIndex).toBe(0);
    expect(s.completed).toHaveLength(0);
    expect(s.skippedCount).toBe(0);
    expect(s.replyError).toBe('回应没送到');
  });

  it('重试成功后清掉错误并正常推进', () => {
    const s = run(
      planned(),
      {type: 'EVENT_ARRIVED', event: eventData()},
      {type: 'REPLY_FAILED', eventId: 'ev_1', message: '回应没送到'},
      {type: 'REPLIED', eventId: 'ev_1', reply: '好', nextLegIndex: 1, finished: false},
    );
    expect(s.replyError).toBeNull();
    expect(s.completed).toHaveLength(1);
  });

  it('迟到的 REPLY_FAILED（eventId 不符）被忽略', () => {
    const base = run(planned(), {type: 'EVENT_ARRIVED', event: eventData()});
    expect(journeyReducer(base, {type: 'REPLY_FAILED', eventId: 'ev_old', message: 'x'})).toEqual(base);
  });
});

describe('跳过事件', () => {
  it('SKIP 把事件记为跳过并前进', () => {
    const s = run(planned(), {type: 'EVENT_ARRIVED', event: eventData()}, {type: 'SKIP'});
    expect(s.completed).toHaveLength(1);
    expect(s.completed[0].skipped).toBe(true);
    expect(s.legIndex).toBe(1);
    expect(s.current).toBeNull();
  });

  it('没有进行中事件时 SKIP 无效', () => {
    const base = planned();
    expect(journeyReducer(base, {type: 'SKIP'})).toEqual(base);
  });
});
