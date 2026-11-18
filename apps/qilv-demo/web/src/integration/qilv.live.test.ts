/**
 * I3 跨真实 HTTP 联调：前端代码 → fetch → 真实 Fastify 子进程 → SQLite / TaskRuntime → SSE → 前端代码。
 * 不使用 mockTransport / jsdom。mock 模式验证完整协议；live 模式接本机上游替身验证真实引擎路径与故障处理。
 */
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {SessionManager, memorySessionStorage, type SessionStorageAdapter} from '../api/session';
import {createHttpTransport} from '../api/httpTransport';
import {QilvApiClient} from '../api/QilvApiClient';
import {QilvApiError} from '../api/types';
import {JourneyController, memoryJourneyStorage, type JourneyStorage} from '../journey/controller';
import {catalog} from '../catalog';
import {journeyRoute} from '../sandbox/journeyRoute';
import {freePort, liveWithUpstream, startBackend, startFakeUpstream, type Backend, type Upstream} from './backendHarness';

const stack = (base: string, storage: SessionStorageAdapter = memorySessionStorage()) => {
  const session = new SessionManager({baseUrl: base, storage, platform: 'windows'});
  const client = new QilvApiClient(createHttpTransport({baseUrl: base, session}), {reconnectDelayMs: 50});
  return {session, client, storage};
};
const journeyOf = (client: QilvApiClient, storage: JourneyStorage = memoryJourneyStorage()) => new JourneyController({client, storage, offlineEvents: []});

/** 临时给所有 fetch 加上 Mock 场景请求头（开发环境才生效），并统计请求 */
async function withScenario<T>(scenario: string, fn: (calls: string[]) => Promise<T>): Promise<T> {
  const orig = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (input, init = {}) => {
    calls.push(String(input));
    return orig(input, {...init, headers: {...(init.headers as Record<string, string>), 'X-Kanshan-Mock-Scenario': scenario}});
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = orig;
  }
}

describe('Mock 后端（真实 Fastify + SQLite + SSE）', () => {
  let be: Backend;
  beforeAll(async () => {
    be = await startBackend();
  });
  afterAll(async () => {
    await be?.stop();
  });

  it('会话：真实申请，服务端标明 dataMode=mock，features.qilv=true', async () => {
    const {session} = stack(be.base);
    const token = await session.token();
    expect(token).toMatch(/^[A-Za-z0-9._~+/=-]{16,}$/);
    expect(token).not.toBe('demo');
    expect(session.info()).toMatchObject({dataMode: 'mock', features: {qilv: true}});
  });

  it.each(['monkey', 'hz-bridge'])('景点讲解 %s：taskId → SSE qilv.line / qilv.sources → task.done；每句来源按 url 找到来源卡', async (sceneId) => {
    const {client} = stack(be.base);
    const created = await client.createNarration({sceneId});
    expect(created.taskId).toMatch(/^tsk_qilv/);
    const streamed: number[] = [];
    const r = await client.collectNarration(created.taskId, {onLine: (l) => streamed.push(l.index)});
    expect(r.status).toBe('succeeded');
    expect(r.fromSnapshot).toBe(false);
    expect(streamed).toEqual([0, 1, 2]);
    expect(Object.keys(r.sources).length).toBeGreaterThan(0);
    for (const l of r.lines) {
      for (const id of l.sourceIds) expect(r.sources[id]?.url, `${l.kind} 句来源 ${id}`).toBe(id);
      if (l.kind === 'fact' || l.kind === 'story') expect(l.sourceIds.length).toBeGreaterThan(0);
    }
    // 刷新后从快照恢复，结果一致
    const snap = await client.snapshot(created.taskId);
    expect(snap.status).toBe('succeeded');
    expect(snap.qilvNarration?.lines).toEqual(r.lines);
    expect(snap.lastEventId).toMatch(new RegExp(`^${created.taskId}:\\d+$`));
  });

  it.each([
    ['南京', '杭州'],
    ['杭州', '南京'],
  ])('旅程 %s → %s（骑行）：规划 → 路线 → 事件 → 回应 → 下一段 → 快进 → 服务端确认到达 → 到达后锁事件', async (from, to) => {
    const {client} = stack(be.base);
    const j = journeyOf(client);
    await j.plan(from, to, '骑行');
    let v = j.getState().view;
    expect(v.phase).toBe('onRoad');
    expect(v.journeyId).toMatch(/^jny_/);
    expect(j.getState().offline).toBe(false);
    expect(v.plan!.transport).toEqual({raw: '骑行', category: 'ride'});
    expect(v.plan!.waypoints.map((w) => catalog.resolveCity(w.name)?.name)).toEqual([from, to]);
    // 画卷路线：途经点解析到目录城市，起点在出发城市、不在画卷中央
    const route = journeyRoute(v.plan!.waypoints.map((w) => w.name), catalog);
    expect(route.unplaced).toEqual([]);
    expect(route.items[0].route.from).toEqual({x: catalog.resolveCity(from)!.x, y: catalog.resolveCity(from)!.y});
    expect(route.items[0].route.to).toEqual({x: catalog.resolveCity(to)!.x, y: catalog.resolveCity(to)!.y});

    await j.nextEvent();
    v = j.getState().view;
    expect(v.error).toBeNull();
    const ev = v.current!;
    expect(ev.eventId).toMatch(/^evt_/);
    expect(ev.options.length).toBeGreaterThanOrEqual(2);
    const urls = new Set(ev.sources.map((s) => s.url));
    for (const n of ev.narrative) for (const id of n.sourceIds) expect(urls.has(id)).toBe(true);
    expect(ev.narrative.some((n) => n.kind === 'staged' && n.sourceIds.length === 0)).toBe(true);

    await j.reply({choiceId: ev.options[0].optionId});
    v = j.getState().view;
    expect(v.completed).toEqual([{eventId: ev.eventId, reply: expect.stringContaining('［示意］'), skipped: false}]);
    expect(v.legIndex).toBe(1);

    await j.nextEvent(); // 第二段路的事件，到达时会被收口为 skipped
    expect(j.getState().view.current).not.toBeNull();
    await j.arrive();
    v = j.getState().view;
    expect(v.phase).toBe('arrived');
    expect([v.answeredCount, v.skippedCount]).toEqual([1, 1]);

    // 到达后禁止再生成事件：服务端 409 QILV_JOURNEY_ARRIVED
    await expect(client.createJourneyEvent({journeyId: v.journeyId!, legIndex: 2})).rejects.toMatchObject({code: 'QILV_JOURNEY_ARRIVED'});
  });

  it('面板关闭 / 页面刷新后恢复：新控制器按存储恢复同一旅程，并按 taskId 取回刷新前在生成的事件', async () => {
    const {client} = stack(be.base);
    const storage = memoryJourneyStorage();
    const j1 = journeyOf(client, storage);
    await j1.plan('南京', '杭州', '骑行');
    const journeyId = j1.getState().view.journeyId!;
    // 模拟“事件任务已创建、结果还没取回就刷新了”
    const created = await client.createJourneyEvent({journeyId, legIndex: 0});
    storage.save({...storage.load()!, pendingEventTaskId: created.taskId});
    const j2 = journeyOf(client, storage);
    await j2.ready;
    const v = j2.getState().view;
    expect(v.journeyId).toBe(journeyId);
    expect(v.current?.eventId).toMatch(/^evt_/);
    // 取回的就是服务端那条事件：可以对它回应
    await j2.reply({choiceId: v.current!.options[0].optionId});
    expect(j2.getState().view.completed).toHaveLength(1);
  });

  it('回应已被服务端处理但响应丢失 → 刷新重建控制器 → 同一 Key 重试，拿回第一次的回应（不是 409）', async () => {
    const {client} = stack(be.base);
    const storage = memoryJourneyStorage();
    const j1 = journeyOf(client, storage);
    await j1.plan('南京', '杭州', '骑行');
    await j1.nextEvent();
    const ev = j1.getState().view.current!;

    // 第一次回应：请求真实到达后端并被处理，客户端拿不到响应
    const orig = globalThis.fetch;
    const replyCalls: {key: string | undefined; status: number | null; replayed: string | null}[] = [];
    let drop = true;
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input);
      if (!url.endsWith('/qilv/journey/reply')) return orig(input, init);
      const res = await orig(input, init);
      const key = (init.headers as Record<string, string>)['Idempotency-Key'];
      replyCalls.push({key, status: res.status, replayed: res.headers.get('idempotent-replayed')});
      if (drop) {
        drop = false;
        throw new TypeError('Failed to fetch'); // 响应在路上丢了
      }
      return res;
    };
    try {
      await j1.reply({choiceId: ev.options[0].optionId});
      expect(j1.getState().view.replyError).toBeTruthy();
      expect(replyCalls[0].status, '服务端第一次就已成功处理').toBe(200);

      // 刷新页面：新控制器从同一份存储恢复
      const j2 = journeyOf(client, storage);
      await j2.ready;
      expect(j2.getState().view.current?.eventId).toBe(ev.eventId);
      await j2.reply({choiceId: ev.options[0].optionId});
      const v = j2.getState().view;
      expect(replyCalls).toHaveLength(2);
      expect(replyCalls[1].key, '刷新后沿用第一次的 Idempotency-Key').toBe(replyCalls[0].key);
      expect(replyCalls[1]).toMatchObject({status: 200, replayed: 'true'});
      expect(v.replyError).toBeNull();
      expect(v.completed).toEqual([{eventId: ev.eventId, reply: expect.stringContaining('［示意］'), skipped: false}]);
      expect(v.legIndex).toBe(1);
      // 回应确认后 key 从存储里清掉
      expect(storage.load()!.replyKeys ?? {}).toEqual({});
      // 旅程本身照常推进：下一段事件、到达
      await j2.nextEvent();
      await j2.arrive();
      expect(j2.getState().view).toMatchObject({phase: 'arrived', answeredCount: 1, skippedCount: 1});
    } finally {
      globalThis.fetch = orig;
    }
  });

  it('重复回应：同一 Idempotency-Key 拿回同一回应；不同 key 409', async () => {
    const {client} = stack(be.base);
    const plan = await client.planJourney({origin: '南京', destination: '杭州', transport: '骑行'});
    const out = await client.collectEvent((await client.createJourneyEvent({journeyId: plan.journeyId, legIndex: 0})).taskId);
    const body = {journeyId: plan.journeyId, eventId: out.event!.eventId, choiceId: out.event!.options[0].optionId};
    const a = await client.replyEvent(body, 'it-reply-key-0001');
    const b = await client.replyEvent(body, 'it-reply-key-0001');
    expect(b).toEqual(a);
    await expect(client.replyEvent(body, 'it-reply-key-0002')).rejects.toMatchObject({code: 'QILV_EVENT_ANSWERED', status: 409});
  });

  it('并发快进到达：两个请求返回同一份结果', async () => {
    const {client} = stack(be.base);
    const plan = await client.planJourney({origin: '杭州', destination: '南京', transport: '高铁'});
    await client.collectEvent((await client.createJourneyEvent({journeyId: plan.journeyId, legIndex: 0})).taskId);
    const [a, b] = await Promise.all([client.arrive({journeyId: plan.journeyId}), client.arrive({journeyId: plan.journeyId})]);
    expect(a).toEqual(b);
    expect(a.skippedCount).toBe(1);
  });

  it('未知城市：QILV_UNKNOWN_CITY 如实提示，不切离线、不提供离线', async () => {
    const {client} = stack(be.base);
    const j = journeyOf(client);
    await j.plan('火星', '杭州', '骑行');
    expect(j.getState().view.phase).toBe('idle');
    expect(j.getState().view.error).toContain('没去过');
    expect(j.getState()).toMatchObject({offline: false, offerOffline: false});
  });

  it('无效 Bearer：401 → 续期被拒 → 重新领取会话 → 请求成功；旧归属的旅程无法再访问', async () => {
    const storage = memorySessionStorage();
    await storage.saveSession({token: 'tok_forged_0000000000000', expiresAt: '2099-01-01T00:00:00Z', dataMode: 'mock', features: {}});
    const {client, session} = stack(be.base, storage);
    const plan = await client.planJourney({origin: '南京', destination: '杭州', transport: '骑行'});
    expect(plan.journeyId).toMatch(/^jny_/);
    expect(session.renewalLost).toBe(true);
    expect((await storage.loadSession())!.token).not.toBe('tok_forged_0000000000000');
  });

  it('会话过期：带旧 token 续期，继承归属，过期前的旅程仍可继续', async () => {
    const storage = memorySessionStorage();
    const first = stack(be.base, storage);
    const plan = await first.client.planJourney({origin: '南京', destination: '杭州', transport: '骑行'});
    const old = (await storage.loadSession())!;
    // 本地认为已过期 → 下一次请求先续期（服务端旧 token 仍在宽限期内）
    await storage.saveSession({...old, expiresAt: '2000-01-01T00:00:00Z'});
    const second = stack(be.base, storage);
    const created = await second.client.createJourneyEvent({journeyId: plan.journeyId, legIndex: 0});
    expect(created.journeyId).toBe(plan.journeyId);
    expect((await storage.loadSession())!.token).not.toBe(old.token);
    expect(second.session.renewalLost).toBe(false);
    // 别人的会话访问不到这段旅程
    const stranger = stack(be.base);
    await expect(stranger.client.createJourneyEvent({journeyId: plan.journeyId, legIndex: 1})).rejects.toMatchObject({code: 'QILV_JOURNEY_NOT_FOUND'});
  });

  it('SSE 中途断开（Mock task-reconnecting）：带 Last-Event-ID 续传，台词不重复', async () => {
    await withScenario('task-reconnecting', async (calls) => {
      const {client} = stack(be.base);
      const created = await client.createNarration({sceneId: 'monkey'});
      const indexes: number[] = [];
      const r = await client.collectNarration(created.taskId, {onLine: (l) => indexes.push(l.index)});
      expect(r.status).toBe('succeeded');
      expect(indexes).toEqual([0, 1, 2]);
      expect(calls.filter((u) => u.endsWith(`/tasks/${created.taskId}/events`)).length).toBeGreaterThanOrEqual(2);
    });
  });

  it('SSE 断开且快照也拿不到（Mock task-result-unknown）：报错，绝不当成成功', async () => {
    await withScenario('task-result-unknown', async () => {
      const {client} = stack(be.base);
      const created = await client.createNarration({sceneId: 'monkey'});
      await expect(client.collectNarration(created.taskId)).rejects.toBeInstanceOf(QilvApiError);
    });
  });

  it('游标过期 / 无效（409 EVENT_CURSOR_EXPIRED）：改查快照补齐', async () => {
    const {client} = stack(be.base);
    const created = await client.createNarration({sceneId: 'hz-leifeng'});
    const done = await client.collectNarration(created.taskId);
    const r = await client.collectNarration(created.taskId, {}, {lastEventId: `${created.taskId}:999`});
    expect(r.fromSnapshot).toBe(true);
    expect(r.lines).toEqual(done.lines);
  });

  it('取消：任务以 cancelled 结束，不是 succeeded', async () => {
    const {client} = stack(be.base);
    const created = await client.createNarration({sceneId: 'qh-boat'});
    await client.cancel(created.taskId);
    const r = await client.collectNarration(created.taskId);
    expect(r.status).toBe('cancelled');
  });
});

describe('服务重启后的任务恢复（同一个 SQLite 文件）', () => {
  it('生成中的事件任务被标为失败（可重试）；主题释放后重试成功；会话仍有效', async () => {
    const port = await freePort();
    let be = await startBackend({KANSHAN_MOCK_TIME_SCALE: '10'}, {port}); // 倍率上限 10：事件约 3s 后才产出，立即重启时一定在生成中
    const storage = memorySessionStorage();
    const {client} = stack(be.base, storage);
    const journeyStorage = memoryJourneyStorage();
    const j = journeyOf(client, journeyStorage);
    await j.plan('南京', '杭州', '骑行');
    const created = await client.createJourneyEvent({journeyId: j.getState().view.journeyId!, legIndex: 0});
    journeyStorage.save({...journeyStorage.load()!, pendingEventTaskId: created.taskId});
    await be.stop();
    be = await startBackend({KANSHAN_MOCK_TIME_SCALE: '0.05'}, {port, dbPath: be.dbPath});
    try {
      const snap = await client.snapshot(created.taskId);
      expect(snap.status).toBe('failed');
      expect(snap.error?.retryable).toBe(true);
      // 页面恢复：取回失败结果，如实提示，不显示成事件
      const j2 = journeyOf(client, journeyStorage);
      await j2.ready;
      expect(j2.getState().view.current).toBeNull();
      expect(j2.getState().view.error).toBeTruthy();
      // 重试：同一路段可以重新生成（generating 行已在启动时释放）
      await j2.nextEvent();
      expect(j2.getState().view.current?.eventId).toMatch(/^evt_/);
    } finally {
      await be.stop();
    }
  });
});

describe('后端未部署 / 不可达', () => {
  it('会话申请失败可见（NETWORK_ERROR）；旅程自动走离线示意并明确标记 offline', async () => {
    const dead = `http://127.0.0.1:${await freePort()}`;
    const {client, session} = stack(dead);
    await expect(session.token()).rejects.toMatchObject({code: 'NETWORK_ERROR', scope: 'session'});
    expect(session.status).toBe('failed');
    const j = journeyOf(client);
    await j.plan('南京', '杭州', '骑行');
    expect(j.getState().offline).toBe(true);
    expect(j.getState().view.journeyId).toBe('offline');
    expect(j.getState().view.showEstimate).toBe(false);
  });
});

describe('live 后端，未配置知乎 / 模型密钥', () => {
  let be: Backend;
  beforeAll(async () => {
    be = await startBackend({KANSHAN_MODE: 'live'});
  });
  afterAll(async () => {
    await be?.stop();
  });

  it('FEATURE_DISABLED：会话标明 qilv 关闭；规划被拒时如实显示，只“提供”离线演示，不自动切换', async () => {
    const {client, session} = stack(be.base);
    await session.token();
    expect(session.info()).toMatchObject({dataMode: 'live', features: {qilv: false}});
    await expect(client.createNarration({sceneId: 'monkey'})).rejects.toMatchObject({code: 'FEATURE_DISABLED', status: 403});
    const j = journeyOf(client);
    await j.plan('南京', '杭州', '骑行');
    expect(j.getState()).toMatchObject({offline: false, offerOffline: true});
    expect(j.getState().view.phase).toBe('idle');
  });
});

describe('live 后端 + 本机上游替身（真实 HttpZhihuAdapter / DeepSeekModel 代码路径）', () => {
  let up: Upstream;
  let be: Backend;
  beforeAll(async () => {
    up = await startFakeUpstream();
    be = await startBackend(liveWithUpstream(up));
  });
  afterAll(async () => {
    await be?.stop();
    await up?.stop();
  });

  it('实时讲解：按目录关键词检索 → 台词逐句可溯源（来源卡 url 已清洗）→ 会话 dataMode=live', async () => {
    await up.control({search: 'ok', deepseekJson: 'ok'});
    const {client, session} = stack(be.base);
    const r = await client.collectNarration((await client.createNarration({sceneId: 'hz-bridge'})).taskId);
    expect(session.info()?.dataMode).toBe('live');
    expect(r.status).toBe('succeeded');
    expect(r.lines.some((l) => l.kind === 'story')).toBe(true);
    for (const l of r.lines) for (const id of l.sourceIds) expect(r.sources[id]?.url).toBe(id);
    for (const c of Object.values(r.sources)) expect(c.url).not.toContain('utm_');
  });

  it('旅程：模型不给估算时按规则降级（有里程）；事件逐句溯源；回应与到达', async () => {
    await up.control({search: 'ok', deepseekJson: 'ok'});
    const {client} = stack(be.base);
    const j = journeyOf(client);
    await j.plan('杭州', '南京', '骑行');
    const v = j.getState().view;
    expect(v.showEstimate).toBe(true);
    expect(v.plan!.distanceKm).toBeGreaterThan(200);
    await j.nextEvent();
    const ev = j.getState().view.current!;
    expect(ev.sources.length).toBeGreaterThan(0);
    await j.reply({choiceId: ev.options[1].optionId});
    expect(j.getState().view.completed[0].reply).toContain('［测试替身］');
    await j.arrive();
    expect(j.getState().view.phase).toBe('arrived');
  });

  it('上游模型不可用：讲解任务 failed（UPSTREAM_UNAVAILABLE，可重试）；事件失败如实提示、不显示事件', async () => {
    await up.control({search: 'ok', deepseekJson: 'error'});
    try {
      const {client} = stack(be.base);
      const r = await client.collectNarration((await client.createNarration({sceneId: 'monkey'})).taskId);
      expect(r.status).toBe('failed');
      expect(r.error).toMatchObject({code: 'UPSTREAM_UNAVAILABLE', retryable: true});
      expect(r.lines).toEqual([]);
      const j = journeyOf(client);
      await j.plan('南京', '杭州', '骑行');
      await j.nextEvent();
      expect(j.getState().view.current).toBeNull();
      expect(j.getState().view.error).toBeTruthy();
    } finally {
      await up.control({deepseekJson: 'ok'});
    }
  });
});

describe('live 后端，额度用尽', () => {
  let up: Upstream;
  let be: Backend;
  beforeAll(async () => {
    up = await startFakeUpstream();
    be = await startBackend({...liveWithUpstream(up), QUOTA_GENERAL_MODEL: '0', QUOTA_RESERVE_MIN: '0', QUOTA_RESERVE_RATIO: '0'});
  });
  afterAll(async () => {
    await be?.stop();
    await up?.stop();
  });

  it('QUOTA_EXHAUSTED：讲解任务失败并给出额度原因，不产出任何无来源台词', async () => {
    const {client} = stack(be.base);
    const r = await client.collectNarration((await client.createNarration({sceneId: 'monkey'})).taskId);
    expect(r.status).toBe('failed');
    expect(r.error?.code).toBe('QUOTA_EXHAUSTED');
    expect(r.lines).toEqual([]);
  });
});
