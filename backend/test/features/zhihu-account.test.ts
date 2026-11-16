import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { scrubUrl } from '../../src/app.js';
import { loadConfig } from '../../src/core/config.js';
import { parseLossless } from '../../src/features/zhihu-account/index.js';
import { expectContract, makeApp, newSession, type TestSession } from '../helpers.js';

const SECRET = 'access-secret-for-tests-0123456789';
const APP_KEY = 'app-key-for-tests-abcdef';
const TOKEN_KEY = Buffer.alloc(32, 7).toString('base64');
const REDIRECT = 'https://kanshan.example.com/proxy/api/v1/zhihu/oauth/callback';
const BIG_ID = '1234567890123456789'; // > 2^53，按 Number 解析会变成 …800

const LIVE_ENV = {
  KANSHAN_MODE: 'live',
  ZHIHU_ACCESS_SECRET: SECRET,
  ZHIHU_OAUTH_ENABLED: 'true',
  ZHIHU_OAUTH_APP_ID: 'app123',
  ZHIHU_OAUTH_APP_KEY: APP_KEY,
  ZHIHU_OAUTH_REDIRECT_URI: REDIRECT,
  ZHIHU_OAUTH_TOKEN_KEY: TOKEN_KEY,
};

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

/** 知乎 OAuth + 用户数据接口替身。不带 X-OAuth-Token 时返回“开发者本人”的收藏，用来发现是否错误回退。 */
function fakeZhihu() {
  const seen: Seen[] = [];
  const tokens: Record<string, { user: Record<string, unknown> } | 'expired'> = {
    'tok-A-0123456789abcdef': { user: { uid: 969570047710216200, hash_id: 'hashA', fullname: '用户 A', headline: '一句话', avatar_path: 'https://picx.zhimg.com/a.jpg' } },
    'tok-B-0123456789abcdef': { user: { uid: 1, hash_id: 'hashB', fullname: '用户 B', avatar_path: 'http://evil.example.com/b.jpg' } },
    'tok-X-0123456789abcdef': 'expired',
    // code-N：token 与用户信息都用活动方参考实现提到的另一种包裹形态（Data 嵌套 + PascalCase 字段）
    'tok-N-0123456789abcdef': { user: { Data: { HashId: 'hashN', Fullname: '用户 N', AvatarUrl: 'https://picx.zhimg.com/n.jpg', Headline: '嵌套环境' } } },
  };
  const codes: Record<string, string> = { 'code-A': 'tok-A-0123456789abcdef', 'code-B': 'tok-B-0123456789abcdef', 'code-X': 'tok-X-0123456789abcdef', 'code-N': 'tok-N-0123456789abcdef' };
  const json = (v: unknown, status = 200) => new Response(typeof v === 'string' ? v : JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  /** 测试用闸门：设置后 /access_token 要等 release() 才返回，用来制造“授权还在路上”的时序。 */
  let gate: Promise<void> | null = null;
  let gatedCode: string | null = null;
  let release: () => void = () => undefined;
  /** code 为空时挡住所有换 token 请求，否则只挡这个授权码。 */
  const hold = (code: string | null = null) => {
    gatedCode = code;
    gate = new Promise((r) => (release = () => { gate = null; r(); }));
  };
  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (gate && input.endsWith('/access_token')) {
      const code = new URLSearchParams(typeof init?.body === 'string' ? init.body : '').get('code');
      if (gatedCode === null || code === gatedCode) await gate;
    }
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = typeof init?.body === 'string' ? init.body : null;
    seen.push({ url: input, method: init?.method ?? 'GET', headers, body });
    const u = new URL(input);
    if (u.pathname === '/access_token') {
      const f = new URLSearchParams(body ?? '');
      if (f.get('app_id') !== 'app123' || f.get('app_key') !== APP_KEY || f.get('grant_type') !== 'authorization_code' || f.get('redirect_uri') !== REDIRECT) return json({ code: 400, msg: 'bad client' });
      const tok = codes[f.get('code') ?? ''];
      if (!tok) return json({ code: 401, msg: 'invalid code' });
      if (f.get('code') === 'code-N') return json({ code: 20000, Data: { access_token: tok, expires_in: 1800 } });
      return json({ access_token: tok, token_type: 'Bearer', expires_in: 3600, code: 20000 });
    }
    if (u.pathname === '/user') {
      const t = tokens[(headers.authorization ?? '').replace(/^Bearer /, '')];
      return t && t !== 'expired' ? json(t.user) : json({ code: 404, data: "User don't exist" });
    }
    if (u.pathname.startsWith('/api/v1/user/')) {
      if (headers.authorization !== `Bearer ${SECRET}` || !/^\d+$/.test(headers['x-request-timestamp'] ?? '')) return json({ Code: 20001, Message: 'auth' });
      const oauth = headers['x-oauth-token'];
      if (!oauth) {
        // 开发者本人的数据：被调用就说明错误回退了
        return json({ Code: 0, Message: 'success', Data: { Items: [{ UrlToken: 42, Url: 'https://www.zhihu.com/collection/42', Title: '开发者本人的收藏夹', Description: '', IsPublic: true }] } });
      }
      if (tokens[oauth] === 'expired') return json({ Code: 20001, Message: 'token expired' });
      if (u.pathname === '/api/v1/user/favlists') {
        return json(`{"Code":0,"Message":"success","Data":{"Items":[{"UrlToken":${BIG_ID},"Url":"https://www.zhihu.com/collection/${BIG_ID}","Title":"我的收藏","Description":"","IsPublic":true},{"UrlToken":7,"Url":"javascript:alert(1)","Title":"坏链接","Description":"x","IsPublic":true}]}}`);
      }
      if (u.pathname === '/api/v1/user/favlist_contents') {
        const offset = Number(u.searchParams.get('Offset'));
        const item = (i: number) => `{"ContentType":"Answer","Url":"https://www.zhihu.com/question/1/answer/${i}","CreatedAt":1700000000,"FavTime":1790000000,"LikeCount":${i},"CommentCount":0,"FavoriteCount":3,"Title":"收藏 ${i}","Summary":"","Favlists":[{"UrlToken":${BIG_ID},"Title":"我的收藏","Url":"https://www.zhihu.com/collection/${BIG_ID}"}],"Author":{"Name":"作者","UrlToken":"a","Url":"https://www.zhihu.com/people/a","Gender":0,"Headline":""}}`;
        if (offset === 0) return json(`{"Code":0,"Message":"success","Data":{"Items":[${item(1)},${item(2)}],"Paging":{"IsEnd":false,"NextOffset":"2","Totals":3}}}`);
        return json(`{"Code":0,"Message":"success","Data":{"Items":[${item(3)}],"Paging":{"IsEnd":true,"Totals":3}}}`);
      }
      if (u.pathname === '/api/v1/user/collections') {
        return json({ Code: 0, Message: 'success', Data: { Items: [{ ContentType: 'article', Url: 'https://zhuanlan.zhihu.com/p/1', CreatedAt: 1700000000, FavTime: 1790000000, LikeCount: 5, CommentCount: 1, FavoriteCount: 2, Title: '近期收藏', Summary: '摘要', Favlists: [] }] } });
      }
    }
    return json({ Code: 90001 }, 500);
  };
  /** 模拟用户在知乎取消授权 / token 被服务端判定失效。 */
  const revoke = (token: string) => {
    tokens[token] = 'expired';
  };
  return { fetch, seen, revoke, hold, release: () => release() };
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function clock(start = Date.parse('2026-11-16T10:00:00Z')) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

async function liveApp(extraEnv: Record<string, string> = {}, opts: { logs?: string[]; clockRef?: ReturnType<typeof clock> } = {}) {
  const z = fakeZhihu();
  const c = opts.clockRef ?? clock();
  const stream = new PassThrough();
  if (opts.logs) stream.on('data', (b) => opts.logs!.push(String(b)));
  app = await makeApp({ ...LIVE_ENV, LOG_LEVEL: opts.logs ? 'info' : 'silent', ...extraEnv }, { zhihuAccountFetch: z.fetch, clock: c, logStream: opts.logs ? stream : undefined });
  return { z, c };
}

const local = (url: string) => url.replace('https://kanshan.example.com/proxy', '');

/** 发起绑定并在“浏览器”里打开入口，返回关联 Cookie、state 与 attemptId。 */
async function startInBrowser(s: TestSession) {
  const bind = await app!.inject({ method: 'POST', url: '/api/v1/zhihu/account/bind', headers: s.auth, payload: {} });
  expect(bind.statusCode, bind.body).toBe(200);
  expectContract(app!, bind, 'ZhihuBindStart');
  const { openUrl, attemptId } = bind.json().data;
  expect(openUrl).toMatch(/^https:\/\/kanshan\.example\.com\/proxy\/api\/v1\/zhihu\/oauth\/begin\?k=[A-Za-z0-9_-]{20,64}$/);
  const begin = await app!.inject({ method: 'GET', url: local(openUrl) });
  expect(begin.statusCode).toBe(302);
  const loc = new URL(String(begin.headers.location));
  expect(loc.origin + loc.pathname).toBe('https://openapi.zhihu.com/authorize');
  expect(Object.fromEntries(loc.searchParams)).toMatchObject({ redirect_uri: REDIRECT, app_id: 'app123', response_type: 'code' });
  const setCookie = String(begin.headers['set-cookie']);
  expect(setCookie).toMatch(/^kanshan_zoa=[A-Za-z0-9_-]+; Path=\/proxy\/api\/v1\/zhihu\/oauth; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/);
  const cookie = setCookie.split(';')[0]!;
  return { cookie, state: loc.searchParams.get('state')!, attemptId, openUrl };
}

const callback = (query: string, cookie?: string) =>
  app!.inject({ method: 'GET', url: `/api/v1/zhihu/oauth/callback?${query}`, headers: cookie ? { cookie } : {} });
const account = async (s: TestSession) => {
  const r = await app!.inject({ method: 'GET', url: '/api/v1/zhihu/account', headers: s.auth });
  expect(r.statusCode, r.body).toBe(200);
  expectContract(app!, r, 'ZhihuAccountData');
  return r.json().data;
};
const favlists = (s: TestSession) => app!.inject({ method: 'GET', url: '/api/v1/zhihu/favlists', headers: s.auth });

describe('知乎账号绑定：授权链路', () => {
  it('发起 → 浏览器入口（一次性）→ 回调 → 待确认 → 确认后才能读收藏；token 不出现在任何响应里', async () => {
    const { z } = await liveApp();
    const s = await newSession(app!);
    expect((await account(s)).status).toBe('unbound');

    const { cookie, attemptId, openUrl, state } = await startInBrowser(s);
    // 入口只能打开一次
    const again = await app!.inject({ method: 'GET', url: local(openUrl) });
    expect(again.statusCode).toBe(400);
    expect(again.headers['content-type']).toContain('text/html');
    expect((await account(s)).status).toBe('pending');

    const done = await callback(`authorization_code=code-A&state=${state}`, cookie);
    expect(done.statusCode).toBe(200);
    expect(done.body).toContain('授权完成');
    expect(done.body).not.toContain('code-A');
    expect(done.body).not.toContain('tok-A');
    expect(done.headers['referrer-policy']).toBe('no-referrer');
    expect(String(done.headers['set-cookie'])).toContain('Max-Age=0');

    const pending = await account(s);
    expect(pending).toMatchObject({ status: 'awaiting_confirm', account: { name: '用户 A', headline: '一句话', avatarUrl: 'https://picx.zhimg.com/a.jpg' }, attempt: { attemptId }, remoteRevoke: false });
    expect(JSON.stringify(pending)).not.toContain('tok-A');
    // 确认之前不能读收藏
    const early = await favlists(s);
    expect(early.statusCode).toBe(409);
    expect(early.json().error.code).toBe('ZHIHU_NOT_BOUND');

    const wrong = await app!.inject({ method: 'POST', url: '/api/v1/zhihu/account/confirm', headers: s.auth, payload: { attemptId: 'zat_wrongwrongwrong', accept: true } });
    expect(wrong.statusCode).toBe(409);
    const ok = await app!.inject({ method: 'POST', url: '/api/v1/zhihu/account/confirm', headers: s.auth, payload: { attemptId, accept: true } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().data).toMatchObject({ status: 'bound', account: { name: '用户 A' }, attempt: null });

    const list = await favlists(s);
    expect(list.statusCode, list.body).toBe(200);
    expectContract(app!, list, 'ZhihuFavlistsData');
    // 64 位收藏夹 ID 不丢精度；非 http(s) 链接被丢弃
    expect(list.json().data.items).toEqual([{ favlistId: BIG_ID, title: '我的收藏', description: null, isPublic: true, url: `https://www.zhihu.com/collection/${BIG_ID}` }]);
    expect(list.json().meta.dataMode).toBe('live');

    // 每次读用户数据都同时带 Access Secret、用户 token 和时间戳；从未出现不带用户 token 的请求
    const userCalls = z.seen.filter((r) => r.url.includes('/api/v1/user/'));
    expect(userCalls.length).toBeGreaterThan(0);
    for (const r of userCalls) {
      expect(r.headers['x-oauth-token']).toBe('tok-A-0123456789abcdef');
      expect(r.headers.authorization).toBe(`Bearer ${SECRET}`);
      expect(r.headers['x-request-timestamp']).toMatch(/^\d{10}$/);
    }
  });

  it('token / 用户信息换成 Data 包裹与 PascalCase 字段时同样能绑定（活动方参考实现的兼容形态）', async () => {
    const { z } = await liveApp();
    const s = await newSession(app!);
    const { cookie, state } = await startInBrowser(s);
    const done = await callback(`authorization_code=code-N&state=${state}`, cookie);
    expect(done.statusCode).toBe(200);

    const pending = await account(s);
    expect(pending).toMatchObject({ status: 'awaiting_confirm', account: { name: '用户 N', headline: '嵌套环境', avatarUrl: 'https://picx.zhimg.com/n.jpg' } });
    expect(JSON.stringify(pending)).not.toContain('tok-N');

    const ok = await app!.inject({ method: 'POST', url: '/api/v1/zhihu/account/confirm', headers: s.auth, payload: { attemptId: pending.attempt!.attemptId, accept: true } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().data).toMatchObject({ status: 'bound', account: { name: '用户 N' } });

    const list = await favlists(s);
    expect(list.statusCode, list.body).toBe(200);
    const userCalls = z.seen.filter((r) => r.url.includes('/api/v1/user/'));
    expect(userCalls.length).toBeGreaterThan(0);
    for (const r of userCalls) expect(r.headers['x-oauth-token']).toBe('tok-N-0123456789abcdef');
  });

  it('分页按 nextOffset 原样续读；近期收藏没有分页', async () => {
    await liveApp();
    const s = await newSession(app!);
    await bindAndConfirm(s, 'code-A');
    const p1 = await app!.inject({ method: 'GET', url: `/api/v1/zhihu/favlists/${BIG_ID}/items?limit=2`, headers: s.auth });
    expect(p1.statusCode, p1.body).toBe(200);
    expectContract(app!, p1, 'ZhihuFavItemsData');
    const d1 = p1.json().data;
    expect(d1).toMatchObject({ isEnd: false, nextOffset: '2', total: 3 });
    expect(d1.items[0]).toMatchObject({ title: '收藏 1', contentType: 'answer', summary: null, favTime: '2026-09-21T14:13:20Z', author: { name: '作者', url: 'https://www.zhihu.com/people/a' }, favlists: [{ favlistId: BIG_ID, title: '我的收藏' }] });
    const p2 = await app!.inject({ method: 'GET', url: `/api/v1/zhihu/favlists/${BIG_ID}/items?offset=${d1.nextOffset}&limit=2`, headers: s.auth });
    expect(p2.json().data).toMatchObject({ isEnd: true, nextOffset: null });
    expect(p2.json().data.items.map((i: { title: string }) => i.title)).toEqual(['收藏 3']);

    const recent = await app!.inject({ method: 'GET', url: '/api/v1/zhihu/collections/recent', headers: s.auth });
    expectContract(app!, recent, 'ZhihuFavItemsData');
    expect(recent.json().data).toMatchObject({ isEnd: true, nextOffset: null, total: null, items: [{ title: '近期收藏', contentType: 'article' }] });

    const bad = await app!.inject({ method: 'GET', url: '/api/v1/zhihu/favlists/abc/items', headers: s.auth });
    expect(bad.statusCode).toBe(400);
  });

  it('不同用户互相隔离：B 看不到 A 的绑定，也不会触发任何用户数据请求', async () => {
    const { z } = await liveApp();
    const a = await newSession(app!);
    const b = await newSession(app!);
    await bindAndConfirm(a, 'code-A');
    const before = z.seen.length;
    expect((await account(b)).status).toBe('unbound');
    const r = await favlists(b);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('ZHIHU_NOT_BOUND');
    expect(z.seen.length).toBe(before);
    // B 也无法确认 A 的尝试
    const aView = await account(a);
    expect(aView.status).toBe('bound');
  });

  it('A 的入口被 B 的浏览器打开（链接泄露）：授权得到的是 B 的账号，A 在确认时能看出来并拒绝', async () => {
    await liveApp();
    const a = await newSession(app!);
    const { cookie, attemptId, state } = await startInBrowser(a);
    await callback(`authorization_code=code-B&state=${state}`, cookie);
    const v = await account(a);
    expect(v).toMatchObject({ status: 'awaiting_confirm', account: { name: '用户 B', avatarUrl: null } });
    const no = await app!.inject({ method: 'POST', url: '/api/v1/zhihu/account/confirm', headers: a.auth, payload: { attemptId, accept: false } });
    expect(no.json().data.status).toBe('unbound');
    expect((await favlists(a)).statusCode).toBe(409);
  });

  it('关联失败：没有 Cookie、state 不一致、重放都被拒绝，且不会覆盖已有结果', async () => {
    await liveApp();
    const s = await newSession(app!);
    const first = await startInBrowser(s);
    const noCookie = await callback('authorization_code=code-A');
    expect(noCookie.statusCode).toBe(400);
    expect(noCookie.body).toContain('无法确认这次授权');
    expect((await account(s)).status).toBe('pending'); // 没有 Cookie 的回调动不了这次尝试

    const badState = await callback(`authorization_code=code-A&state=${'x'.repeat(43)}`, first.cookie);
    expect(badState.statusCode).toBe(400);
    expect(await account(s)).toMatchObject({ status: 'unbound', lastFailure: { reason: 'mismatch' } });

    const second = await startInBrowser(s);
    // 知乎若开始回传 state，必须一致才接受
    const good = await callback(`authorization_code=code-A&state=${second.state}`, second.cookie);
    expect(good.statusCode).toBe(200);
    const replay = await callback(`authorization_code=code-B&state=${second.state}`, second.cookie);
    expect(replay.statusCode).toBe(400);
    expect(await account(s)).toMatchObject({ status: 'awaiting_confirm', account: { name: '用户 A' } });
  });

  it('用户在知乎取消、换 token 失败、读不到账号信息：如实记录原因，不建立绑定', async () => {
    await liveApp();
    const s = await newSession(app!);
    let t = await startInBrowser(s);
    const denied = await callback(`error=access_denied&state=${t.state}`, t.cookie);
    expect(denied.body).toContain('没有完成授权');
    expect(await account(s)).toMatchObject({ status: 'unbound', lastFailure: { reason: 'denied' } });

    t = await startInBrowser(s);
    const bad = await callback(`authorization_code=nope&state=${t.state}`, t.cookie);
    expect(bad.statusCode).toBe(502);
    expect(await account(s)).toMatchObject({ status: 'unbound', lastFailure: { reason: 'exchange_failed' } });

    t = await startInBrowser(s);
    await callback(`authorization_code=code-X&state=${t.state}`, t.cookie); // token 能换到，但 /user 返回 404 业务错误
    expect(await account(s)).toMatchObject({ status: 'unbound', lastFailure: { reason: 'profile_failed' } });
  });

  it('入口 10 分钟过期；待确认 30 分钟不确认就丢弃', async () => {
    const c = clock();
    await liveApp({}, { clockRef: c });
    const s = await newSession(app!);
    const bind = await app!.inject({ method: 'POST', url: '/api/v1/zhihu/account/bind', headers: s.auth, payload: {} });
    c.advance(10 * 60_000 + 1);
    const late = await app!.inject({ method: 'GET', url: local(bind.json().data.openUrl) });
    expect(late.statusCode).toBe(400);
    expect(await account(s)).toMatchObject({ status: 'unbound', lastFailure: { reason: 'expired' } });

    const t = await startInBrowser(s);
    await callback(`authorization_code=code-A&state=${t.state}`, t.cookie);
    c.advance(30 * 60_000 + 1);
    expect((await account(s)).status).toBe('unbound');
  });

  it('token 被知乎拒绝或到期：标记过期并返回 409，之后不再请求上游，也不改用开发者本人身份', async () => {
    const c = clock();
    const { z } = await liveApp({}, { clockRef: c });
    const s = await newSession(app!);
    await bindAndConfirm(s, 'code-A');
    c.advance(3600_000 + 1);
    const r = await favlists(s);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('ZHIHU_AUTH_EXPIRED');
    expect(await account(s)).toMatchObject({ status: 'expired', account: { name: '用户 A' }, tokenExpiresAt: null });

    // 上游拒绝（20001）：同样标记过期，之后不再请求上游
    const s2 = await newSession(app!);
    await bindAndConfirm(s2, 'code-A');
    expect((await favlists(s2)).statusCode).toBe(200);
    z.revoke('tok-A-0123456789abcdef');
    const rejected = await favlists(s2);
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json().error.code).toBe('ZHIHU_AUTH_EXPIRED');
    expect((await account(s2)).status).toBe('expired');
    const before = z.seen.length;
    expect((await favlists(s2)).statusCode).toBe(409);
    expect(z.seen.length).toBe(before);
    // 从头到尾没有任何不带用户 token 的用户数据请求（“开发者本人的收藏夹”从未出现）
    expect(z.seen.filter((x) => x.url.includes('/api/v1/user/')).every((x) => x.headers['x-oauth-token'])).toBe(true);
  });

  it('解除绑定后删除 token，再读收藏返回 409；远端撤销如实标为不支持', async () => {
    const { z } = await liveApp();
    const s = await newSession(app!);
    await bindAndConfirm(s, 'code-A');
    const del = await app!.inject({ method: 'DELETE', url: '/api/v1/zhihu/account', headers: s.auth });
    expect(del.statusCode).toBe(200);
    expect(del.json().data).toMatchObject({ status: 'unbound', remoteRevoke: false });
    const row = app!.db.prepare('SELECT COUNT(*) AS n FROM zhihu_bindings').get() as { n: number };
    expect(row.n).toBe(0);
    const before = z.seen.length;
    expect((await favlists(s)).statusCode).toBe(409);
    expect(z.seen.length).toBe(before);
  });

  it('token 只以密文落库；会话续期后绑定仍归同一用户；服务重启后仍在', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-zoa-'));
    const env = { DATABASE_PATH: join(dir, 'db.sqlite') };
    await liveApp(env);
    const s = await newSession(app!);
    await bindAndConfirm(s, 'code-A');
    const raw = JSON.stringify(app!.db.prepare('SELECT * FROM zhihu_bindings').all());
    expect(raw).not.toContain('tok-A');
    const attempts = JSON.stringify(app!.db.prepare('SELECT * FROM zhihu_oauth_attempts').all());
    expect(attempts).not.toMatch(/kanshan_zoa|code-A/);
    await app!.close();
    app = undefined;

    await liveApp(env);
    expect((await account(s)).status).toBe('bound');
    // 续期：新会话继承归属，绑定跟着走
    const renewed = await app!.inject({ method: 'POST', url: '/api/v1/sessions', headers: s.auth, payload: { deviceId: s.deviceId, appVersion: '0.1.0', platform: 'windows' } });
    const s2 = { ...s, token: renewed.json().data.sessionToken, auth: { authorization: `Bearer ${renewed.json().data.sessionToken}` } };
    expect((await account(s2)).status).toBe('bound');
    expect((await favlists(s2)).statusCode).toBe(200);
  });

  it('日志里没有授权码、一次性入口、Cookie、token 或 App Key', async () => {
    const logs: string[] = [];
    await liveApp({}, { logs });
    const s = await newSession(app!);
    const t = await startInBrowser(s);
    await callback(`authorization_code=code-A&state=${t.state}`, t.cookie);
    await callback(`authorization_code=code-B&state=${t.state}`, t.cookie); // 被拒的重放也会记 warn
    const all = logs.join('\n');
    expect(all).toContain('/zhihu/oauth/callback?[redacted]');
    for (const bad of ['code-A', 'code-B', t.cookie.split('=')[1]!, t.state, new URL(t.openUrl).searchParams.get('k')!, 'tok-A', APP_KEY, SECRET]) {
      expect(all).not.toContain(bad);
    }
  });

  it('回调没带 state 默认拒绝（协议级校验），尝试标为失败、不换 token', async () => {
    const { z } = await liveApp();
    const s = await newSession(app!);
    const t = await startInBrowser(s);
    const r = await callback('authorization_code=code-A', t.cookie);
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain('没有带回校验参数');
    expect(await account(s)).toMatchObject({ status: 'unbound', lastFailure: { reason: 'mismatch' } });
    expect(z.seen.some((x) => x.url.endsWith('/access_token'))).toBe(false);
  });

  it('只有显式 ZHIHU_OAUTH_ALLOW_MISSING_STATE=true 才接受不带 state 的回调（仍要 Cookie 与用户确认）', async () => {
    await liveApp({ ZHIHU_OAUTH_ALLOW_MISSING_STATE: 'true' });
    const s = await newSession(app!);
    const t = await startInBrowser(s);
    expect((await callback('authorization_code=code-A')).statusCode).toBe(400);
    const r = await callback('authorization_code=code-A', t.cookie);
    expect(r.statusCode).toBe(200);
    expect((await account(s)).status).toBe('awaiting_confirm');
    // 带了 state 就必须一致
    const t2 = await startInBrowser(s);
    expect((await callback(`authorization_code=code-A&state=${'y'.repeat(43)}`, t2.cookie)).statusCode).toBe(400);
  });

  it('换 token 途中解除绑定：晚到的结果被丢弃，不会把 token 写回', async () => {
    const { z } = await liveApp();
    const s = await newSession(app!);
    const t = await startInBrowser(s);
    z.hold();
    const pending = callback(`authorization_code=code-A&state=${t.state}`, t.cookie);
    await new Promise((r) => setTimeout(r, 20));
    expect((await account(s)).status).toBe('pending');
    const del = await app!.inject({ method: 'DELETE', url: '/api/v1/zhihu/account', headers: s.auth });
    expect(del.json().data.status).toBe('unbound');
    z.release();
    const late = await pending;
    expect(late.statusCode).toBe(409);
    expect(late.body).toContain('这次绑定已取消');
    expect((await account(s)).status).toBe('unbound');
    expect((app!.db.prepare('SELECT COUNT(*) AS n FROM zhihu_bindings').get() as { n: number }).n).toBe(0);
  });

  it('旧尝试晚到：在新账号确认之后才返回，也不会覆盖它', async () => {
    const { z } = await liveApp();
    const s = await newSession(app!);
    const old = await startInBrowser(s);
    z.hold('code-B'); // 只挡住旧尝试的换 token
    const pending = callback(`authorization_code=code-B&state=${old.state}`, old.cookie);
    await new Promise((r) => setTimeout(r, 20));
    const fresh = await startInBrowser(s);
    const cb = await callback(`authorization_code=code-A&state=${fresh.state}`, fresh.cookie);
    expect(cb.statusCode).toBe(200);
    await app!.inject({ method: 'POST', url: '/api/v1/zhihu/account/confirm', headers: s.auth, payload: { attemptId: fresh.attemptId, accept: true } });
    expect(await account(s)).toMatchObject({ status: 'bound', account: { name: '用户 A' } });
    z.release(); // 旧尝试此时才拿到 token
    const late = await pending;
    expect(late.statusCode).toBe(409);
    expect(await account(s)).toMatchObject({ status: 'bound', account: { name: '用户 A' } });
  });

  it('换 token 中途服务重启：遗留的尝试标为失败，不会一直显示等待授权', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-zoa-'));
    const env = { DATABASE_PATH: join(dir, 'db.sqlite') };
    await liveApp(env);
    const s = await newSession(app!);
    const t = await startInBrowser(s);
    app!.db.prepare("UPDATE zhihu_oauth_attempts SET status = 'exchanging' WHERE attempt_id = ?").run(t.attemptId);
    expect((await account(s)).status).toBe('pending');
    await app!.close();
    app = undefined;
    await liveApp(env);
    expect(await account(s)).toMatchObject({ status: 'unbound', lastFailure: { reason: 'exchange_failed' } });
  });

  it('scrubUrl 只处理授权路径', () => {
    expect(scrubUrl('/api/v1/zhihu/oauth/callback?authorization_code=x')).toBe('/api/v1/zhihu/oauth/callback?[redacted]');
    expect(scrubUrl('/api/v1/brief?limit=3')).toBe('/api/v1/brief?limit=3');
  });
});

async function bindAndConfirm(s: TestSession, code: string) {
  const t = await startInBrowser(s);
  const cb = await callback(`authorization_code=${code}&state=${t.state}`, t.cookie);
  expect(cb.statusCode, cb.body).toBe(200);
  const ok = await app!.inject({ method: 'POST', url: '/api/v1/zhihu/account/confirm', headers: s.auth, payload: { attemptId: t.attemptId, accept: true } });
  expect(ok.json().data.status).toBe('bound');
}

describe('知乎账号绑定：开关与演示', () => {
  it('未显式开启或缺配置时功能关闭：会话 features.oauth=false，接口 403，浏览器入口只给说明页', async () => {
    const envs: Record<string, string>[] = [{ ZHIHU_OAUTH_ENABLED: 'false' }, { ZHIHU_OAUTH_APP_KEY: '' }, { ZHIHU_ACCESS_SECRET: '' }];
    for (const env of envs) {
      await liveApp(env);
      const res = await app!.inject({ method: 'POST', url: '/api/v1/sessions', payload: { deviceId: '6f1c2a4e-0d5b-4c11-9a3e-1b2c3d4e5f60', appVersion: '0.1.0', platform: 'windows' } });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().data.features.oauth).toBe(false);
      const s = { auth: { authorization: `Bearer ${res.json().data.sessionToken}` } };
      const r = await app!.inject({ method: 'GET', url: '/api/v1/zhihu/account', headers: s.auth });
      expect(r.statusCode).toBe(403);
      expect(r.json().error.code).toBe('FEATURE_DISABLED');
      const page = await app!.inject({ method: 'GET', url: `/api/v1/zhihu/oauth/begin?k=${'a'.repeat(43)}` });
      expect(page.statusCode).toBe(400);
      expect(page.headers['content-type']).toContain('text/html');
      await app!.close();
      app = undefined;
    }
  });

  it('配置校验：回调必须是 https 且路径固定，token 密钥必须 32 字节', () => {
    const base = { NODE_ENV: 'test', DATABASE_PATH: ':memory:' };
    expect(() => loadConfig({ ...base, ZHIHU_OAUTH_REDIRECT_URI: 'http://example.com/api/v1/zhihu/oauth/callback' })).toThrow(/https/);
    expect(() => loadConfig({ ...base, ZHIHU_OAUTH_REDIRECT_URI: 'https://example.com/callback' })).toThrow(/路径/);
    expect(() => loadConfig({ ...base, ZHIHU_OAUTH_REDIRECT_URI: 'https://u:p@example.com/api/v1/zhihu/oauth/callback' })).toThrow(/账号/);
    expect(() => loadConfig({ ...base, ZHIHU_OAUTH_TOKEN_KEY: 'c2hvcnQ=' })).toThrow(/32/);
    expect(loadConfig({ ...base, ZHIHU_OAUTH_REDIRECT_URI: 'http://127.0.0.1:8788/api/v1/zhihu/oauth/callback' }).zhihuOAuth.redirectUri).toBe('http://127.0.0.1:8788/api/v1/zhihu/oauth/callback');
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', KANSHAN_MODE: 'live', ZHIHU_OAUTH_REDIRECT_URI: 'http://127.0.0.1:8788/api/v1/zhihu/oauth/callback' })).toThrow(/https/);
  });

  it('Mock 模式：不打开浏览器，演示账号先待确认、确认后可浏览示意收藏，全部标为 mock', async () => {
    app = await makeApp();
    const s = await newSession(app);
    const bind = await app.inject({ method: 'POST', url: '/api/v1/zhihu/account/bind', headers: s.auth, payload: {} });
    expectContract(app, bind, 'ZhihuBindStart');
    expect(bind.json()).toMatchObject({ data: { openUrl: null }, meta: { dataMode: 'mock' } });
    const v = await account(s);
    expect(v).toMatchObject({ status: 'awaiting_confirm', account: { name: '［示意］演示账号' } });
    expect((await favlists(s)).statusCode).toBe(409);
    await app.inject({ method: 'POST', url: '/api/v1/zhihu/account/confirm', headers: s.auth, payload: { attemptId: bind.json().data.attemptId, accept: true } });
    const list = await favlists(s);
    expectContract(app, list, 'ZhihuFavlistsData');
    expect(list.json().meta.dataMode).toBe('mock');
    expect(list.json().data.items.every((f: { title: string }) => f.title.startsWith('［示意］'))).toBe(true);
    const items = await app.inject({ method: 'GET', url: `/api/v1/zhihu/favlists/${list.json().data.items[0].favlistId}/items?limit=2`, headers: s.auth });
    expectContract(app, items, 'ZhihuFavItemsData');
    expect(items.json().data).toMatchObject({ isEnd: false, nextOffset: '2' });
    const empty = await app.inject({ method: 'GET', url: `/api/v1/zhihu/favlists/1000000000000000003/items`, headers: s.auth });
    expect(empty.json().data).toMatchObject({ items: [], isEnd: true });
    const recent = await app.inject({ method: 'GET', url: '/api/v1/zhihu/collections/recent', headers: s.auth });
    expectContract(app, recent, 'ZhihuFavItemsData');
  });
});

describe('大整数解析', () => {
  it('只改写指定字段，其他数字照常', () => {
    const v = parseLossless(`{"UrlToken":${BIG_ID},"LikeCount":12,"Paging":{"NextOffset":40}}`, ['UrlToken', 'NextOffset']) as Record<string, any>;
    expect(v).toEqual({ UrlToken: BIG_ID, LikeCount: 12, Paging: { NextOffset: '40' } });
  });
});
