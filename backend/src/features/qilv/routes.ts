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
import type { QilvJourneyPlanData, QilvJourneyPlanRequest, QilvNarrateRequest, QilvTaskCreated } from '../../core/types.js';
import type { QilvNarrationEnginePort, QilvNarrationInput } from '../../core/engines.js';
import { scriptEngine } from '../../core/tasks/script-engine.js';
import { newId } from '../../core/ids.js';
import { sceneOf } from './scenes.js';
import { JourneyStore } from './journey-store.js';
import { mockPlan, planJourney } from './journey-plan.js';

export const qilvRoutes: FastifyPluginAsync = async (app) => {
  const journeys = new JourneyStore(app.db, (prefix) => newId(prefix), app.clock.now);
  const model = app.model;
  const quota = app.quota;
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

  // B3 旅程规划（同步）：创建旅程并返回 journeyId；城市未知 404，不建旅程
  app.post<{ Body: QilvJourneyPlanRequest }>(
    '/qilv/journey/plan',
    { schema: { body: ref('QilvJourneyPlanRequest') } },
    async (req, reply) => {
      requireFeature(req, 'qilv');
      const session = sessionOf(req);
      const mode = dataModeOf(req);
      return withIdempotency(req, reply, 'qilv.plan', async () => {
        const partial = mode === 'mock' ? mockPlan(app.clock, req.body) : await planJourney({ model, quota, clock: app.clock }, req.body);
        const journeyId = journeys.create(session.ownerKey, partial);
        const data: QilvJourneyPlanData = { ...partial, journeyId };
        return { status: 200, body: { data, meta: successMeta(req, mode, app.clock) } };
      });
    },
  );
};
