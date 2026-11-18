/**
 * 奇旅路由（B2 起步）：POST /qilv/narrate —— 景点讲解任务。
 * 后续 B3–B5 在本文件继续挂 /qilv/journey/*。
 */
import type { FastifyPluginAsync } from 'fastify';
import { ref } from '../../core/contract.js';
import { AppError } from '../../core/errors.js';
import { successMeta } from '../../core/http.js';
import { withIdempotency } from '../../core/idempotency.js';
import { dataModeOf, requireFeature, sessionOf } from '../../core/session.js';
import type { QilvNarrateRequest, QilvTaskCreated } from '../../core/types.js';
import type { QilvNarrationEnginePort, QilvNarrationInput } from '../../core/engines.js';
import { scriptEngine } from '../../core/tasks/script-engine.js';
import { sceneOf } from './scenes.js';

export const qilvRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Body: QilvNarrateRequest }>('/qilv/narrate', { schema: { body: ref('QilvNarrateRequest') } }, async (req, reply) => {
    requireFeature(req, 'qilv');
    const session = sessionOf(req);
    const mode = dataModeOf(req);

    const scene = sceneOf(req.body.sceneId);
    if (!scene) throw new AppError('VALIDATION_ERROR', { message: '未知的景点场景' });

    return withIdempotency(req, reply, 'qilv.narrate', () => {
      const input: QilvNarrationInput = { sceneId: req.body.sceneId };
      const engine: QilvNarrationEnginePort =
        mode === 'mock'
          ? { run: (ctx) => scriptEngine<QilvNarrationInput>(app.mock.qilvScript(req.mockProfile!, 'narration'), app.config.mockTimeScale)(ctx) }
          : (() => {
              const live = app.liveEngines.qilvNarration;
              if (!live) throw new AppError('FEATURE_DISABLED');
              return live;
            })();
      const snap = app.tasks.create<QilvNarrationInput>({
        kind: 'qilv',
        ownerKey: session.ownerKey,
        deviceId: session.quotaKey,
        dataMode: mode,
        input,
        engine: (ctx) => engine.run(ctx),
      });
      if (mode === 'mock') app.mockTransport.register(snap.taskId, req.mockProfile!.stream);
      const data: QilvTaskCreated = { taskId: snap.taskId, status: 'submitting', kind: 'qilv', createdAt: snap.createdAt, journeyId: null };
      return { status: 202, body: { data, meta: successMeta(req, mode, app.clock) } };
    });
  });
};
