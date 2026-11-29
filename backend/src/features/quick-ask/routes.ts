/**
 * POST /api/v1/ask（API-06）。返回 202 + taskId；回答与来源通过通用任务接口（快照 / SSE）读取。
 * 本模块：请求校验、会话归属、来源卡映射；core/ask/engine.ts：引擎（模型流、降级、额度、任务状态）。
 */
import type { FastifyPluginAsync } from 'fastify';
import { ref } from '../../core/contract.js';
import { mockAskEngine, type AskTaskInput, type QuickAskEnginePort, type QuickAskHooks } from '../../core/engines.js';
import { AppError } from '../../core/errors.js';
import { successMeta } from '../../core/http.js';
import { withIdempotency } from '../../core/idempotency.js';
import { aiTaskCharges } from '../../core/quota.js';
import { dataModeOf, requireFeature, sessionOf } from '../../core/session.js';
import type { AskRequest, AskTaskCreated } from '../../core/types.js';
import { ConversationStore } from './conversations.js';
import { selectSources } from './sources.js';
import { normalizeQuestion } from './validate.js';

/** 只含来源卡映射的钩子（不带追问上下文；测试与 Mock 引擎使用）。 */
export const quickAskHooks: QuickAskHooks = {
  selectSources: (items, question, capturedAt) => selectSources(items, question, capturedAt),
};

/** 提供给引擎的业务钩子：来源卡映射 + 追问上下文（按会话读取、回答完成后记录）。 */
export function createQuickAskHooks(conversations: ConversationStore): QuickAskHooks {
  return {
    selectSources: (items, question, capturedAt) => selectSources(items, question, capturedAt),
    history: (conversationId) => conversations.history(conversationId),
    recordTurn: (turn) => conversations.recordTurn(turn),
  };
}

export const quickAskRoutes: FastifyPluginAsync = async (app) => {
  const conversations = new ConversationStore(app.db, app.clock);
  const hooks = createQuickAskHooks(conversations);
  const purge = setInterval(() => {
    try {
      conversations.purge();
    } catch (err) {
      app.log.warn({ err: err instanceof Error ? err.name : typeof err }, 'conversation purge failed');
    }
  }, 30 * 60_000);
  purge.unref();
  app.addHook('onClose', async () => clearInterval(purge));

  app.post<{ Body: AskRequest }>('/ask', { config: { rateLimit: { max: app.config.taskRateLimitPerMinute, timeWindow: 60_000 } }, schema: { body: ref('AskRequest') } }, async (req, reply) => {
    requireFeature(req, 'quickAsk');
    const session = sessionOf(req);
    const question = normalizeQuestion(req.body.question);
    const mode = dataModeOf(req);

    let engine: QuickAskEnginePort;
    if (mode === 'mock') {
      if (req.mockProfile!.service === 'quota-exhausted') throw new AppError('QUOTA_EXHAUSTED', { message: '今天的直答次数用完了' });
      engine = mockAskEngine(app.mock, req.mockProfile!, app.config.mockTimeScale);
    } else {
      const live = app.liveEngines.ask;
      if (!live) throw new AppError('FEATURE_DISABLED');
      engine = live;
    }

    return withIdempotency(req, reply, 'ask', () => {
      const conversationId = conversations.resolve(req.body.conversationId, session.ownerKey, mode);
      // 真实数据才扣单设备 / 单 IP 配额；放在幂等回调里，重放不重复扣；追问会话校验通过后再扣
      if (mode !== 'mock') app.quota.consumeAll(aiTaskCharges('askDevice', session.quotaKey, req.ip));
      const input: AskTaskInput = { question, conversationId, sourceContext: req.body.sourceContext ?? 'panel' };
      const snap = app.tasks.create<AskTaskInput>({
        kind: 'ask',
        ownerKey: session.ownerKey,
        deviceId: session.quotaKey,
        dataMode: mode,
        input,
        conversationId,
        engine: (ctx) => engine.run(ctx, mode === 'mock' ? quickAskHooks : hooks),
      });
      if (mode === 'mock') app.mockTransport.register(snap.taskId, req.mockProfile!.stream);
      const data: AskTaskCreated = { taskId: snap.taskId, conversationId, kind: 'ask', status: 'submitting', createdAt: snap.createdAt };
      return { status: 202, body: { data, meta: successMeta(req, mode, app.clock) } };
    });
  });
};
