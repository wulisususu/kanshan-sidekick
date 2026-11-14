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
    expectContract(app, none, 'GamePack');
    expect(none.json().meta.dataMode).toBe('cache');
    expect(none.json().data).toEqual({ packId: null, generatedAt: null, capturedAt: null, questions: [] });
    const sample = app.mock.pack('valid');
    const questions = sample.questions.slice(0, 3);
    questions[1] = { ...questions[1]!, qualityStatus: 'rejected' };
    new PackStore(app.db, app.clock).save({ packId: 'pack_test', generatedAt: sample.generatedAt!, capturedAt: sample.capturedAt!, questions });
    const stored = await get(s, '/game/high-vote/pack');
    expectContract(app, stored, 'GamePack');
    expect(stored.json().meta.dataMode).toBe('cache');
    expect(stored.json().data).toMatchObject({ packId: 'pack_test', generatedAt: sample.generatedAt, capturedAt: sample.capturedAt });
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

  it('remaining 是普通用户当前可用额度：已扣除已用量和预留量，不一定等于 limit - used', async () => {
    // 总额度 100、已用 32、预留 max(5, ceil(100 × 0.2)) = 20 → 普通用户可用 48。
    app = await makeApp({ KANSHAN_MODE: 'live', QUOTA_ZHIHU_DIRECT: '100', QUOTA_RESERVE_RATIO: '0.2', QUOTA_RESERVE_MIN: '5' });
    const s = await newSession(app);
    app.quota.calibrate('zhihuDirect', 32);
    const direct = (await get(s, '/usage')).json().data.resources.find((r: { key: string }) => r.key === 'zhihuDirect');
    expect(direct).toEqual({ key: 'zhihuDirect', limit: 100, used: 32, remaining: 48, scope: 'global' });
    // 用到只剩预留量时，普通用户已无可用额度。
    app.quota.calibrate('zhihuDirect', 80);
    expect((await get(s, '/usage')).json().data.resources.find((r: { key: string }) => r.key === 'zhihuDirect').remaining).toBe(0);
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

  it('深入分析：最后一条进度到 100% 但最后一批证据未写入时取消 → 409', async () => {
    app = await makeApp({ KANSHAN_MOCK_TIME_SCALE: '1' });
    const s = await newSession(app);
    const parent = await decide(s);
    // 共享脚本：search.progress 3/3 在 1800ms，最后一批 decision.evidence 在 2000ms
    for (let i = 0; i < 400; i++) {
      const done = app.tasks.eventsAfter(parent, 0).some((e) => e.type === 'search.progress' && (e.data as { completed: number }).completed === 3);
      if (done) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    expect((await post(s, `/tasks/${parent}/cancel`, {})).json().data.status).toBe('cancelled');
    const evidenceBatches = app.tasks.eventsAfter(parent, 0).filter((e) => e.type === 'decision.evidence').length;
    expect(evidenceBatches).toBe(2);
    expect((await post(s, `/decision/${parent}/deepen`, { depth: 'full' })).statusCode).toBe(409);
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

  const renew = (deviceId: string, token: string | null, raw?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      headers: raw !== undefined ? { authorization: raw } : token ? { authorization: `Bearer ${token}` } : {},
      payload: { deviceId, appVersion: '0.1.0', platform: 'windows' },
    });
  const sessionFrom = (deviceId: string, res: { json(): any }): TestSession => {
    const token = res.json().data.sessionToken as string;
    return { token, deviceId, auth: { authorization: `Bearer ${token}` } };
  };

  it('续期：携带上一个 token 继承任务归属；新会话首次使用后旧 token 才吊销', async () => {
    const clock = new FakeClock();
    app = await makeApp({ SESSION_TTL_MINUTES: '5', SESSION_RENEW_GRACE_HOURS: '1' }, { clock });
    const s1 = await newSession(app);
    const taskId = (await post(s1, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    clock.advance(10 * 60_000); // s1 已过期，但仍在 1 小时宽限期内
    expect((await get(s1, `/tasks/${taskId}`)).statusCode).toBe(401);

    const r = await renew(s1.deviceId, s1.token);
    expect(r.statusCode).toBe(200);
    const s2 = sessionFrom(s1.deviceId, r);
    expect((await get(s2, `/tasks/${taskId}`)).statusCode).toBe(200);
    // s2 已被使用 → s1 被吊销，不能再续期第二次（明确 401，而不是悄悄换新归属）
    const again = await renew(s1.deviceId, s1.token);
    expect(again.statusCode).toBe(401);
    expect(again.json().error.details).toEqual([{ field: 'authorization', reason: 'renewal_rejected' }]);
  });

  it('续期响应丢失：用旧 token 重试仍继承归属，之前未使用的继任会话作废', async () => {
    const clock = new FakeClock();
    app = await makeApp({ SESSION_TTL_MINUTES: '5' }, { clock });
    const s1 = await newSession(app);
    const taskId = (await post(s1, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    clock.advance(6 * 60_000);
    const lost = sessionFrom(s1.deviceId, await renew(s1.deviceId, s1.token)); // 服务端已处理，但客户端没收到
    const retry = await renew(s1.deviceId, s1.token);
    expect(retry.statusCode).toBe(200);
    const s2 = sessionFrom(s1.deviceId, retry);
    expect((await get(s2, `/tasks/${taskId}`)).statusCode).toBe(200);
    expect((await get(lost, `/tasks/${taskId}`)).statusCode).toBe(401);
  });

  it('连续续期 A→B→C（B 未使用）：C 首次使用后整条旧链失效，A、B 都不能再续期或访问任务', async () => {
    const clock = new FakeClock();
    app = await makeApp({ SESSION_TTL_MINUTES: '5' }, { clock });
    const a = await newSession(app);
    const taskId = (await post(a, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    const b = sessionFrom(a.deviceId, await renew(a.deviceId, a.token));
    const c = sessionFrom(a.deviceId, await renew(a.deviceId, b.token)); // B 还没用于业务请求就又续期
    expect((await get(c, `/tasks/${taskId}`)).statusCode).toBe(200);

    for (const old of [a, b]) {
      expect((await get(old, `/tasks/${taskId}`)).statusCode).toBe(401);
      const r = await renew(a.deviceId, old.token);
      expect(r.statusCode).toBe(401);
      expect(r.json().error.details).toEqual([{ field: 'authorization', reason: 'renewal_rejected' }]);
    }
    expect((await get(c, `/tasks/${taskId}`)).statusCode).toBe(200);
    clock.advance(6 * 60_000); // C 过期后，仍只有 C 能续期
    expect((await renew(a.deviceId, a.token)).statusCode).toBe(401);
    expect((await renew(a.deviceId, c.token)).statusCode).toBe(200);
  });

  it('连续续期的响应丢失：从链上任一未失效 token 重试，都会作废它下面整棵未使用的继任子树', async () => {
    app = await makeApp();
    const a = await newSession(app);
    const taskId = (await post(a, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    const b = sessionFrom(a.deviceId, await renew(a.deviceId, a.token));
    const c = sessionFrom(a.deviceId, await renew(a.deviceId, b.token)); // B→C 的响应丢失，客户端仍持有 B
    const c2 = sessionFrom(a.deviceId, await renew(a.deviceId, b.token));
    expect((await get(c, `/tasks/${taskId}`)).statusCode).toBe(401); // 作废了 B 之前的未使用继任者
    // 客户端还可能退回到 A 重试（例如 B 也没保存成功）：A 下面的整棵子树 B、C2 一起作废
    const d = sessionFrom(a.deviceId, await renew(a.deviceId, a.token));
    expect((await get(c2, `/tasks/${taskId}`)).statusCode).toBe(401);
    expect((await renew(a.deviceId, b.token)).statusCode).toBe(401);
    expect((await get(d, `/tasks/${taskId}`)).statusCode).toBe(200);
    expect((await get(a, `/tasks/${taskId}`)).statusCode).toBe(401);
  });

  it('首次使用中间节点 B 时保留它的未使用后代 C：C 的续期响应丢失也能继续用', async () => {
    app = await makeApp();
    const a = await newSession(app);
    const taskId = (await post(a, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    const b = sessionFrom(a.deviceId, await renew(a.deviceId, a.token));
    const c = sessionFrom(a.deviceId, await renew(a.deviceId, b.token));
    expect((await get(b, `/tasks/${taskId}`)).statusCode).toBe(200); // B 首次使用 → A 失效
    expect((await get(a, `/tasks/${taskId}`)).statusCode).toBe(401);
    expect((await get(c, `/tasks/${taskId}`)).statusCode).toBe(200); // C 首次使用 → B 失效
    expect((await get(b, `/tasks/${taskId}`)).statusCode).toBe(401);
  });

  it('无法续期时明确返回 401 renewal_rejected：其他设备、超出宽限期、未知或格式错误的 token', async () => {
    const clock = new FakeClock();
    app = await makeApp({ SESSION_TTL_MINUTES: '5', SESSION_RENEW_GRACE_HOURS: '1' }, { clock });
    const s1 = await newSession(app);
    for (const res of [
      await renew(crypto.randomUUID(), s1.token),
      await renew(s1.deviceId, 'unknown-token-0000000000000000'),
      await renew(s1.deviceId, null, 'Basic abc'),
    ]) {
      expect(res.statusCode).toBe(401);
      expect(res.json().error.details).toEqual([{ field: 'authorization', reason: 'renewal_rejected' }]);
      expectContract(app, res);
    }
    // 其他设备的失败尝试不影响本设备续期
    clock.advance(2 * 3600_000);
    expect((await renew(s1.deviceId, s1.token)).statusCode).toBe(401);
    // 不带 Authorization 始终可以领取全新会话
    expect((await renew(s1.deviceId, null)).statusCode).toBe(200);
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

describe('跨数据模式隔离', () => {
  it('演示会话产生的证据 / 追问会话不能被续期后的真实会话复用', async () => {
    const { mockDecisionEngine, mockAskEngine } = await import('../../src/core/engines.js');
    let liveDeepenCalled = false;
    let mockData!: FastifyInstance['mock'];
    const profile = () => mockData.profile('default');
    app = await makeApp(
      { KANSHAN_MODE: 'live', ALLOW_DEMO_SESSIONS: 'true' },
      {
        liveEngines: {
          decision: {
            plan: async ({ question }) => mockData.angles(question),
            run: (ctx) => mockDecisionEngine(mockData, profile(), 0.01).run(ctx),
            deepen: async () => {
              liveDeepenCalled = true;
            },
          },
          ask: { run: (ctx, hooks) => mockAskEngine(mockData, profile(), 0.01).run(ctx, hooks) },
        },
      },
    );
    mockData = app.mock;
    const demo = await newSession(app, { demoMode: true });
    const angles = [
      { angleId: 'a1', query: '角度一' },
      { angleId: 'a2', query: '角度二' },
    ];
    const created = await post(demo, '/decision', { question: '演示问题', planId: 'p', angles, depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
    expect(created.json().meta.dataMode).toBe('mock');
    const parent = created.json().data.taskId;
    await waitForTask(app, demo, parent, (t) => t.status === 'succeeded');
    const conv = (await post(demo, '/ask', { question: '演示里的问题', conversationId: null })).json().data.conversationId;

    const renewed = await app.inject({
      method: 'POST',
      url: '/api/v1/sessions',
      headers: demo.auth,
      payload: { deviceId: demo.deviceId, appVersion: '0.1.0', platform: 'windows', demoMode: false },
    });
    expect(renewed.statusCode).toBe(200);
    const live: TestSession = { token: renewed.json().data.sessionToken, deviceId: demo.deviceId, auth: { authorization: `Bearer ${renewed.json().data.sessionToken}` } };
    // 同一归属仍能读到原任务（快照如实标 mock）
    expect((await get(live, `/tasks/${parent}`)).json().meta.dataMode).toBe('mock');
    const deep = await post(live, `/decision/${parent}/deepen`, { depth: 'full' });
    expect(deep.statusCode).toBe(409);
    expect(deep.json().error.code).toBe('EVIDENCE_UNAVAILABLE');
    expect(liveDeepenCalled).toBe(false);
    const follow = await post(live, '/ask', { question: '真实模式下追问', conversationId: conv });
    expect(follow.statusCode).toBe(400);
    expect(follow.json().error.details).toContainEqual({ field: 'conversationId', reason: 'not_found' });
  });
});
