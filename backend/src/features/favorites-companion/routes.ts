/**
 * POST /api/v1/favorites/discover（契约 V1.4，tags: Favorites Companion）。
 * 需要匿名会话；只在接入知乎搜索时开放，否则 403 FEATURE_DISABLED（桌面端据此改走个人直连或老收藏回顾）。
 * 独立轻额度 discoverDevice（按计数主体，默认每天 20 次），不占随手问 / 拿主意；另受每 IP 每分钟的任务限流。
 */
import type { FastifyPluginAsync } from 'fastify';
import { ref } from '../../core/contract.js';
import { AppError, toAppError, validationError } from '../../core/errors.js';
import { sendOk } from '../../core/http.js';
import { sessionOf } from '../../core/session.js';
import { CachedZhihuSearch } from '../../core/zhihu/search.js';
import { zhihuConfigured } from '../../core/zhihu/unconfigured.js';
import { sanitizeZhihuUrl } from '../../core/zhihu/url.js';
import { discover, type DiscoverRequest } from './service.js';

/** V1.2 §5.3：搜索按查询缓存 6 小时（与决策证据同一档，极省额度）。 */
const DISCOVER_SEARCH_TTL_MS = 6 * 3600_000;

export const favoritesCompanionRoutes: FastifyPluginAsync = async (app) => {
  const search = new CachedZhihuSearch({ zhihu: app.zhihu, quota: app.quota, clock: app.clock }, DISCOVER_SEARCH_TTL_MS);
  const log = app.log.child({ module: 'favorites-companion' });

  app.post<{ Body: DiscoverRequest }>(
    '/favorites/discover',
    { config: { rateLimit: { max: app.config.taskRateLimitPerMinute, timeWindow: 60_000 } }, schema: { body: ref('FavoritesDiscoverRequest') } },
    async (req, reply) => {
      if (!zhihuConfigured(app.zhihu)) throw new AppError('FEATURE_DISABLED', { message: '服务端还没有接入知乎搜索' });
      const body = req.body;
      body.seeds.forEach((s, i) => {
        if (!s.title.trim()) throw validationError(`seeds.${i}.title`, 'required', '收藏标题不能为空');
        if (s.url !== '' && !sanitizeZhihuUrl(s.url)) throw validationError(`seeds.${i}.url`, 'untrusted_url', '只接受知乎官方链接');
      });
      const session = sessionOf(req);
      app.quota.consume({ resource: 'discoverDevice', deviceId: session.quotaKey });
      try {
        const { data, fromCache } = await discover({ search, model: app.model, quota: app.quota, clock: app.clock, log }, body);
        return sendOk(req, reply, data, fromCache ? 'cache' : 'live');
      } catch (err) {
        throw toAppError(err);
      }
    },
  );
};
