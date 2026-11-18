import {describe, expect, it, vi} from 'vitest';
import {QilvApiClient} from './QilvApiClient';
import {MOCK_SOURCES, MOCK_TASK_ID, createMockTransport, type Scenario} from './mockTransport';

/**
 * F5-2 八个验收场景 + I1 联调修订。
 * 帧格式与后端 core/tasks/sse.ts 一致：SSE data 是完整 TaskEventEnvelope，业务数据在 envelope.data。
 */

const client = (scenario: Scenario) => new QilvApiClient(createMockTransport(scenario), {reconnectDelayMs: 0});

describe('1. 成功：讲解任务 → SSE → 台词有序且来源可解析', () => {
  it('createNarration 用 {sceneId} 创建任务并拿到 QilvTaskCreated', async () => {
    const transport = createMockTransport({kind: 'narrate-ok'});
    const c = new QilvApiClient(transport);
    const created = await c.createNarration({sceneId: 'hz-bridge'});

    expect(created.status).toBe('submitting');
    expect(created.kind).toBe('qilv');
    expect(created.journeyId, '讲解任务的 journeyId 为 null').toBeNull();
    expect(transport.calls[0].path).toBe('/api/v1/qilv/narrate');
    expect(transport.calls[0].body).toEqual({sceneId: 'hz-bridge'});
  });

  it('解析信封后按 index 收齐台词；sourceIds 是来源 url，能在 sources 里解析到对应卡片', async () => {
    const c = client({kind: 'narrate-ok'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);

    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
    expect(result.lines[0].text).toContain('断桥');
    expect(Object.keys(result.sources)).toEqual(MOCK_SOURCES.map((s) => s.url));
    for (const line of result.lines) {
      for (const id of line.sourceIds) {
        expect(result.sources[id], `来源 ${id} 应可解析`).toBeDefined();
        expect(result.sources[id].url).toBe(id);
      }
    }
    expect(result.status).toBe('succeeded');
    expect(result.error).toBeNull();
  });

  it('乱序到达的 qilv.line 会按 index 排好', async () => {
    const c = client({kind: 'narrate-out-of-order'});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);
    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
  });

  it('逐句回调：每收到一句就通知界面（流式显示）', async () => {
    const c = client({kind: 'narrate-ok'});
    const onLine = vi.fn();
    await c.collectNarration(MOCK_TASK_ID, {onLine});
    expect(onLine).toHaveBeenCalledTimes(3);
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

describe('3. 401：契约错误码 AUTH_REQUIRED', () => {
  it('创建任务返回 401 → 抛 AUTH_REQUIRED（重领会话由传输层负责，客户端不再重试）', async () => {
    const transport = createMockTransport({kind: 'unauthorized'});
    const c = new QilvApiClient(transport);
    await expect(c.createNarration({sceneId: 'hz-bridge'})).rejects.toMatchObject({code: 'AUTH_REQUIRED', status: 401, retryable: false});
    expect(transport.calls.length, '客户端层不重试').toBe(1);
  });
});

describe('4. 额度不足', () => {
  it('QUOTA_EXHAUSTED → retryable=false', async () => {
    const c = client({kind: 'quota'});
    await expect(c.createNarration({sceneId: 'hz-bridge'})).rejects.toMatchObject({code: 'QUOTA_EXHAUSTED', retryable: false});
  });
});

describe('5. 断网重连：带 Last-Event-ID 续传且不重复', () => {
  it('中途断开后重连，续收后续事件；Last-Event-ID 是信封的 eventId（taskId:seq）', async () => {
    const transport = createMockTransport({kind: 'drop-then-resume'});
    const c = new QilvApiClient(transport, {reconnectDelayMs: 0});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);

    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
    const streams = transport.calls.filter((call) => call.kind === 'stream');
    expect(streams.length).toBe(2);
    expect(streams[1].lastEventId, '重连应带 Last-Event-ID').toBe(`${MOCK_TASK_ID}:2`);
  });

  it('重复推送同一 index 不会产生重复台词', async () => {
    const c = client({kind: 'duplicate-lines'});
    const result = await c.collectNarration(MOCK_TASK_ID);
    expect(result.lines.length).toBe(2);
  });

  it('重连后服务端重放了已收到的事件：同一 eventId 只处理一次', async () => {
    const c = client({kind: 'replay-duplicates'});
    const onLine = vi.fn();
    const result = await c.collectNarration(MOCK_TASK_ID, {onLine});
    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
    expect(onLine, '重放的事件不得再次通知界面').toHaveBeenCalledTimes(3);
  });
});

describe('6. 游标过期：转查任务快照', () => {
  it('重连返回 409 EVENT_CURSOR_EXPIRED → 自动拉快照补齐', async () => {
    const transport = createMockTransport({kind: 'cursor-expired'});
    const c = new QilvApiClient(transport, {reconnectDelayMs: 0});
    const created = await c.createNarration({sceneId: 'hz-bridge'});
    const result = await c.collectNarration(created.taskId);

    expect(result.lines.map((l) => l.index)).toEqual([0, 1, 2]);
    expect(result.fromSnapshot, '应标明结果来自快照').toBe(true);
    expect(result.sources[MOCK_SOURCES[0].url]).toBeDefined();
    expect(transport.calls.some((call) => call.kind === 'get' && call.path === `/api/v1/tasks/${created.taskId}`)).toBe(true);
  });
});

describe('I1-2：终态判定（不得把断线当成功）', () => {
  it('流关闭但没见到终态：带游标重连；重连后拿到 task.done 才算成功', async () => {
    const transport = createMockTransport({kind: 'close-without-terminal-then-done'});
    const c = new QilvApiClient(transport, {reconnectDelayMs: 0});
    const result = await c.collectNarration(MOCK_TASK_ID);
    expect(result.status).toBe('succeeded');
    expect(result.lines).toHaveLength(3);
    expect(transport.calls.filter((x) => x.kind === 'stream')[1].lastEventId).toBe(`${MOCK_TASK_ID}:1`);
  });

  it('一直没有终态、快照仍在运行 → 抛 STREAM_INTERRUPTED，绝不 resolve 为 succeeded', async () => {
    const c = client({kind: 'close-without-terminal'});
    await expect(c.collectNarration(MOCK_TASK_ID)).rejects.toMatchObject({code: 'STREAM_INTERRUPTED'});
  });

  it('task.error → status=failed，并带上服务端错误码 / 可重试标记', async () => {
    const c = client({kind: 'task-error'});
    const result = await c.collectNarration(MOCK_TASK_ID);
    expect(result.status).toBe('failed');
    expect(result.error).toEqual({code: 'UPSTREAM_UNAVAILABLE', message: '讲解模型暂时不可用，稍后再试', retryable: true});
    // 失败前收到的台词保留，但界面必须按失败展示
    expect(result.lines).toHaveLength(1);
  });

  it('task.done(cancelled) → status=cancelled，不是 succeeded', async () => {
    const c = client({kind: 'task-cancelled'});
    const result = await c.collectNarration(MOCK_TASK_ID);
    expect(result.status).toBe('cancelled');
  });

  it('信封校验：taskId 不符的帧、坏 JSON 都被丢弃，不打断整条流', async () => {
    const c = client({kind: 'foreign-envelope'});
    const result = await c.collectNarration(MOCK_TASK_ID);
    expect(result.lines.map((l) => l.text)).toEqual(['到杭州了，先看断桥。']);
    expect(result.status).toBe('succeeded');
  });
});

describe('7. 估算为 null 时不展示任何数字（D6）', () => {
  it('distanceKm 与 daysApprox 均为 null → showEstimate=false', async () => {
    const transport = createMockTransport({kind: 'plan-null-estimate'});
    const c = new QilvApiClient(transport);
    const plan = await c.planJourney({origin: '南京', destination: '杭州', transport: '骑行'});

    expect(plan.distanceKm).toBeNull();
    expect(plan.daysApprox).toBeNull();
    expect(plan.showEstimate, '无可信估算时界面不得出现数字').toBe(false);
    expect(plan.routeForDisplay.points.length).toBeGreaterThanOrEqual(2);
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
    const c = new QilvApiClient(transport);
    await expect(c.createJourneyEvent({journeyId: 'jny_1', legIndex: 0})).rejects.toMatchObject({code: 'QILV_JOURNEY_ARRIVED', retryable: false});

    expect(c.journeyArrived('jny_1'), '客户端应记下该旅程已到达').toBe(true);
    const before = transport.calls.length;
    await expect(c.createJourneyEvent({journeyId: 'jny_1', legIndex: 1})).rejects.toMatchObject({code: 'QILV_JOURNEY_ARRIVED'});
    expect(transport.calls.length, '到达后不应重复请求').toBe(before);
  });
});

describe('旅程事件与回应', () => {
  it('qilv.event 带 narrative / options / sources，sourceIds 能按 url 找到来源卡', async () => {
    const c = client({kind: 'event-ok'});
    const created = await c.createJourneyEvent({journeyId: 'jny_1', legIndex: 0});
    expect(created.journeyId).toBe('jny_1');
    const out = await c.collectEvent(created.taskId);
    expect(out.status).toBe('succeeded');
    const ev = out.event!;
    expect(ev.narrative.length).toBeGreaterThanOrEqual(1);
    expect(ev.options.length).toBeGreaterThanOrEqual(2);
    const urls = new Set(ev.sources.map((s) => s.url));
    for (const n of ev.narrative) for (const id of n.sourceIds) expect(urls.has(id)).toBe(true);
  });

  it('staged 叙事不带来源，需要界面明示', async () => {
    const c = client({kind: 'event-staged'});
    const created = await c.createJourneyEvent({journeyId: 'jny_1', legIndex: 0});
    const ev = (await c.collectEvent(created.taskId)).event!;
    const staged = ev.narrative.filter((n) => n.kind === 'staged');
    expect(staged.length).toBeGreaterThan(0);
    for (const s of staged) expect(s.sourceIds).toEqual([]);
  });

  it('任务成功但没有事件（生成期间已到达）→ event=null，不报错', async () => {
    const c = client({kind: 'event-none'});
    const out = await c.collectEvent(MOCK_TASK_ID);
    expect(out).toMatchObject({status: 'succeeded', event: null});
  });

  it('事件任务失败 → status=failed 且带可重试标记', async () => {
    const c = client({kind: 'task-error'});
    const out = await c.collectEvent(MOCK_TASK_ID);
    expect(out.status).toBe('failed');
    expect(out.error?.retryable).toBe(true);
  });

  it('回应可用 choiceId 或自由文字；带 Idempotency-Key 以便安全重试', async () => {
    const transport = createMockTransport({kind: 'reply-ok'});
    const c = new QilvApiClient(transport);
    const r1 = await c.replyEvent({journeyId: 'jny_1', eventId: 'ev_1', choiceId: 'opt_a'}, 'reply-ev_1-k1');
    expect(r1.nextLegIndex).toBe(1);
    expect(r1.finished).toBe(false);
    expect(transport.calls.at(-1)!.opts?.idempotencyKey).toBe('reply-ev_1-k1');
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
    const c = new QilvApiClient(transport);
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
