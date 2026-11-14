/** API-02 健康检查、API-03 额度（队长）。 */
import type { FastifyPluginAsync } from 'fastify';
import { AppError } from '../core/errors.js';
import { iso, sendOk } from '../core/http.js';
import { dataModeOf, sessionOf } from '../core/session.js';
import type { HealthData } from '../core/types.js';

export const systemRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', { config: { public: true } }, async (req, reply) => {
    let dbOk = true;
    try {
      app.db.prepare('SELECT 1').get();
    } catch {
      dbOk = false;
    }
    // 数据库不可用：进程无法服务，返回非 2xx（规范 API-02）。
    if (!dbOk) throw new AppError('UPSTREAM_UNAVAILABLE', { message: '服务暂时不可用' });
    // live 模式缺少上游密钥时为 degraded：能响应，但真实数据能力不完整。不返回具体缺哪个密钥。
    const degraded = app.config.mode === 'live' && (!app.config.zhihu.accessSecret || !app.config.deepseek.apiKey);
    const data: HealthData = { status: degraded ? 'degraded' : 'ok', version: app.config.version, now: iso(app.clock.now()) };
    return sendOk(req, reply, data, app.config.mode === 'mock' ? 'mock' : 'live');
  });

  app.get('/usage', async (req, reply) => {
    const session = sessionOf(req);
    if (dataModeOf(req) === 'mock') {
      const profile = req.mockProfile!;
      const usage = app.mock.usage(profile.service === 'quota-exhausted' ? 'quota-exhausted' : 'normal');
      return sendOk(req, reply, usage, 'mock');
    }
    return sendOk(req, reply, app.quota.usage(session.deviceId), 'live');
  });
};
