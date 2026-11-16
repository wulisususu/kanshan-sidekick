/**
 * 知乎账号绑定与收藏夹路由（契约 V1.2，tags: Zhihu Account）。
 *
 * 请求关联（官方回调实测不返 state，见 docs/reference/收藏夹授权联调交接_2026-11-16.md）：
 *   1. 桌面端 POST /zhihu/account/bind（带应用会话）→ 一次性浏览器入口 k；
 *   2. 系统浏览器打开 /zhihu/oauth/begin?k=…：k 作废，下发只对回调路径有效的 HttpOnly Cookie，带 state 跳转知乎；
 *   3. 知乎回调 /zhihu/oauth/callback：必须带这个 Cookie（同一浏览器），尝试未用过、未过期；带 state 时必须一致；
 *   4. 回调成功只进入 awaiting_confirm：桌面端显示授权得到的昵称，用户确认后才生效（防止别人把自己的账号塞进来）。
 * 未绑定 / 待确认 / 过期时收藏接口返回 409，绝不改用 Access Secret 所属账号。
 */
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { ref } from '../../core/contract.js';
import { AppError, UpstreamError, toAppError, validationError } from '../../core/errors.js';
import { iso, sendOk } from '../../core/http.js';
import { dataModeOf, sessionOf } from '../../core/session.js';
import { PAGES, sendPage } from './pages.js';
import type { ZhihuAccountService } from './service.js';
import type { AccountView } from './store.js';

const COOKIE = 'kanshan_zoa';

function cookieOf(req: FastifyRequest, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim();
      return /^[A-Za-z0-9_-]{20,64}$/.test(v) ? v : null;
    }
  }
  return null;
}

const q = (req: FastifyRequest, key: string, max = 512): string | null => {
  const v = (req.query as Record<string, unknown> | undefined)?.[key];
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === 'string' && s.length > 0 && s.length <= max ? s : null;
};

export function accountData(v: AccountView) {
  return {
    status: v.status,
    account: v.account ? { name: v.account.name, headline: v.account.headline, avatarUrl: v.account.avatarUrl } : null,
    boundAt: v.boundAt === null ? null : iso(v.boundAt),
    tokenExpiresAt: v.tokenExpiresAt === null ? null : iso(v.tokenExpiresAt),
    attempt: v.attempt ? { attemptId: v.attempt.attemptId, expiresAt: iso(v.attempt.expiresAt) } : null,
    lastFailure: v.lastFailure ? { reason: v.lastFailure.reason, at: iso(v.lastFailure.at) } : null,
    remoteRevoke: false,
  };
}

export const zhihuAccountRoutes: FastifyPluginAsync<{ service: ZhihuAccountService }> = async (app, { service }) => {
  /** 当前请求走演示数据还是真实绑定；真实绑定未开放时 403。 */
  const modeOf = (req: FastifyRequest): 'mock' | 'live' => {
    const mode = dataModeOf(req);
    if (mode === 'mock') return 'mock';
    if (!service.live) throw new AppError('FEATURE_DISABLED', { message: '知乎账号绑定暂未开放' });
    return 'live';
  };

  const setCookie = (reply: FastifyReply, value: string, maxAgeSec: number) => {
    const attrs = [`${COOKIE}=${value}`, `Path=${service.cookiePath}`, `Max-Age=${maxAgeSec}`, 'HttpOnly', 'SameSite=Lax'];
    if (service.secureCookie) attrs.push('Secure');
    reply.header('Set-Cookie', attrs.join('; '));
  };

  app.get('/zhihu/account', async (req, reply) => {
    const owner = sessionOf(req).ownerKey;
    if (modeOf(req) === 'mock') return sendOk(req, reply, accountData(service.mock.view(owner)), 'mock');
    return sendOk(req, reply, accountData(service.live!.store.view(owner)), 'live');
  });

  app.delete('/zhihu/account', async (req, reply) => {
    const owner = sessionOf(req).ownerKey;
    if (modeOf(req) === 'mock') {
      service.mock.unbind(owner);
      return sendOk(req, reply, accountData(service.mock.view(owner)), 'mock');
    }
    service.live!.store.unbind(owner);
    return sendOk(req, reply, accountData(service.live!.store.view(owner)), 'live');
  });

  app.post('/zhihu/account/bind', async (req, reply) => {
    const owner = sessionOf(req).ownerKey;
    if (modeOf(req) === 'mock') {
      const a = service.mock.start(owner);
      return sendOk(req, reply, { attemptId: a.attemptId, openUrl: null, expiresAt: iso(a.expiresAt) }, 'mock');
    }
    const a = service.live!.store.startAttempt(owner);
    return sendOk(req, reply, { attemptId: a.attemptId, openUrl: service.beginUrl(a.browserKey), expiresAt: iso(a.expiresAt) }, 'live');
  });

  app.post<{ Body: { attemptId: string; accept: boolean } }>('/zhihu/account/confirm', { schema: { body: ref('ZhihuConfirmRequest') } }, async (req, reply) => {
    const owner = sessionOf(req).ownerKey;
    const { attemptId, accept } = req.body;
    if (modeOf(req) === 'mock') {
      if (!service.mock.confirm(owner, attemptId, accept)) throw new AppError('ZHIHU_NOT_BOUND', { message: '没有等待确认的绑定，请重新绑定' });
      return sendOk(req, reply, accountData(service.mock.view(owner)), 'mock');
    }
    if (!service.live!.store.confirm(owner, attemptId, accept)) throw new AppError('ZHIHU_NOT_BOUND', { message: '没有等待确认的绑定（可能已过期），请重新绑定' });
    return sendOk(req, reply, accountData(service.live!.store.view(owner)), 'live');
  });

  // ---------- 浏览器端（公开路由，返回 HTML） ----------

  app.get('/zhihu/oauth/begin', { config: { public: true } }, async (req, reply) => {
    const live = service.live;
    const k = q(req, 'k', 64);
    if (!live || !k || !/^[A-Za-z0-9_-]{20,64}$/.test(k)) return sendPage(reply, 400, ...PAGES.badLink);
    const opened = live.store.openAttempt(k);
    if (!opened) return sendPage(reply, 400, ...PAGES.badLink);
    setCookie(reply, opened.cookie, 600);
    return reply.code(302).header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer').header('Location', live.oauth.authorizeUrl(opened.state)).send();
  });

  app.get('/zhihu/oauth/callback', { config: { public: true } }, async (req, reply) => {
    const live = service.live;
    if (!live) return sendPage(reply, 400, ...PAGES.mismatch);
    const cookie = cookieOf(req, COOKIE);
    setCookie(reply, '', 0); // 不论结果都清掉关联 Cookie
    const code = q(req, 'authorization_code') ?? q(req, 'code');
    if (!code || q(req, 'error', 128)) {
      live.store.failByCookie(cookie, 'denied');
      return sendPage(reply, 400, ...PAGES.denied);
    }
    const claim = live.store.claimAttempt(cookie, q(req, 'state', 128), service.allowMissingState);
    if ('failed' in claim) {
      req.log.warn({ reason: claim.failed, detail: claim.detail }, 'zhihu oauth callback rejected');
      const page = claim.detail === 'state_missing' ? PAGES.stateMissing : PAGES.mismatch;
      return sendPage(reply, 400, page[0], page[1]);
    }
    let token: { accessToken: string; expiresInSec: number };
    try {
      token = await live.oauth.exchange(code);
    } catch (err) {
      live.store.fail(claim.attemptId, 'exchange_failed');
      req.log.warn({ kind: err instanceof UpstreamError ? err.kind : 'unknown' }, 'zhihu oauth exchange failed');
      return sendPage(reply, 502, ...PAGES.failed);
    }
    try {
      const account = await live.oauth.profile(token.accessToken);
      if (!live.store.saveAuthorized(claim.ownerKey, claim.attemptId, token.accessToken, token.expiresInSec, account)) {
        req.log.info('zhihu oauth result discarded: attempt cancelled while exchanging');
        return sendPage(reply, 409, ...PAGES.cancelled);
      }
    } catch (err) {
      live.store.fail(claim.attemptId, 'profile_failed');
      req.log.warn({ kind: err instanceof UpstreamError ? err.kind : 'unknown' }, 'zhihu oauth profile failed');
      return sendPage(reply, 502, ...PAGES.failed);
    }
    return sendPage(reply, 200, ...PAGES.done);
  });

  // ---------- 收藏 ----------

  /** 取已确认、未过期的用户 token 调上游；知乎拒绝授权（20001 / 401）时标记过期并返回 409。 */
  async function withToken<T>(owner: string, fn: (token: string) => Promise<T>): Promise<T> {
    const live = service.live!;
    const t = live.store.usableToken(owner);
    if ('reason' in t) throw new AppError(t.reason === 'expired' ? 'ZHIHU_AUTH_EXPIRED' : 'ZHIHU_NOT_BOUND');
    try {
      return await fn(t.token);
    } catch (err) {
      if (err instanceof UpstreamError && err.kind === 'auth') {
        live.store.markExpired(owner);
        throw new AppError('ZHIHU_AUTH_EXPIRED');
      }
      throw toAppError(err);
    }
  }

  const intQ = (req: FastifyRequest, key: string, def: number, max: number): number => {
    const raw = q(req, key, 4);
    if (raw === null) return def;
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > max) throw validationError(key, 'invalid_value');
    return Number(raw);
  };

  app.get('/zhihu/favlists', async (req, reply) => {
    const owner = sessionOf(req).ownerKey;
    const limit = intQ(req, 'limit', 50, 50);
    const capturedAt = iso(app.clock.now());
    if (modeOf(req) === 'mock') return sendOk(req, reply, { items: service.mock.favlists(owner).slice(0, limit), capturedAt }, 'mock');
    const items = await withToken(owner, (t) => service.live!.data.favlists(t, limit));
    return sendOk(req, reply, { items, capturedAt }, 'live');
  });

  app.get<{ Params: { favlistId: string } }>('/zhihu/favlists/:favlistId/items', async (req, reply) => {
    const owner = sessionOf(req).ownerKey;
    const { favlistId } = req.params;
    if (!/^[0-9]{1,20}$/.test(favlistId)) throw validationError('favlistId', 'invalid_value');
    const offset = q(req, 'offset', 19) ?? '0';
    if (!/^[0-9]{1,19}$/.test(offset)) throw validationError('offset', 'invalid_value');
    const limit = intQ(req, 'limit', 20, 50);
    const capturedAt = iso(app.clock.now());
    if (modeOf(req) === 'mock') return sendOk(req, reply, { ...service.mock.items(owner, favlistId, Number(offset), limit), capturedAt }, 'mock');
    const page = await withToken(owner, (t) => service.live!.data.favlistItems(t, favlistId, offset, limit));
    return sendOk(req, reply, { ...page, capturedAt }, 'live');
  });

  app.get('/zhihu/collections/recent', async (req, reply) => {
    const owner = sessionOf(req).ownerKey;
    const limit = intQ(req, 'limit', 30, 50);
    const capturedAt = iso(app.clock.now());
    if (modeOf(req) === 'mock') return sendOk(req, reply, { ...service.mock.recent(owner, limit), capturedAt }, 'mock');
    const page = await withToken(owner, (t) => service.live!.data.recent(t, limit));
    return sendOk(req, reply, { ...page, capturedAt }, 'live');
  });
};
