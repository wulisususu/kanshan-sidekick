/** GET /api/v1/game/high-vote/pack（API-05）。只读已缓存题包。 */
import type { FastifyPluginAsync } from 'fastify';
import { sendOk } from '../../core/http.js';
import { dataModeOf, requireFeature } from '../../core/session.js';
import { PackStore, toGamePack } from './store.js';

const querystring = {
  type: 'object',
  additionalProperties: false,
  properties: { limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
} as const;

export const highVoteRoutes: FastifyPluginAsync = async (app) => {
  const store = new PackStore(app.db, app.clock);

  app.get<{ Querystring: { limit: number } }>('/game/high-vote/pack', { schema: { querystring } }, async (req, reply) => {
    requireFeature(req, 'highVote');
    const limit = req.query.limit;
    if (dataModeOf(req) === 'mock') {
      const pack = app.mock.pack(req.mockProfile!.game);
      pack.questions = pack.questions.slice(0, limit);
      return sendOk(req, reply, pack, 'mock');
    }
    // 题包是定时生成并存储的快照，不是本次实时抓取：dataMode=cache，capturedAt 标明抓取时间。
    return sendOk(req, reply, toGamePack(store.latest(), limit), 'cache');
  });
};
