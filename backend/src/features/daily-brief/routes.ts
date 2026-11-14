/** GET /api/v1/brief（API-04）。路由只做校验与分发，业务在 service.ts。 */
import type { FastifyPluginAsync } from 'fastify';
import { TtlCache } from '../../core/cache.js';
import { sendOk } from '../../core/http.js';
import { dataModeOf, requireFeature } from '../../core/session.js';
import type { HotTopic } from '../../core/types.js';
import { LiveBriefService, MockBriefService, type BriefService } from './service.js';

const querystring = {
  type: 'object',
  additionalProperties: false,
  properties: { limit: { type: 'integer', minimum: 1, maximum: 30, default: 30 } },
} as const;

export const dailyBriefRoutes: FastifyPluginAsync = async (app) => {
  const live: BriefService = new LiveBriefService({
    zhihu: app.zhihu,
    quota: app.quota,
    cache: new TtlCache<HotTopic[]>('daily-brief', app.clock, { max: 4, persist: app.snapshots }),
    clock: app.clock,
  });

  app.get<{ Querystring: { limit: number } }>('/brief', { schema: { querystring } }, async (req, reply) => {
    requireFeature(req, 'dailyBrief');
    const service = dataModeOf(req) === 'mock' ? new MockBriefService(app.mock, req.mockProfile!) : live;
    const { data, dataMode } = await service.getBrief(req.query.limit);
    return sendOk(req, reply, data, dataMode);
  });
};
