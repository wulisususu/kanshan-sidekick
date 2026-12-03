import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { GamePack } from '../../src/core/types.js';
import { PackStore } from '../../src/features/high-vote-game/store.js';
import { FakeClock, expectContract, makeApp, newSession, waitForTask, type TestSession } from '../helpers.js';
import { FakeZhihu, hotItem } from '../fakes.js';
import { contractFixture, scriptedEngines } from '../scripted-engines.js';

const makeScriptedApp = (env: Record<string, string> = {}, extra: Parameters<typeof makeApp>[1] = {}, scripts?: Parameters<typeof scriptedEngines>[0]) =>
  makeApp(env, { ...extra, liveEngines: scriptedEngines(scripts) });

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

const get = (s: TestSession, url: string) =>
  app.inject({ method: 'GET', url: `/api/v1${url}`, headers: s.auth });
const post = (s: TestSession, url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { ...s.auth, ...headers }, payload: payload as object });

describe('今日看山报 GET /brief（API-04）', () => {
  it('limit 默认 30、只允许 1–30；total 是本次返回条数', async () => {
    const zhihu = new FakeZhihu();
    zhihu.hot = [hotItem(1), hotItem(2), hotItem(3)];
    app = await makeApp({}, { zhihu });
    const s = await newSession(app);
    const two = await get(s, '/brief?limit=2');
    expectContract(app, two, 'BriefData');
    expect(two.json().data.items).toHaveLength(2);
    expect(two.json().data.total).toBe(2);
    for (const bad of ['0', '31', 'abc']) {
      const r = await get(s, `/brief?limit=${bad}`);
      expect(r.statusCode, bad).toBe(400);
      expect(r.json().error.details[0].field).toBe('limit');
    }
  });

  it('上游未配置时 → 503 BRIEF_UNAVAILABLE', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const r = await get(s, '/brief');
    expect(r.statusCode).toBe(503);
    expect(r.json().error).toMatchObject({ code: 'BRIEF_UNAVAILABLE', retryable: false });
    expectContract(app, r);
  });
});

describe('高赞猜猜猜 GET /game/high-vote/pack（API-05）', () => {
  it('live：只读存储的题包（dataMode=cache），只返回 valid 题；无题包为空', async () => {
    app = await makeApp({ KANSHAN_MODE: 'live' });
    const s = await newSession(app);
    const none = await get(s, '/game/high-vote/pack');
    expect(none.statusCode).toBe(200);
    expectContract(app, none, 'GamePack');
    expect(none.json().meta.dataMode).toBe('cache');
    expect(none.json().data).toEqual({ packId: null, generatedAt: null, capturedAt: null, questions: [] });
    expect((await get(s, '/game/high-vote/pack?limit=51')).statusCode).toBe(400);
    const { data: sample } = contractFixture<{ data: GamePack }>('fixtures/game-valid.json');
    const questions = sample.questions.slice(0, 3);
    questions[1] = { ...questions[1]!, qualityStatus: 'rejected' };
    new PackStore(app.db, app.clock).save({ packId: 'pack_test', generatedAt: sample.generatedAt!, capturedAt: sample.capturedAt!, questions });
    const stored = await get(s, '/game/high-vote/pack');
    expectContract(app, stored, 'GamePack');
    expect(stored.json().meta.dataMode).toBe('cache');
    expect(stored.json().data).toMatchObject({ packId: 'pack_test', generatedAt: sample.generatedAt, capturedAt: sample.capturedAt });
    expect((await get(s, '/game/high-vote/pack?limit=1')).json().data.questions).toHaveLength(1);
    expect(stored.json().data.questions.map((q: { id: string }) => q.id)).toEqual([questions[0]!.id, questions[2]!.id]);
  });
});

describe('额度 GET /usage（API-03）', () => {
  it('额度计数符合契约', async () => {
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
    app = await makeScriptedApp();
    const s = await newSession(app);
    const res = await ask(s, { question: '  RAG 和微调有什么区别？  ', sourceContext: 'pet' });
    expect(res.statusCode).toBe(202);
    expectContract(app, res, 'AskTaskCreated');
    const { taskId, conversationId } = res.json().data;
    expect(taskId).not.toBe(conversationId);
    const snap = await waitForTask(app, s, taskId, (t) => t.status === 'succeeded');
    expect(app.contract.validate('TaskSnapshot', snap)).toEqual({ ok: true });
    expect(snap.answer.length).toBeGreaterThan(0);
    expect(snap.sourceStatus).toBe('available');
  });

  it('问题去首尾空白后按字符计 4–2000；空 / 过短 / 过长 / 未知字段 → 400', async () => {
    app = await makeScriptedApp();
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
    app = await makeScriptedApp();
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
    app = await makeScriptedApp();
    const s = await newSession(app);
    const headers = { 'idempotency-key': 'idem-key-0001' };
    const a = await ask(s, { question: 'RAG 和微调有什么区别？' }, headers);
    const b = await ask(s, { question: 'RAG 和微调有什么区别？' }, headers);
    expect(b.statusCode).toBe(202);
    expect(b.json().data.taskId).toBe(a.json().data.taskId);
    expect(b.headers['idempotent-replayed']).toBe('true');
  });

  it('ask 部分成功场景：仅回答 / 仅来源 / 直答降级', async () => {
    const run = async (script: string) => {
      const instance = await makeScriptedApp({}, {}, { ask: script });
      try {
        const session = await newSession(instance);
        const response = await instance.inject({
          method: 'POST', url: '/api/v1/ask', headers: session.auth,
          payload: { question: 'RAG 和微调有什么区别？', conversationId: null },
        });
        expect(response.statusCode).toBe(202);
        return await waitForTask(instance, session, response.json().data.taskId, (t) => ['succeeded', 'failed', 'cancelled'].includes(t.status));
      } finally {
        await instance.close();
      }
    };
    expect((await run('ask-only-answer')).sourceStatus).toBe('failed');
    const onlySources = await run('ask-only-sources');
    expect(onlySources.sources.length).toBeGreaterThan(0);
    expect(onlySources.answerStatus).toBe('failed');
    expect((await run('ask-quota-fallback')).answerProvider).toBe('general-model');
  });

  it('配额用尽 → 429；未接入引擎 → 403 FEATURE_DISABLED', async () => {
    app = await makeScriptedApp({ QUOTA_ASK_PER_DEVICE: '0' });
    const s = await newSession(app);
    const r = await ask(s, { question: 'RAG 和微调有什么区别？' });
    expect(r.statusCode).toBe(429);
    expect(r.json().error.code).toBe('QUOTA_EXHAUSTED');
    await app.close();
    app = await makeApp();
    const ls = await newSession(app);
    const lr = await ask(ls, { question: 'RAG 和微调有什么区别？' });
    expect(lr.statusCode).toBe(403);
    expect(lr.json().error.code).toBe('FEATURE_DISABLED');
  });
});

describe('帮我拿主意（API-07/08/09）', () => {
  const question = '毕业后第一份工作，去大厂还是去创业公司？';

  it('生成 2–3 个可编辑角度；sourceRef 只接受可信知乎链接', async () => {
    app = await makeScriptedApp();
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

  async function decide(s: TestSession) {
    const angles = [
      { angleId: 'a1', query: '应届生去大厂的成长经验' },
      { angleId: 'a2', query: '应届生去创业公司的风险' },
    ];
    const res = await post(
      s,
      '/decision',
      { question, planId: 'plan_x', angles, depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null },
    );
    expect(res.statusCode, res.body).toBe(202);
    expectContract(app, res, 'DecisionTaskCreated');
    return res.json().data.taskId as string;
  }

  it('证据先于报告；报告的 query 为本次问题；分析失败时保留证据', async () => {
    app = await makeScriptedApp();
    const s = await newSession(app);
    const taskId = await decide(s);
    const snap = await waitForTask(app, s, taskId, (t) => t.status === 'succeeded');
    expect(snap.evidence.length).toBeGreaterThan(0);
    expect(snap.report.query).toBe(question);
    const types = app.tasks.eventsAfter(taskId, 0).map((e) => e.type);
    expect(types.indexOf('decision.evidence')).toBeLessThan(types.indexOf('decision.report'));

    await app.close();
    app = await makeScriptedApp({}, {}, { decision: 'decision-analysis-fail' });
    const failureSession = await newSession(app);
    const failId = await decide(failureSession);
    const failed = await waitForTask(app, failureSession, failId, (t) => t.status === 'failed');
    expect(failed.evidence.length).toBeGreaterThan(0);
    expect(failed.report).toBeNull();
    expect(failed.error.code).toBeTruthy();
  });

  it('请求校验：角度 2–3 个、不能重复或为空，深度只允许 compact|full', async () => {
    app = await makeScriptedApp();
    const s = await newSession(app);
    const base = { question, planId: 'p', depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null };
    expect((await post(s, '/decision', { ...base, angles: [{ angleId: 'a1', query: 'x' }] })).statusCode).toBe(400);
    expect((await post(s, '/decision', { ...base, angles: [{ angleId: 'a1', query: 'x' }, { angleId: 'a1', query: 'y' }] })).statusCode).toBe(400);
    expect((await post(s, '/decision', { ...base, angles: [{ angleId: 'a1', query: ' ' }, { angleId: 'a2', query: 'y' }] })).statusCode).toBe(400);
    expect((await post(s, '/decision', { ...base, depth: 'deep', angles: [{ angleId: 'a1', query: 'x' }, { angleId: 'a2', query: 'y' }] })).statusCode).toBe(400);
  });

  it('深入分析：检索中途取消的任务即使已有部分证据也不能复用（409）', async () => {
    app = await makeScriptedApp({}, {}, { timeScale: 1 });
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
    app = await makeScriptedApp({}, {}, { timeScale: 1 });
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
    app = await makeScriptedApp({}, {}, { timeScale: 0.05 });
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
    app = await makeScriptedApp();
    const s = await newSession(app);
    const r = await get(s, '/tasks/tsk_ask_nope');
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe('TASK_NOT_FOUND');
    expectContract(app, r);
    expect((await post(s, '/tasks/tsk_ask_nope/cancel', {})).statusCode).toBe(404);
  });

  it('只凭 deviceId 不能访问任务：冒用他人 deviceId 领新会话后查询 / 取消 / 追问都失败', async () => {
    app = await makeScriptedApp({}, {}, { timeScale: 1 });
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
    app = await makeScriptedApp({ SESSION_TTL_MINUTES: '5', SESSION_RENEW_GRACE_HOURS: '1' }, { clock });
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
    app = await makeScriptedApp({ SESSION_TTL_MINUTES: '5' }, { clock });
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
    app = await makeScriptedApp({ SESSION_TTL_MINUTES: '5' }, { clock });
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
    app = await makeScriptedApp();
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
    app = await makeScriptedApp();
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
    app = await makeScriptedApp({ SESSION_TTL_MINUTES: '5', SESSION_RENEW_GRACE_HOURS: '1' }, { clock });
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
    app = await makeScriptedApp({}, {}, { timeScale: 1 });
    const s = await newSession(app);
    const taskId = (await post(s, '/ask', { question: 'RAG 和微调有什么区别？', conversationId: null })).json().data.taskId;
    const a = await post(s, `/tasks/${taskId}/cancel`, {});
    expectContract(app, a, 'CancelResult');
    expect(a.json().data.status).toBe('cancelled');
    const b = await app.inject({ method: 'POST', url: `/api/v1/tasks/${taskId}/cancel`, headers: s.auth });
    expect(b.json().data).toEqual(a.json().data);
  });
});

describe('历史数据隔离', () => {
  it('同一归属的旧演示任务、追问记录和幂等响应均无法复用', async () => {
    app = await makeScriptedApp();
    const session = await newSession(app);
    const decision = await post(session, '/decision', {
      question: '怎样制定学习计划？', planId: 'p',
      angles: [{ angleId: 'a1', query: '学习计划' }, { angleId: 'a2', query: '学习经验' }],
      depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null,
    });
    expect(decision.statusCode).toBe(202);
    const parent = decision.json().data.taskId;
    await waitForTask(app, session, parent, (task) => task.status === 'succeeded');

    const ask = { question: '怎样坚持每周阅读？', conversationId: null };
    const headers = { 'idempotency-key': 'legacy-ask-0001' };
    const first = await post(session, '/ask', ask, headers);
    expect(first.statusCode).toBe(202);
    const old = first.json().data;
    app.db.prepare("UPDATE tasks SET data_mode = 'mock' WHERE task_id IN (?, ?)").run(parent, old.taskId);
    app.db.prepare("UPDATE conversations SET data_mode = 'mock' WHERE conversation_id = ?").run(old.conversationId);
    app.db.prepare("UPDATE idempotency_keys SET body_json = json_set(body_json, '$.meta.dataMode', 'mock') WHERE idem_key = ?").run(headers['idempotency-key']);

    expect((await get(session, `/tasks/${old.taskId}`)).statusCode).toBe(404);
    expect((await get(session, `/tasks/${old.taskId}/events`)).statusCode).toBe(404);
    expect((await post(session, `/tasks/${old.taskId}/cancel`, {})).statusCode).toBe(404);
    expect((await post(session, `/decision/${parent}/deepen`, { depth: 'full' })).statusCode).toBe(404);
    const follow = await post(session, '/ask', { ...ask, conversationId: old.conversationId });
    expect(follow.statusCode).toBe(400);
    expect(follow.json().error.details).toContainEqual({ field: 'conversationId', reason: 'not_found' });

    const replacement = await post(session, '/ask', ask, headers);
    expect(replacement.statusCode).toBe(202);
    expect(replacement.json().meta.dataMode).toBe('live');
    expect(replacement.json().data.taskId).not.toBe(old.taskId);
    const replay = await post(session, '/ask', ask, headers);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(replacement.json());
  });
});
