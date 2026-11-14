/** GET /api/v1/brief（API-04）。路由只做校验与分发，业务在 service.ts。 */
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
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

export interface DailyBriefRouteOptions {
  /** 由 app.ts 创建并共享给高赞题包调度（复用同一份热榜缓存）；未提供时自建。 */
  live?: BriefService;
}

/** 真实热榜服务：共享缓存 namespace 'daily-brief'，持久化到 SQLite，重启后仍可作为旧缓存兜底。 */
export function createLiveBriefService(app: Pick<FastifyInstance, 'zhihu' | 'quota' | 'clock' | 'snapshots'>): LiveBriefService {
  return new LiveBriefService({
    zhihu: app.zhihu,
    quota: app.quota,
    cache: new TtlCache<HotTopic[]>('daily-brief', app.clock, { max: 4, persist: app.snapshots }),
    clock: app.clock,
  });
}

export const dailyBriefRoutes: FastifyPluginAsync<DailyBriefRouteOptions> = async (app, opts) => {
  const live: BriefService = opts.live ?? createLiveBriefService(app);

  app.get<{ Querystring: { limit: number } }>('/brief', { schema: { querystring } }, async (req, reply) => {
    requireFeature(req, 'dailyBrief');
    const service = dataModeOf(req) === 'mock' ? new MockBriefService(app.mock, req.mockProfile!) : live;
    const { data, dataMode } = await service.getBrief(req.query.limit);
    return sendOk(req, reply, data, dataMode);
  });
};
