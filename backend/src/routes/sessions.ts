/** API-01 创建匿名应用会话（队长）。 */
import type { FastifyPluginAsync } from 'fastify';
import { ref } from '../core/contract.js';
import { featureDisabled } from '../core/errors.js';
import { iso, sendOk } from '../core/http.js';
import { bearerToken } from '../core/session.js';
import type { SessionData, SessionRequest } from '../core/types.js';

export const sessionRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Body: SessionRequest }>(
    '/sessions',
    { config: { public: true }, schema: { body: ref('SessionRequest') } },
    async (req, reply) => {
      const body = req.body;
      const demo = body.demoMode === true;
      // live 服务默认不允许演示数据（规范 2.3）；mock 服务本身就只提供演示数据。
      if (demo && app.config.mode === 'live' && !app.config.allowDemoSessions) throw featureDisabled('演示模式未开放');
      // 可选续期：携带上一个会话 token（同一 deviceId、宽限期内、未吊销）则继承任务归属，旧 token 随即吊销。
      const { token, session } = app.sessions.create(body, demo, bearerToken(req));
      const mode = app.config.mode === 'mock' || demo ? 'mock' : 'live';
      const data: SessionData = { sessionToken: token, expiresAt: iso(session.expiresAt), features: app.features(mode) };
      // 会话本身是服务端真实签发的，dataMode=live；mock 服务器上标 mock，避免误认为接入了真实服务。
      return sendOk(req, reply, data, app.config.mode === 'mock' ? 'mock' : 'live');
    },
  );
};
