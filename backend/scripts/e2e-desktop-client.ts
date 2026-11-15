/**
 * 端到端验证：用桌面端真实的 HttpApiClient（apps/desktop/src/main/api/http-client.ts）连接 live 模式的后端，
 * 依次走 A（看山报）/ B（题包）/ C（随手问 SSE、追问、取消、降级）/ D（帮我拿主意：计划、证据先行、断线续传、
 * 报告引用核对、深入分析复用证据、30 秒看懂入口）。每个响应和 SSE 事件都按 OpenAPI 校验。
 *
 * 上游是 scripts/fake-upstream.mjs（测试替身）时，可以通过 E2E_UPSTREAM 切换故障场景；
 * 连接真实知乎时不设 E2E_UPSTREAM，脚本只跑正常路径，以免为了构造故障浪费真实额度。
 *
 * 用法：E2E_BASE=http://127.0.0.1:8788 [E2E_UPSTREAM=http://127.0.0.1:18931] npx tsx scripts/e2e-desktop-client.ts
 */
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { HttpApiClient } from '../../apps/desktop/src/main/api/http-client';
import type { TaskEventEnvelope } from '../../apps/desktop/src/shared/api/types';
import { loadContract } from '../src/core/contract.js';

const base = process.env.E2E_BASE ?? 'http://127.0.0.1:8788';
const upstream = process.env.E2E_UPSTREAM ?? null;
const contract = loadContract(resolve(import.meta.dirname, '../../contracts'));
const results: { step: string; ok: boolean; detail: string }[] = [];

function check(step: string, cond: boolean, detail = ''): void {
  results.push({ step, ok: cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${step}${detail ? `  — ${detail}` : ''}`);
}

function valid(schema: string, value: unknown): boolean {
  const r = contract.validate(schema, value);
  if (!r.ok) console.log(`      ${schema} 校验失败：${JSON.stringify(r).slice(0, 300)}`);
  return r.ok;
}

async function control(body: object): Promise<void> {
  if (!upstream) return;
  await fetch(`${upstream}/__control`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

const client = new HttpApiClient({
  baseUrl: base,
  fetch: (input, init) => fetch(input, init),
  sessionRequest: () => ({ deviceId, appVersion: '0.1.0', platform: 'linux', demoMode: false }),
});
let deviceId = randomUUID();

/** 提交随手问并用桌面端的 SSE 读取到终态；返回事件列表与最终快照。 */
async function askAndStream(question: string, conversationId: string | null, opts: { cancelAfterDelta?: boolean } = {}) {
  const created = await client.ask({ question, conversationId, sourceContext: 'panel' });
  if (!created.ok) return { created, events: [] as TaskEventEnvelope[], snapshot: null };
  const taskId = created.data.taskId;
  const events: TaskEventEnvelope[] = [];
  const ac = new AbortController();
  let last: string | null = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const end = await client.streamEvents(taskId, last, ac.signal, {
      onActivity: () => undefined,
      onEvent: (e) => {
        events.push(e);
        last = e.eventId;
        if (opts.cancelAfterDelta && e.type === 'ask.answer.delta' && !events.some((x) => x.type === 'task.done')) void client.cancel(taskId);
      },
    });
    if (events.some((e) => e.type === 'task.done' || e.type === 'task.error') || end.kind !== 'ended') break;
  }
  const snap = await client.getTask(taskId);
  return { created, events, snapshot: snap.ok ? snap.data : null };
}

/**
 * 读决策任务的事件流直到终态。dropAfterEvidence：收到第一批证据后主动断开，再用 Last-Event-ID 续传
 * （模拟断线重连：任务不受影响，续传不重复、不丢事件）。
 */
async function streamTask(taskId: string, opts: { dropAfterEvidence?: boolean } = {}) {
  const events: TaskEventEnvelope[] = [];
  let last: string | null = null;
  let dropped = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    const ac = new AbortController();
    const end = await client.streamEvents(taskId, last, ac.signal, {
      onActivity: () => undefined,
      onEvent: (e) => {
        events.push(e);
        last = e.eventId;
        if (opts.dropAfterEvidence && !dropped && e.type === 'decision.evidence') {
          dropped = true;
          ac.abort();
        }
      },
    });
    if (events.some((e) => e.type === 'task.done' || e.type === 'task.error')) break;
    if (end.kind !== 'ended' && end.kind !== 'aborted') break;
  }
  const snap = await client.getTask(taskId);
  return { events, dropped, snapshot: snap.ok ? snap.data : null };
}

async function searchCount(): Promise<number> {
  if (!upstream) return 0;
  const r = await fetch(`${upstream}/__stats`).then((x) => x.json() as Promise<{ stats: Record<string, number> }>);
  return r.stats.zhihu_search ?? 0;
}

/** 报告里引用的证据 ID 都能在同一任务的证据里找到。 */
function citesOnlyEvidence(snap: { evidence: { evidenceId: string }[]; report: Record<string, any> | null }): boolean {
  const r = snap.report;
  if (!r) return false;
  const ids = new Set(snap.evidence.map((e) => e.evidenceId));
  const claims = [...r.consensus, ...r.minorityViews, ...r.risks, ...r.applicability, ...r.disagreements.flatMap((d: any) => d.sides.map((x: any) => x.claim))];
  return claims.every((c: any) => c.evidenceIds.length > 0 && c.evidenceIds.every((id: string) => ids.has(id))) && r.consensus.every((c: any) => new Set(c.evidenceIds).size >= 2);
}

async function main(): Promise<void> {
  const health = await fetch(`${base}/api/v1/health`).then((r) => r.json() as Promise<{ data: { status: string } }>);
  check('health 可访问', valid('HealthData', health.data), health.data.status);

  const session = await client.ensureSession();
  check('匿名会话（platform=linux）', session.ok && valid('SessionData', session.data), session.ok ? JSON.stringify(session.data.features) : '');

  // ---- A：今日看山报 ----
  if (upstream) {
    // 测试替身模拟热榜额度耗尽（30001），此时还没有任何缓存 → 503，不编造热榜。
    await control({ hot: 'quota' });
    const none = await client.brief(30);
    check('A 替身：热榜 30001 且无缓存 → 503 BRIEF_UNAVAILABLE', !none.ok && none.status === 503 && none.error.code === 'BRIEF_UNAVAILABLE', none.ok ? 'unexpected ok' : none.error.message);
    await control({ hot: 'ok' });
  }
  const b1 = await client.brief(30);
  check('A 看山报 limit=30 符合契约', b1.ok && valid('BriefData', b1.data), b1.ok ? `dataMode=${b1.meta.dataMode} total=${b1.data.total}` : JSON.stringify(b1));
  if (b1.ok) {
    check('A 首次为实时或缓存（不是 mock）', b1.meta.dataMode === 'live' || b1.meta.dataMode === 'cache', b1.meta.dataMode);
    check('A 链接已去 utm、questionId 已解析', b1.data.items.every((t) => !t.url.includes('utm_') && t.questionId !== null));
    check('A 空摘要 / 空缩略图为 null', b1.data.items.some((t) => t.summary === null) || !upstream, `${b1.data.items.filter((t) => t.summary === null).length} 条摘要为 null`);
  }
  const b2 = await client.brief(5);
  check('A limit=5 命中缓存', b2.ok && b2.meta.dataMode === 'cache' && b2.data.total === 5, b2.ok ? `dataMode=${b2.meta.dataMode}` : '');

  // ---- B：高赞题包（GET 只读快照） ----
  const statsBefore = upstream ? await fetch(`${upstream}/__stats`).then((r) => r.json() as Promise<{ stats: Record<string, number> }>) : null;
  const p = await client.pack(20);
  check('B 题包符合契约', p.ok && valid('GamePack', p.data), p.ok ? `dataMode=${p.meta.dataMode} questions=${p.data.questions.length} capturedAt=${p.data.capturedAt}` : JSON.stringify(p));
  if (p.ok) {
    check('B 真实题包标记为 cache（快照）', p.meta.dataMode === 'cache');
    const okRule = p.data.questions.every((q) => {
      const [a, b] = q.options;
      const hi = Math.max(a.voteUpCount, b.voteUpCount);
      const lo = Math.min(a.voteUpCount, b.voteUpCount);
      const correct = q.options.find((o) => o.optionId === q.correctOptionId)!;
      return a.answerId !== b.answerId && hi >= 20 && hi >= lo * 3 && correct.voteUpCount === hi && q.sourceRefs.every((u) => u.includes(`/question/${q.questionId}/answer/`));
    });
    check('B 每题同题不同回答、≥20 且 ≥3 倍、正确项为高赞', okRule);
  }
  if (statsBefore) {
    const after = await fetch(`${upstream}/__stats`).then((r) => r.json() as Promise<{ stats: Record<string, number> }>);
    check('B GET 题包没有触发任何上游搜索', (after.stats.zhihu_search ?? 0) === (statsBefore.stats.zhihu_search ?? 0));
  }

  // ---- C：随手问 ----
  const r1 = await askAndStream('RAG 和微调有什么区别？', null);
  const types = r1.events.map((e) => e.type);
  check('C 提交返回 202 + taskId/conversationId', r1.created.ok, r1.created.ok ? r1.created.data.taskId : JSON.stringify(r1.created));
  check('C 每个 SSE 事件符合契约', r1.events.length > 0 && r1.events.every((e) => valid('TaskEventEnvelope', e)), types.join(','));
  check(
    'C 正常：直答完成 + 来源可用 + 任务成功',
    r1.snapshot?.status === 'succeeded' && r1.snapshot.answerStatus === 'completed' && r1.snapshot.sourceStatus === 'available' && valid('TaskSnapshot', r1.snapshot),
    `${r1.snapshot?.answerProvider} / ${r1.snapshot?.sourceStatus} / ${r1.snapshot?.sources.length} 张来源卡`,
  );
  check('C 不透传思考内容', !JSON.stringify(r1.events).includes('思考内容') && !JSON.stringify(r1.snapshot).includes('reasoning'));
  if (r1.created.ok) {
    const r2 = await askAndStream('那什么时候应该两者结合？', r1.created.data.conversationId);
    check('C 追问沿用 conversationId 并成功', r2.created.ok && r2.created.data.conversationId === r1.created.data.conversationId && r2.snapshot?.status === 'succeeded');
  }

  if (upstream) {
    const r3 = await askAndStream('请详细解释一下向量数据库的作用？', null, { cancelAfterDelta: true });
    check('C 用户取消 → cancelled', r3.snapshot?.status === 'cancelled', `${r3.snapshot?.status} / ${r3.snapshot?.answerStatus}`);

    await control({ zhihuDirect: 'rate_limit' });
    const r4 = await askAndStream('直答受限时还能回答吗？', null);
    check('C 直答 429 → DeepSeek 降级（general-model）且基于来源', r4.snapshot?.answerProvider === 'general-model' && r4.snapshot.answerStatus === 'completed' && r4.snapshot.sourceStatus === 'available', `${r4.snapshot?.answerProvider}`);

    await control({ zhihuDirect: 'ok', search: 'error' });
    deviceId = randomUUID(); // 新设备，避免熔断和设备额度影响
    const fresh = new HttpApiClient({ baseUrl: base, fetch: (i, n) => fetch(i, n), sessionRequest: () => ({ deviceId, appVersion: '0.1.0', platform: 'linux', demoMode: false }) });
    const created = await fresh.ask({ question: '搜索挂了会怎样呢？', conversationId: null, sourceContext: 'panel' });
    let snap = null;
    for (let i = 0; i < 50 && created.ok; i++) {
      const s = await fresh.getTask(created.data.taskId);
      if (s.ok && ['succeeded', 'failed', 'cancelled'].includes(s.data.status)) {
        snap = s.data;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    check('C 搜索失败 → 来源 failed，任务结果取决于回答', snap?.sourceStatus === 'failed' && snap?.sources.length === 0, `${snap?.status} / ${snap?.answerProvider} / ${snap?.answerStatus}`);

    // 测试替身模拟额度耗尽：直答 429 + 搜索 30001 → 没有来源就不降级，任务 failed 且错误码为 QUOTA_EXHAUSTED。
    await control({ zhihuDirect: 'rate_limit', search: 'quota' });
    const q = await fresh.ask({ question: '额度都用完了还能回答吗？', conversationId: null, sourceContext: 'panel' });
    let qs = null;
    for (let i = 0; i < 50 && q.ok; i++) {
      const s = await fresh.getTask(q.data.taskId);
      if (s.ok && ['succeeded', 'failed', 'cancelled'].includes(s.data.status)) {
        qs = s.data;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    check('C 替身：直答与搜索都额度受限 → failed + QUOTA_EXHAUSTED（不做无来源的通用聊天）', qs?.status === 'failed' && qs?.error?.code === 'QUOTA_EXHAUSTED' && qs.answerProvider === null, `${qs?.status} / ${qs?.error?.code}`);
    await control({ zhihuDirect: 'ok', search: 'ok' });
  }

  // ---- D：帮我拿主意 ----
  const question = process.env.E2E_DECISION_QUESTION ?? '毕业后第一份工作，去大厂还是去创业公司？';
  const searchesBeforePlan = await searchCount();
  const plan = await client.plan({ question, sourceContext: 'panel', sourceRef: null });
  check('D 检索计划符合契约（2–3 个角度）', plan.ok && valid('DecisionPlan', plan.data) && plan.meta.dataMode === 'live', plan.ok ? plan.data.angles.map((a) => a.query).join(' / ') : JSON.stringify(plan));
  if (upstream) check('D 生成计划不搜索知乎、不启动分析', (await searchCount()) === searchesBeforePlan);
  if (plan.ok) {
    const created = await client.decide({ question, planId: plan.data.planId, angles: plan.data.angles, depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
    check('D 创建决策任务 202', created.ok && created.meta.dataMode === 'live', created.ok ? created.data.taskId : JSON.stringify(created));
    if (created.ok) {
      const started = Date.now();
      const d1 = await streamTask(created.data.taskId, { dropAfterEvidence: true });
      const types = d1.events.map((e) => e.type);
      const seqs = d1.events.map((e) => Number(e.eventId.split(':').pop()));
      check('D 每个 SSE 事件符合契约', d1.events.length > 0 && d1.events.every((e) => valid('TaskEventEnvelope', e)), [...new Set(types)].join(','));
      check('D 断线后用 Last-Event-ID 续传：不重复、不丢事件', d1.dropped && seqs.every((n, i) => n === i + 1), `${seqs.length} 个事件`);
      check('D 证据先于分析和报告', types.indexOf('decision.evidence') >= 0 && types.lastIndexOf('decision.evidence') < types.indexOf('analysis.stage') && types.indexOf('analysis.stage') < types.indexOf('decision.report'));
      const s1 = d1.snapshot;
      check(
        'D 任务成功，快照含证据与报告且符合契约',
        s1?.status === 'succeeded' && !!s1.report && s1.evidence.length > 0 && valid('TaskSnapshot', s1),
        `${s1?.status} / ${s1?.evidence.length} 条证据 / ${((Date.now() - started) / 1000).toFixed(1)} 秒`,
      );
      if (s1?.report) {
        check('D 报告只引用本次证据，共识至少 2 条证据', citesOnlyEvidence(s1 as any), `共识 ${s1.report.consensus.length} / 分歧 ${s1.report.disagreements.length} / 少数派 ${s1.report.minorityViews.length} / 风险 ${s1.report.risks.length} / 适用 ${s1.report.applicability.length}`);
        check('D 证据链接可信、带抓取时间，报告不含网址', s1.evidence.every((e) => e.url.startsWith('https://') && !e.url.includes('utm_') && !!e.capturedAt) && !/https?:\/\//.test(JSON.stringify(s1.report)));
        const searchesBeforeDeepen = await searchCount();
        const deep = await client.deepen(created.data.taskId, 'full');
        check('D 深入分析 202，带 parentTaskId', deep.ok && deep.data.parentTaskId === created.data.taskId, deep.ok ? deep.data.taskId : JSON.stringify(deep));
        if (deep.ok) {
          const d2 = await streamTask(deep.data.taskId);
          const s2 = d2.snapshot;
          check('D 深入分析复用同一批证据，报告 depth=full', s2?.status === 'succeeded' && s2.report?.depth === 'full' && s2.evidence.length === s1.evidence.length && citesOnlyEvidence(s2 as any), `${s2?.status} / ${s2?.evidence.length} 条证据`);
          if (upstream) check('D 深入分析没有再搜索知乎', (await searchCount()) === searchesBeforeDeepen);
        }
      }
    }
  }
  if (b1.ok && b1.data.items[0]) {
    const topic = b1.data.items[0];
    const hp = await client.plan({ question: topic.title, sourceContext: 'hot-topic', sourceRef: { questionId: topic.questionId, url: topic.url } });
    check('D 30 秒看懂：热榜条目生成计划，第一个角度是原问题', hp.ok && valid('DecisionPlan', hp.data) && topic.title.replace(/[？?]$/, '').startsWith(hp.data.angles[0]!.query.slice(0, 10)), hp.ok ? hp.data.angles.map((a) => a.query).join(' / ') : JSON.stringify(hp));
  }

  if (upstream) {
    const suffix = randomUUID().slice(0, 6);
    const angles = [
      { angleId: 'a1', query: `替身失败场景 ${suffix} 一` },
      { angleId: 'a2', query: `替身失败场景 ${suffix} 二` },
    ];
    let n = 0;
    // 每次用新的搜索词：决策搜索按查询缓存 6 小时，复用旧词会命中缓存而碰不到替身的故障场景。
    const run = async (q: string) => {
      n++;
      const c = await client.decide({ question: q, planId: 'plan_e2e', angles: angles.map((a) => ({ ...a, query: `${a.query}-${n}` })), depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null });
      return c.ok ? { id: c.data.taskId, ...(await streamTask(c.data.taskId)) } : null;
    };
    await control({ deepseekJson: 'invalid' });
    const bad = await run('替身：模型输出引用不存在的证据');
    check('D 替身：两次输出都不合格 → failed，证据保留、没有报告', bad?.snapshot?.status === 'failed' && bad.snapshot.error?.code === 'UPSTREAM_UNAVAILABLE' && bad.snapshot.evidence.length > 0 && bad.snapshot.report === null, `${bad?.snapshot?.status} / ${bad?.snapshot?.evidence.length} 条证据`);
    await control({ deepseekJson: 'balance' });
    const poor = await run('替身：DeepSeek 余额不足的情况');
    check('D 替身：DeepSeek 402 → QUOTA_EXHAUSTED，证据保留', poor?.snapshot?.status === 'failed' && poor.snapshot.error?.code === 'QUOTA_EXHAUSTED' && poor.snapshot.evidence.length > 0, `${poor?.snapshot?.error?.code}`);
    await control({ deepseekJson: 'ok', search: 'quota' });
    const noSearch = await run('替身：知乎搜索额度用完的情况下');
    check('D 替身：搜索全部 30001 → QUOTA_EXHAUSTED，不调用分析', noSearch?.snapshot?.status === 'failed' && noSearch.snapshot.error?.code === 'QUOTA_EXHAUSTED' && noSearch.snapshot.evidence.length === 0, `${noSearch?.snapshot?.error?.code}`);
    if (noSearch) {
      const again = await client.deepen(noSearch.id, 'full');
      check('D 替身：检索不完整的任务不能深入分析 → 409 EVIDENCE_UNAVAILABLE', !again.ok && again.status === 409 && again.error.code === 'EVIDENCE_UNAVAILABLE');
    }
    await control({ search: 'empty' });
    const empty = await run('替身：知乎上完全搜不到的问题');
    check('D 替身：搜不到回答 → succeeded，没有证据也没有报告', empty?.snapshot?.status === 'succeeded' && empty.snapshot.evidence.length === 0 && empty.snapshot.report === null);
    await control({ search: 'ok' });
  }

  const usage = await client.usage();
  check('usage 自建计数符合契约', usage.ok && valid('UsageData', usage.data), usage.ok ? usage.data.resources.map((r) => `${r.key}:${r.used}/${r.limit}`).join(' ') : '');

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
  if (failed.length) process.exit(1);
}

main().catch((err: unknown) => {
  console.error('E2E 运行失败', err instanceof Error ? err.message : err);
  process.exit(1);
});
