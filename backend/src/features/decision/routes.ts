/**
 * 帮我拿主意（API-07/08/09）。今日看山报的“30 秒看懂”和高赞题的“进入决策台”都复用这里，不新建热榜 AI 接口。
 * 真实引擎见 core/decision/engine.ts（检索 → 证据先行 → DeepSeek 结构化分析 → 校验 → 报告）；
 * live 模式下只有知乎和 DeepSeek 都已配置才开放，否则 403 FEATURE_DISABLED。
 * planId 目前不落库、不校验：角度本来就允许用户自由修改，伪造 planId 拿不到额外能力。
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { ref } from '../../core/contract.js';
import { mockDecisionEngine, type DecisionEnginePort, type DecisionTaskInput } from '../../core/engines.js';
import { AppError, validationError } from '../../core/errors.js';
import { iso, sendOk, successMeta } from '../../core/http.js';
import { newId } from '../../core/ids.js';
import { withIdempotency } from '../../core/idempotency.js';
import { aiTaskCharges } from '../../core/quota.js';
import { dataModeOf, requireFeature, sessionOf } from '../../core/session.js';
import type { DecisionPlan, DecisionRequest, DecisionTaskCreated, DeepenRequest, PlanRequest, SearchAngle, SourceRef } from '../../core/types.js';
import { sanitizeZhihuUrl } from '../../core/zhihu/url.js';

const PLAN_TTL_MS = 15 * 60_000;

function cleanQuestion(raw: string): string {
  const q = raw.trim();
  if (!q) throw validationError('question', 'required', '问题不能为空');
  return q;
}

/** sourceRef 只接受可信知乎 URL（规范 API-07：不可由前端伪造官方作者/点赞，链接须可信）。 */
function cleanSourceRef(ref: SourceRef | null): SourceRef | null {
  if (!ref) return null;
  const url = ref.url ?? null;
  const clean = url === null ? null : sanitizeZhihuUrl(url);
  if (url !== null && clean === null) throw validationError('sourceRef.url', 'untrusted_url', '只接受知乎官方链接');
  return { questionId: ref.questionId ?? null, url: clean };
}

function cleanAngles(angles: SearchAngle[]): SearchAngle[] {
  const ids = new Set<string>();
  return angles.map((a, i) => {
    const query = a.query.trim();
    if (!query) throw validationError(`angles.${i}.query`, 'required', '检索角度不能为空');
    if (ids.has(a.angleId)) throw validationError(`angles.${i}.angleId`, 'duplicate', '检索角度重复');
    ids.add(a.angleId);
    return { angleId: a.angleId, query };
  });
}

export const decisionRoutes: FastifyPluginAsync = async (app) => {
  const engineFor = (req: FastifyRequest): DecisionEnginePort => {
    if (dataModeOf(req) === 'mock') return mockDecisionEngine(app.mock, req.mockProfile!, app.config.mockTimeScale);
    const live = app.liveEngines.decision;
    if (!live) throw new AppError('FEATURE_DISABLED');
    return live;
  };

  // 创建 AI 任务的接口单独限流（每 IP 每分钟），比全局限流更紧
  const taskLimit = { rateLimit: { max: app.config.taskRateLimitPerMinute, timeWindow: 60_000 } };

  app.post<{ Body: PlanRequest }>('/decision/plan', { config: taskLimit, schema: { body: ref('PlanRequest') } }, async (req, reply) => {
    requireFeature(req, 'decision');
    const question = cleanQuestion(req.body.question);
    const sourceRef = cleanSourceRef(req.body.sourceRef);
    // 真实数据才扣单设备 / 单 IP 配额（演示数据不消耗上游）；参数校验通过之后再扣
    if (dataModeOf(req) !== 'mock') app.quota.consumeAll(aiTaskCharges('planDevice', sessionOf(req).quotaKey, req.ip));
    const angles = await engineFor(req).plan({ question, sourceContext: req.body.sourceContext, sourceRef });
    const data: DecisionPlan = { planId: newId('plan'), question, angles, expiresAt: iso(app.clock.now() + PLAN_TTL_MS) };
    return sendOk(req, reply, data, dataModeOf(req));
  });

  app.post<{ Body: DecisionRequest }>('/decision', { config: taskLimit, schema: { body: ref('DecisionRequest') } }, async (req, reply) => {
    requireFeature(req, 'decision');
    const session = sessionOf(req);
    const engine = engineFor(req);
    const input: DecisionTaskInput = {
      question: cleanQuestion(req.body.question),
      planId: req.body.planId,
      angles: cleanAngles(req.body.angles),
      depth: req.body.depth,
      sourceContext: req.body.sourceContext,
      sourceRef: cleanSourceRef(req.body.sourceRef),
    };
    const mode = dataModeOf(req);
    return withIdempotency(req, reply, 'decision', () => {
      // 放在幂等回调里：同一个 Idempotency-Key 重放不重复扣
      if (mode !== 'mock') app.quota.consumeAll(aiTaskCharges('decisionDevice', session.quotaKey, req.ip));
      const snap = app.tasks.create<DecisionTaskInput>({ kind: 'decision', ownerKey: session.ownerKey, deviceId: session.quotaKey, dataMode: mode, input, engine: (ctx) => engine.run(ctx) });
      if (mode === 'mock') app.mockTransport.register(snap.taskId, req.mockProfile!.stream);
      const data: DecisionTaskCreated = { taskId: snap.taskId, status: 'submitting', kind: 'decision', parentTaskId: null, createdAt: snap.createdAt };
      return { status: 202, body: { data, meta: successMeta(req, mode, app.clock) } };
    });
  });

  app.post<{ Params: { taskId: string }; Body: DeepenRequest }>(
    '/decision/:taskId/deepen',
    {
      config: taskLimit,
      schema: {
        params: { type: 'object', required: ['taskId'], properties: { taskId: { type: 'string', minLength: 1, maxLength: 128 } } },
        body: ref('DeepenRequest'),
      },
    },
    async (req, reply) => {
      requireFeature(req, 'decision');
      const session = sessionOf(req);
      const parentMeta = app.tasks.meta(req.params.taskId, session.ownerKey);
      const { snapshot: parent } = app.tasks.snapshot(req.params.taskId, session.ownerKey);
      if (parentMeta.kind !== 'decision') throw new AppError('EVIDENCE_UNAVAILABLE', { message: '只有决策任务可以深入分析' });
      // 证据的数据模式必须与本次一致：演示证据不能进入真实分析，真实证据也不能被标成演示结果。
      if (parentMeta.dataMode !== dataModeOf(req)) throw new AppError('EVIDENCE_UNAVAILABLE', { message: '原任务的证据来自不同的数据模式，需要重新搜索' });
      if (app.tasks.isRunning(parentMeta.taskId)) throw new AppError('EVIDENCE_UNAVAILABLE', { message: '原任务还在检索，证据尚不完整' });
      // 只复用检索已完成的完整证据集：检索中途取消 / 失败的任务即使有部分证据也不能复用。
      if (!parentMeta.evidenceComplete || parent.evidence.length === 0) throw new AppError('EVIDENCE_UNAVAILABLE', { message: '原任务的检索没有全部成功（有角度搜索失败或中途停止），证据不完整，需要重新搜索后才能深入分析' });
      const engine = engineFor(req);
      const base = parentMeta.input as DecisionTaskInput;
      const input: DecisionTaskInput = { ...base, depth: req.body.depth };
      const mode = dataModeOf(req);
      return withIdempotency(req, reply, `decision.deepen:${parentMeta.taskId}`, () => {
        if (mode !== 'mock') app.quota.consumeAll(aiTaskCharges('decisionDevice', session.quotaKey, req.ip));
        const snap = app.tasks.create<DecisionTaskInput>({
          kind: 'decision',
          ownerKey: session.ownerKey,
          deviceId: session.quotaKey,
          dataMode: mode,
          input,
          parentTaskId: parentMeta.taskId,
          evidenceComplete: true,
          engine: (ctx) => engine.deepen(ctx, { evidence: parent.evidence }),
        });
        if (mode === 'mock') app.mockTransport.register(snap.taskId, req.mockProfile!.stream);
        const data: DecisionTaskCreated = { taskId: snap.taskId, status: 'submitting', kind: 'decision', parentTaskId: parentMeta.taskId, createdAt: snap.createdAt };
        return { status: 202, body: { data, meta: successMeta(req, mode, app.clock) } };
      });
    },
  );
};

