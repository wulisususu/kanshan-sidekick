/**
 * 各业务端点在 Mock 模式下的契约测试（规范 §10 统一 Mock 场景）与 live 模式下的诚实降级。
 * 队友实现 live 逻辑后，live 部分的断言需要随之更新（见各 feature README 的验收清单）。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PackStore } from '../../src/features/high-vote-game/store.js';
import { FakeClock, expectContract, makeApp, newSession, waitForTask, type TestSession } from '../helpers.js';

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

const get = (s: TestSession, url: string, scenario?: string) =>
  app.inject({ method: 'GET', url: `/api/v1${url}`, headers: { ...s.auth, ...(scenario ? { 'x-kanshan-mock-scenario': scenario } : {}) } });
const post = (s: TestSession, url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { ...s.auth, ...headers }, payload: payload as object });

describe('今日看山报 GET /brief（API-04）', () => {
  it('brief-live / stale / empty 都符合契约并标记 dataMode=mock', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const live = await get(s, '/brief');
    expectContract(app, live, 'BriefData');
    expect(live.json().meta.dataMode).toBe('mock');
    expect(live.json().data.items.length).toBe(live.json().data.total);
    const stale = await get(s, '/brief', 'brief-stale');
    expect(stale.json().data.stale).toBe(true);
    const empty = await get(s, '/brief', 'brief-empty');
    expect(empty.statusCode).toBe(200);
    expect(empty.json().data).toMatchObject({ items: [], total: 0 });
  });

  it('limit 默认 30、只允许 1–30；total 是本次返回条数', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const two = await get(s, '/brief?limit=2');
    expect(two.json().data.items).toHaveLength(2);
    expect(two.json().data.total).toBe(2);
    for (const bad of ['0', '31', 'abc']) {
      const r = await get(s, `/brief?limit=${bad}`);
      expect(r.statusCode, bad).toBe(400);
      expect(r.json().error.details[0].field).toBe('limit');
    }
  });

  it('brief-unavailable → 503 BRIEF_UNAVAILABLE；live 未接入时同样如实返回 503', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const r = await get(s, '/brief', 'brief-unavailable');
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toMatchObject({ code: 'BRIEF_UNAVAILABLE', retryable: true });
    expectContract(app, r);
    await app.close();
    app = await makeApp({ KANSHAN_MODE: 'live' });
    const ls = await newSession(app);
    const lr = await get(ls, '/brief');
    expect(lr.statusCode).toBe(503);
    expect(lr.json().error.code).toBe('BRIEF_UNAVAILABLE');
  });

  it('未知 Mock 场景 → 400', async () => {
    app = await makeApp();
    const s = await newSession(app);
    expect((await get(s, '/brief', 'no-such-scenario')).statusCode).toBe(400);
  });
});

describe('高赞猜猜猜 GET /game/high-vote/pack（API-05）', () => {
  it('game-valid 符合契约，limit 只裁剪；game-empty 返回 packId=null', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const pack = await get(s, '/game/high-vote/pack?limit=3');
    expectContract(app, pack, 'GamePack');
    expect(pack.json().data.questions).toHaveLength(3);
    expect((await get(s, '/game/high-vote/pack?limit=51')).statusCode).toBe(400);
    const empty = await get(s, '/game/high-vote/pack', 'game-empty');
    expect(empty.json().data).toEqual({ packId: null, generatedAt: null, capturedAt: null, questions: [] });
  });

  it('live：只读存储的题包（dataMode=cache），只返回 valid 题；无题包为空', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' });
    const s = await newSession(app);
    const none = await get(s, '/game/high-vote/pack');
    expect(none.statusCode).toBe(200);
    expect(none.json().data.packId).toBeNull();
    const sample = app.mock.pack('valid');
    const questions = sample.questions.slice(0, 3);
    questions[1] = { ...questions[1]!, qualityStatus: 'rejected' };
    new PackStore(app.db, app.clock).save({ packId: 'pack_test', generatedAt: sample.generatedAt!, capturedAt: sample.capturedAt!, questions });
    const stored = await get(s, '/game/high-vote/pack');
    expectContract(app, stored, 'GamePack');
    expect(stored.json().meta.dataMode).toBe('cache');
    expect(stored.json().data.packId).toBe('pack_test');
    expect(stored.json().data.questions.map((q: { id: string }) => q.id)).toEqual([questions[0]!.id, questions[2]!.id]);
  });
});

describe('额度 GET /usage（API-03）', () => {
  it('mock 场景与 live 自建计数都符合契约', async () => {
    app = await makeApp();
    const s = await newSession(app);
    expectContract(app, await get(s, '/usage'), 'UsageData');
    const exhausted = await get(s, '/usage', 'service-quota-exhausted');
    expect(exhausted.json().data.resources[0].remaining).toBe(0);
    await app.close();
    app = await makeApp({ KANSHAN_MODE: 'live', QUOTA_ZHIHU_DIRECT_PER_DEVICE: '3' });
    const ls = await newSession(app);
    const usage = await get(ls, '/usage');
    expectContract(app, usage, 'UsageData');
    expect(usage.json().meta.dataMode).toBe('live');
    expect(usage.json().data.resources).toContainEqual({ key: 'zhihuDirectDevice', limit: 3, used: 0, remaining: 3, scope: 'device' });
  });
});

describe('随手问 POST /ask（API-06）', () => {
  const ask = (s: TestSession, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    post(s, '/ask', { conversationId: null, ...body }, headers);

  it('202 返回 taskId / conversationId；快照最终包含回答与来源', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const res = await ask(s, { question: '  RAG 和微调有什么区别？  ', sourceContext: 'pet' });
    expect(res.statusCode).toBe(202);
    expectContract(app, res, 'AskTaskCreated');
    const { taskId, conversationId } = res.json().data;
    expect(taskId).not.toBe(conversationId);
    const snap = await waitForTask(app, s, taskId, (t) => t.status === 'succeeded');
    expect(app.contract.validate('TaskSnapshot', snap)).toEqual({ ok: true });
    expect(snap.answer).toContain('［示意］');
    expect(snap.sourceStatus).toBe('available');
  });

  it('问题去首尾空白后按字符计 4–2000；空 / 过短 / 过长 / 未知字段 → 400', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const cases: [unknown, string][] = [
      ['      ', 'question'],
      [' 你好吗 ', 'question'],
      ['字'.repeat(2001), 'question'],
    ];
    for (const [question, field] of cases) {
      const r = await ask(s, { question });
      expect(r.statusCode).toBe(400);
      expect(r.json().error.details[0].field).toBe(field);
    }
    expect((await ask(s, { question: '字'.repeat(2000) })).statusCode).toBe(202);
    expect((await ask(s, { question: '😀😀😀😀' })).statusCode).toBe(202);
    expect((await ask(s, { question: '正常的问题', extra: 1 })).statusCode).toBe(400);
    expect((await ask(s, { question: '正常的问题', sourceContext: 'hot-topic' })).statusCode).toBe(400);
  });

  it('追问只能用本设备的 conversationId', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const first = (await ask(s, { question: 'RAG 和微调有什么区别？' })).json().data;
    const follow = await ask(s, { question: '那什么时候该用 RAG？', conversationId: first.conversationId });
    expect(follow.statusCode).toBe(202);
    expect(follow.json().data.conversationId).toBe(first.conversationId);
    const other = await newSession(app);
    const stolen = await ask(other, { question: '那什么时候该用 RAG？', conversationId: first.conversationId });
    expect(stolen.statusCode).toBe(400);
    expect(stolen.json().error.details).toContainEqual({ field: 'conversationId', reason: 'not_found' });
  });

  it('Idempotency-Key：重复提交返回同一个任务，不重复创建', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const headers = { 'idempotency-key': 'idem-key-0001' };
    const a = await ask(s, { question: 'RAG 和微调有什么区别？' }, headers);
    const b = await ask(s, { question: 'RAG 和微调有什么区别？' }, headers);
    expect(b.statusCode).toBe(202);
    expect(b.json().data.taskId).toBe(a.json().data.taskId);
    expect(b.headers['idempotent-replayed']).toBe('true');
  });

  it('ask 部分成功场景：仅回答 / 仅来源 / 直答降级', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const run = async (scenario: string) => {
      const r = await ask(s, { question: 'RAG 和微调有什么区别？' }, { 'x-kanshan-mock-scenario': scenario });
      return waitForTask(app, s, r.json().data.taskId, (t) => ['succeeded', 'failed', 'cancelled'].includes(t.status));
    };
    expect((await run('ask-only-answer')).sourceStatus).toBe('failed');
    const onlySources = await run('ask-only-sources');
    expect(onlySources.sources.length).toBeGreaterThan(0);
    expect(onlySources.answerStatus).toBe('failed');
    expect((await run('ask-quota-fallback')).answerProvider).toBe('general-model');
  });

  it('service-quota-exhausted → 429；live 未接入引擎 → 403 FEATURE_DISABLED', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const r = await ask(s, { question: 'RAG 和微调有什么区别？' }, { 'x-kanshan-mock-scenario': 'service-quota-exhausted' });
    expect(r.statusCode).toBe(429);
    expect(r.json().error.code).toBe('QUOTA_EXHAUSTED');
    await app.close();
    app = await makeApp({ KANSHAN_MODE: 'live' });
    const ls = await newSession(app);
    const lr = await ask(ls, { question: 'RAG 和微调有什么区别？' });
    expect(lr.statusCode).toBe(403);
    expect(lr.json().error.code).toBe('FEATURE_DISABLED');
  });
});

describe('帮我拿主意（API-07/08/09）', () => {
  const question = '毕业后第一份工作，去大厂还是去创业公司？';

  it('生成 2–3 个可编辑角度；sourceRef 只接受可信知乎链接', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const plan = await post(s, '/decision/plan', { question, sourceContext: 'hot-topic', sourceRef: { questionId: '700100', url: 'https://www.zhihu.com/question/700100?utm_source=x' } });
    expect(plan.statusCode).toBe(200);
    expectContract(app, plan, 'DecisionPlan');
    expect(plan.json().data.angles.length).toBeGreaterThanOrEqual(2);
    const evil = await post(s, '/decision/plan', { question, sourceContext: 'panel', sourceRef: { questionId: null, url: 'https://evil.example.com/question/1' } });
    expect(evil.statusCode).toBe(400);
    expect(evil.json().error.details[0]).toEqual({ field: 'sourceRef.url', reason: 'untrusted_url' });
    expect((await post(s, '/decision/plan', { question: '   ', sourceContext: 'panel', sourceRef: null })).statusCode).toBe(400);
  });

  async function decide(s: TestSession, scenario?: string) {
    const angles = [
      { angleId: 'a1', query: '应届生去大厂的成长经验' },
      { angleId: 'a2', query: '应届生去创业公司的风险' },
    ];
    const res = await post(
      s,
      '/decision',
      { question, planId: 'plan_x', angles, depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null },
      scenario ? { 'x-kanshan-mock-scenario': scenario } : {},
    );
    expect(res.statusCode, res.body).toBe(202);
    expectContract(app, res, 'DecisionTaskCreated');
    return res.json().data.taskId as string;
  }

  it('证据先于报告；报告的 query 为本次问题；分析失败时保留证据', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const taskId = await decide(s);
    const snap = await waitForTask(app, s, taskId, (t) => t.status === 'succeeded');
    expect(snap.evidence.length).toBeGreaterThan(0);
    expect(snap.report.query).toBe(question);
    const types = app.tasks.eventsAfter(taskId, 0).map((e) => e.type);
    expect(types.indexOf('decision.evidence')).toBeLessThan(types.indexOf('decision.report'));

    const failId = await decide(s, 'decision-analysis-fail');
    const failed = await waitForTask(app, s, failId, (t) => t.status === 'failed');
    expect(failed.evidence.length).toBeGreaterThan(0);
    expect(failed.report).toBeNull();
    expect(failed.error.code).toBeTruthy();
  });

  it('请求校验：角度 2–3 个、不能重复或为空，深度只允许 compact|full', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const base = { question, planId: 'p', depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null };
    expect((await post(s, '/decision', { ...base, angles: [{ angleId: 'a1', query: 'x' }] })).statusCode).toBe(400);
    expect((await post(s, '/decision', { ...base, angles: [{ angleId: 'a1', query: 'x' }, { angleId: 'a1', query: 'y' }] })).statusCode).toBe(400);
    expect((await post(s, '/decision', { ...base, angles: [{ angleId: 'a1', query: ' ' }, { angleId: 'a2', query: 'y' }] })).statusCode).toBe(400);
    expect((await post(s, '/decision', { ...base, depth: 'deep', angles: [{ angleId: 'a1', query: 'x' }, { angleId: 'a2', query: 'y' }] })).statusCode).toBe(400);
  });

  it('深入分析：检索中途取消的任务即使已有部分证据也不能复用（409）', async () => {
    app = await makeApp({ KANSHAN_MOCK_TIME_SCALE: '1' });
    const s = await newSession(app);
    const parent = await decide(s);
    await waitForTask(app, s, parent, (t) => t.evidence.length > 0);
    expect((await post(s, `/tasks/${parent}/cancel`, {})).json().data.status).toBe('cancelled');
    const snap = (await get(s, `/tasks/${parent}`)).json().data;
    expect(snap.evidence.length).toBeGreaterThan(0);
    const deep = await post(s, `/decision/${parent}/deepen`, { depth: 'full' });
    expect(deep.statusCode).toBe(409);
    expect(deep.json().error.code).toBe('EVIDENCE_UNAVAILABLE');
  });

  it('深入分析：原任务完成后复用证据（新 taskId + parentTaskId）；进行中 / 无证据 / 随手问 → 409；不存在 → 404', async () => {
    app = await makeApp({ KANSHAN_MOCK_TIME_SCALE: '0.05' });
    const s = await newSession(app);
    const parent = await decide(s);
    const early = await post(s, `/decision/${parent}/deepen`, { depth: 'full' });
    expect(early.statusCode).toBe(409);
    expect(early.json().error.code).toBe('EVIDENCE_UNAVAILABLE');
    await waitForTask(app, s, parent, (t) => t.status === 'succeeded');
    const deep = await post(s, `/decision/${parent}/deepen`, { depth: 'full' });
    expect(deep.statusCode).toBe(202);
    expectContract(app, deep, 'DecisionTaskCreated');
    expect(deep.json().data.parentTaskId).toBe(parent);
    expect(deep.json().data.taskId).not.toBe(parent);
    expect((await post(s, `/decision/${parent}/deepen`, { depth: 'compact' })).statusCode).toBe(400);
    expect((await post(s, '/decision/tsk_dec_missing/deepen', { depth: 'full' })).statusCode).toBe(404);

    const askId = (await post(s, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    await waitForTask(app, s, askId, (t) => t.status === 'succeeded');
    expect((await post(s, `/decision/${askId}/deepen`, { depth: 'full' })).statusCode).toBe(409);
  });
});

describe('通用任务（API-10/12）', () => {
  it('GET 未知任务 → 404 TASK_NOT_FOUND（客户端视为 unknown，而不是失败）', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const r = await get(s, '/tasks/tsk_ask_nope');
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe('TASK_NOT_FOUND');
    expectContract(app, r);
    expect((await post(s, '/tasks/tsk_ask_nope/cancel', {})).statusCode).toBe(404);
  });

  it('只凭 deviceId 不能访问任务：冒用他人 deviceId 领新会话后查询 / 取消 / 追问都失败', async () => {
    app = await makeApp({ KANSHAN_MOCK_TIME_SCALE: '1' });
    const victim = await newSession(app);
    const created = (await post(victim, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data;
    const attacker = await newSession(app, { deviceId: victim.deviceId });
    expect((await get(attacker, `/tasks/${created.taskId}`)).statusCode).toBe(404);
    expect((await post(attacker, `/tasks/${created.taskId}/cancel`, {})).statusCode).toBe(404);
    expect((await post(attacker, `/decision/${created.taskId}/deepen`, { depth: 'full' })).statusCode).toBe(404);
    const follow = await post(attacker, '/ask', { question: '偷偷追问一下', conversationId: created.conversationId });
    expect(follow.statusCode).toBe(400);
    expect((await get(victim, `/tasks/${created.taskId}`)).json().data.status).not.toBe('cancelled');
  });

  it('携带上一个会话 token 续期：继承任务归属，旧 token 吊销；他人 token / 其他设备 / 超出宽限期都不能继承', async () => {
    const clock = new FakeClock();
    app = await makeApp({ SESSION_TTL_MINUTES: '5', SESSION_RENEW_GRACE_HOURS: '1' }, { clock });
    const s1 = await newSession(app);
    const taskId = (await post(s1, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    clock.advance(10 * 60_000); // s1 已过期，但仍在 1 小时宽限期内
    expect((await get(s1, `/tasks/${taskId}`)).statusCode).toBe(401);

    // 其他设备拿着这个 token 也不能继承
    const wrongDevice = await newSession(app, { headers: s1.auth });
    expect((await get(wrongDevice, `/tasks/${taskId}`)).statusCode).toBe(404);

    const s2 = await newSession(app, { deviceId: s1.deviceId, headers: s1.auth });
    expect((await get(s2, `/tasks/${taskId}`)).statusCode).toBe(200);
    // 旧 token 已被轮换，不能再用来续期第二次
    const replay = await newSession(app, { deviceId: s1.deviceId, headers: s1.auth });
    expect((await get(replay, `/tasks/${taskId}`)).statusCode).toBe(404);

    // 超出宽限期后不能继承
    clock.advance(2 * 3600_000);
    const late = await newSession(app, { deviceId: s1.deviceId, headers: s2.auth });
    expect((await get(late, `/tasks/${taskId}`)).statusCode).toBe(404);
  });

  it('取消返回 CancelResult；重复取消幂等', async () => {
    app = await makeApp({ KANSHAN_MOCK_TIME_SCALE: '1' });
    const s = await newSession(app);
    const taskId = (await post(s, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    const a = await post(s, `/tasks/${taskId}/cancel`, {});
    expectContract(app, a, 'CancelResult');
    expect(a.json().data.status).toBe('cancelled');
    const b = await app.inject({ method: 'POST', url: `/api/v1/tasks/${taskId}/cancel`, headers: s.auth });
    expect(b.json().data).toEqual(a.json().data);
  });
});
