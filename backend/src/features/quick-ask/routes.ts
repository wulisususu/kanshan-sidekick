/**
 * POST /api/v1/ask（API-06）。返回 202 + taskId；回答与来源通过通用任务接口（快照 / SSE）读取。
 * 队友 C：请求校验、会话归属、来源卡映射；队长：引擎（模型流、降级、额度、任务状态）。
 */
import type { FastifyPluginAsync } from 'fastify';
import { ref } from '../../core/contract.js';
import { mockAskEngine, type AskTaskInput, type QuickAskEnginePort, type QuickAskHooks } from '../../core/engines.js';
import { AppError } from '../../core/errors.js';
import { successMeta } from '../../core/http.js';
import { withIdempotency } from '../../core/idempotency.js';
import { dataModeOf, requireFeature, sessionOf } from '../../core/session.js';
import type { AskRequest, AskTaskCreated } from '../../core/types.js';
import { ConversationStore } from './conversations.js';
import { mapSources } from './sources.js';
import { normalizeQuestion } from './validate.js';

export const quickAskHooks: QuickAskHooks = {
  mapSources: (items, question) => mapSources(items, question, new Date().toISOString()),
};

export const quickAskRoutes: FastifyPluginAsync = async (app) => {
  const conversations = new ConversationStore(app.db, app.clock);

  app.post<{ Body: AskRequest }>('/ask', { schema: { body: ref('AskRequest') } }, async (req, reply) => {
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
      const input: AskTaskInput = { question, conversationId, sourceContext: req.body.sourceContext ?? 'panel' };
      const snap = app.tasks.create<AskTaskInput>({
        kind: 'ask',
        ownerKey: session.ownerKey,
        deviceId: session.deviceId,
        dataMode: mode,
        input,
        conversationId,
        engine: (ctx) => engine.run(ctx, quickAskHooks),
      });
      if (mode === 'mock') app.mockTransport.register(snap.taskId, req.mockProfile!.stream);
      const data: AskTaskCreated = { taskId: snap.taskId, conversationId, kind: 'ask', status: 'submitting', createdAt: snap.createdAt };
      return { status: 202, body: { data, meta: successMeta(req, mode, app.clock) } };
    });
  });
};
