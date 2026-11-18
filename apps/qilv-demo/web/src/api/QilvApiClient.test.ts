import {describe, expect, it, vi} from 'vitest';
import {QilvApiClient} from './QilvApiClient';
import {createMockTransport, type Scenario} from './mockTransport';
import type {SourceCard} from './types';

/**
 * F5-2：八个验收场景。
 * 请求体字段与 SSE 事件名全部使用 openapi.yaml（9592496）的真名，
 * 不使用任何前端自造结构。
 */

const source = (title: string): SourceCard => ({
  title,
  url: `https://www.zhihu.com/answer/${title}`,
  authorName: null,
  voteUpCount: null,
  excerpt: null,
  capturedAt: null,
});

const client = (scenario: Scenario) => new QilvApiClient(createMockTransport(scenario), {token: 'tk_test'});

describe('1. 成功：讲解任务 → SSE → 台词有序且来源可解析', () => {
  it('createNarration 用 {sceneId} 创建任务并拿到 QilvTaskCreated', async () => {
    const transport = createMockTransport({kind: 'narrate-ok'});
    const c = new QilvApiClient(transport, {token: 'tk_test'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});

    expect(created.status).toBe('submitting');
    expect(created.kind).toBe('qilv');
    expect(created.journeyId, '讲解任务的 journeyId 为 null').toBeNull();
    // 请求打到契约端点，请求体字段名与契约一致
    expect(transport.calls[0].path).toBe('/api/v1/qilv/narrate');
    expect(transport.calls[0].body).toEqual({sceneId: 'hz-bridge'});
  });

  it('订阅后按 index 收齐台词，sourceIds 能在 sources 里解析', async () => {
    const c = client({kind: 'narrate-ok'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);

    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
    expect(result.lines[0].text).toContain('断桥');
    expect(Object.keys(result.sources).length).toBeGreaterThan(0);
    for (const line of result.lines) {
      for (const id of line.sourceIds) {
        expect(result.sources[id], `来源 ${id} 应可解析`).toBeDefined();
      }
    }
    expect(result.status).toBe('succeeded');
  });

  it('乱序到达的 qilv.line 会按 index 排好', async () => {
    const c = client({kind: 'narrate-out-of-order'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);
    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
  });
});

describe('2. 空结果：零台词也算成功', () => {
  it('task.done 但没有 qilv.line → 空数组且不报错', async () => {
    const c = client({kind: 'narrate-empty'});
    const created = await c.createNarration({sceneId: 'unknown-scene'});
    const result = await c.collectNarration(created.taskId);
    expect(result.lines).toEqual([]);
    expect(result.status).toBe('succeeded');
  });
});

describe('3. 401：不重试', () => {
  it('创建任务返回 401 → 抛 UNAUTHORIZED', async () => {
    const transport = createMockTransport({kind: 'unauthorized'});
    const c = new QilvApiClient(transport, {token: 'bad'});
    await expect(c.createNarration({sceneId: 'hz-bridge'})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
      retryable: false,
    });
    expect(transport.calls.length, '401 不应重试').toBe(1);
  });
});

describe('4. 额度不足：可切离线降级', () => {
  it('QUOTA_EXHAUSTED → retryable=false', async () => {
    const c = client({kind: 'quota'});
    await expect(c.createNarration({sceneId: 'hz-bridge'})).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
      retryable: false,
    });
  });
});

describe('5. 断网重连：带 Last-Event-ID 续传且不重复', () => {
  it('中途断开后重连，续收后续事件', async () => {
    const transport = createMockTransport({kind: 'drop-then-resume'});
    const c = new QilvApiClient(transport, {token: 'tk_test'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);

    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
    // 第二次订阅必须带上最后收到的事件 id
    const streams = transport.calls.filter((call) => call.kind === 'stream');
    expect(streams.length).toBe(2);
    expect(streams[1].lastEventId, '重连应带 Last-Event-ID').toBe('evt-1');
  });

  it('重复推送同一 index 不会产生重复台词', async () => {
    const c = client({kind: 'duplicate-lines'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);
    expect(result.lines.length).toBe(2);
  });
});

describe('6. 游标过期：转查任务快照', () => {
  it('重连返回 409 EVENT_CURSOR_EXPIRED → 自动拉快照补齐', async () => {
    const transport = createMockTransport({kind: 'cursor-expired'});
    const c = new QilvApiClient(transport, {token: 'tk_test'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);

    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
    expect(result.fromSnapshot, '应标明结果来自快照').toBe(true);
    expect(transport.calls.some((call) => call.path?.includes(`/api/v1/tasks/${created.taskId}`))).toBe(true);
  });
});

describe('7. 估算为 null 时不展示任何数字（D6）', () => {
  it('distanceKm 与 daysApprox 均为 null → showEstimate=false', async () => {
    const transport = createMockTransport({kind: 'plan-null-estimate'});
    const c = new QilvApiClient(transport, {token: 'tk_test'});
    const plan = await c.planJourney({origin: '南京', destination: '杭州', transport: '骑行'});

    expect(plan.distanceKm).toBeNull();
    expect(plan.daysApprox).toBeNull();
    expect(plan.showEstimate, '无可信估算时界面不得出现数字').toBe(false);
    // 路线仍可画：routeForDisplay 独立于估算
    expect(plan.routeForDisplay.points.length).toBeGreaterThanOrEqual(2);
    // 请求体按契约字段名
    expect(transport.calls[0].body).toEqual({origin: '南京', destination: '杭州', transport: '骑行'});
  });

  it('有估算时 showEstimate=true', async () => {
    const c = client({kind: 'plan-with-estimate'});
    const plan = await c.planJourney({origin: '南京', destination: '杭州', transport: '高铁'});
    expect(plan.showEstimate).toBe(true);
    expect(plan.distanceKm).toBeGreaterThan(0);
    expect(plan.transport.category).toBe('rail');
  });
});

describe('8. 到达后创建事件被拒，不重试', () => {
  it('409 QILV_JOURNEY_ARRIVED → journeyArrived=true', async () => {
    const transport = createMockTransport({kind: 'journey-arrived'});
    const c = new QilvApiClient(transport, {token: 'tk_test'});
    await expect(
      c.createJourneyEvent({journeyId: 'jny_1', legIndex: 0}),
    ).rejects.toMatchObject({code: 'QILV_JOURNEY_ARRIVED', retryable: false});

    expect(c.journeyArrived('jny_1'), '客户端应记下该旅程已到达').toBe(true);
    // 已知到达后再调用不应再打网络
    const before = transport.calls.length;
    await expect(c.createJourneyEvent({journeyId: 'jny_1', legIndex: 1})).rejects.toMatchObject({
      code: 'QILV_JOURNEY_ARRIVED',
    });
    expect(transport.calls.length, '到达后不应重复请求').toBe(before);
  });
});

describe('旅程事件与回应', () => {
  it('qilv.event 带 narrative / options / sources', async () => {
    const c = client({kind: 'event-ok'});
    const created = await c.createJourneyEvent({journeyId: 'jny_1', legIndex: 0});
    expect(created.journeyId).toBe('jny_1');
    const ev = await c.collectEvent(created.taskId);
    expect(ev!.narrative.length).toBeGreaterThanOrEqual(1);
    expect(ev!.options.length).toBeGreaterThanOrEqual(2);
    expect(ev!.options[0].optionId).toBeTruthy();
  });

  it('staged 叙事不带来源，需要界面明示', async () => {
    const c = client({kind: 'event-staged'});
    const created = await c.createJourneyEvent({journeyId: 'jny_1', legIndex: 0});
    const ev = await c.collectEvent(created.taskId);
    const staged = ev!.narrative.filter((n) => n.kind === 'staged');
    expect(staged.length).toBeGreaterThan(0);
    for (const s of staged) expect(s.sourceIds).toEqual([]);
  });

  it('回应可用 choiceId 或自由文字', async () => {
    const transport = createMockTransport({kind: 'reply-ok'});
    const c = new QilvApiClient(transport, {token: 'tk_test'});
    const r1 = await c.replyEvent({journeyId: 'jny_1', eventId: 'ev_1', choiceId: 'opt_a'});
    expect(r1.nextLegIndex).toBe(1);
    expect(r1.finished).toBe(false);
    const r2 = await c.replyEvent({journeyId: 'jny_1', eventId: 'ev_2', text: '我想先歇会儿'});
    expect(transport.calls.at(-1)!.body).toEqual({journeyId: 'jny_1', eventId: 'ev_2', text: '我想先歇会儿'});
    expect(r2.finished).toBe(true);
  });

  it('arrive 返回统计并锁住后续事件', async () => {
    const c = client({kind: 'arrive-ok'});
    const data = await c.arrive({journeyId: 'jny_1'});
    expect(data.answeredCount).toBe(2);
    expect(data.skippedCount).toBe(1);
    expect(c.journeyArrived('jny_1')).toBe(true);
  });
});

describe('取消与清理', () => {
  it('cancel 调用契约端点', async () => {
    const transport = createMockTransport({kind: 'narrate-ok'});
    const c = new QilvApiClient(transport, {token: 'tk_test'});
    await c.cancel('tsk_1');
    expect(transport.calls.at(-1)!.path).toBe('/api/v1/tasks/tsk_1/cancel');
  });

  it('订阅可被中止，中止后不再回调', async () => {
    const c = client({kind: 'narrate-slow'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const onLine = vi.fn();
    const stop = c.subscribe(created.taskId, {onLine});
    stop();
    await new Promise((r) => setTimeout(r, 60));
    expect(onLine).not.toHaveBeenCalled();
  });
});
