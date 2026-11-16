/** API-01 创建匿名应用会话（队长）。 */
import type { FastifyPluginAsync } from 'fastify';
import { ref } from '../core/contract.js';
import { featureDisabled } from '../core/errors.js';
import { iso, sendOk } from '../core/http.js';
import { accessLabelFor, accessRequired, bearerToken, renewalRejected } from '../core/session.js';
import type { SessionData, SessionRequest } from '../core/types.js';

export const sessionRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Body: SessionRequest }>(
    '/sessions',
    { config: { public: true, rateLimit: { max: app.config.sessionRateLimitPerMinute, timeWindow: 60_000 } }, schema: { body: ref('SessionRequest') } },
    async (req, reply) => {
      const body = req.body;
      const demo = body.demoMode === true;
      // live 服务默认不允许演示数据（规范 2.3）；mock 服务本身就只提供演示数据。
      if (demo && app.config.mode === 'live' && !app.config.allowDemoSessions) throw featureDisabled('演示模式未开放');
      // 可选续期：携带上一个会话 token 则继承任务归属（规则见 core/session.ts）；
      // 携带了但无法续期 → 401 renewal_rejected，不悄悄换成新归属。格式不对的 Authorization 同样视为无法续期。
      const presented = req.headers.authorization !== undefined;
      const previous = bearerToken(req);
      if (presented && previous === null) throw renewalRejected();
      // 体验码：开启访问控制时必填且必须有效；未开启时有效的体验码也会记录（按体验码计额度），无效的忽略。
      const accessLabel = accessLabelFor(body.accessCode, app.config.access.codes);
      if (app.config.access.required && !accessLabel) throw accessRequired();
      const { token, session } = app.sessions.create(body, demo, previous, accessLabel);
      const mode = app.config.mode === 'mock' || demo ? 'mock' : 'live';
      const data: SessionData = { sessionToken: token, expiresAt: iso(session.expiresAt), features: app.features(mode) };
      // 会话本身是服务端真实签发的，dataMode=live；mock 服务器上标 mock，避免误认为接入了真实服务。
      return sendOk(req, reply, data, app.config.mode === 'mock' ? 'mock' : 'live');
    },
  );
};
