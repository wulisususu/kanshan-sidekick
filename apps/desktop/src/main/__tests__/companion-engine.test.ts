import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApiResult, FavoritesDiscoverData, ZhihuAccountData, ZhihuFavItem, ZhihuFavItemsData } from '../../shared/api/types';
import { DEFAULT_PREFS, type Prefs } from '../../shared/ipc';
import type { CompanionNudge } from '../../shared/companion/types';
import type { ApiClient } from '../api/client';
import { CompanionEngine, type CompanionEnv } from '../companion/engine';
import { DiscoverService } from '../companion/discover';
import { PersonalZhihuDirectClient } from '../favorites/direct-client';
import { LocalFavoritesStore } from '../favorites/local-store';
import { PersonalZhihuKeyStore } from '../favorites/personal-key-store';
import { FavoritesService } from '../favorites/service';
import { buildFavoritesContext } from '../../shared/companion/chat';

const SECRET = 'test-personal-secret-0123456789abcdef';
const cipher = { available: () => true, encrypt: (s: string) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x33)), decrypt: (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x33)).toString('utf8') };
const meta = { requestId: 'r', dataMode: 'live' as const, servedAt: '2026-12-03T00:00:00Z' };
const ok = <T,>(data: T): ApiResult<T> => ({ ok: true, data, meta });
const fail = <T,>(status: number, code: string): ApiResult<T> => ({ ok: false, error: { code: code as never, message: code, retryable: false }, status });

const favItem = (over: Partial<ZhihuFavItem> = {}): ZhihuFavItem => ({
  title: '南京三日游攻略',
  url: 'https://www.zhihu.com/question/1/answer/2',
  contentType: 'answer',
  summary: '老城南、玄武湖……',
  createdAt: null,
  favTime: '2026-11-01T00:00:00Z',
  likeCount: 100,
  commentCount: 10,
  favoriteCount: 5,
  author: { name: '作者', url: null },
  favlists: [{ favlistId: '7', title: '旅行' }],
  ...over,
});

interface Harness {
  calls: string[];
  zhihuStatus: ZhihuAccountData['status'] | 'disabled';
  recent: () => ApiResult<ZhihuFavItemsData>;
  discover: () => ApiResult<FavoritesDiscoverData>;
}

function fakeClient(h: Harness): ApiClient {
  const account = (status: ZhihuAccountData['status']): ZhihuAccountData => ({ status, account: null, boundAt: null, tokenExpiresAt: null, attempt: null, lastFailure: null, remoteRevoke: false });
  return {
    zhihuAccount: async () => {
      h.calls.push('account');
      return h.zhihuStatus === 'disabled' ? fail(503, 'FEATURE_DISABLED') : ok(account(h.zhihuStatus));
    },
    zhihuRecent: async () => {
      h.calls.push('recent');
      return h.recent();
    },
    zhihuFavlists: async () => ok({ items: [], capturedAt: '' }),
    zhihuFavlistItems: async (id: string) => {
      h.calls.push(`favlist:${id}`);
      return ok({ items: [favItem({ title: '收藏夹里的', url: `https://www.zhihu.com/question/9${id}` })], isEnd: true, nextOffset: null, total: 1, capturedAt: '' });
    },
    favoritesDiscover: async () => {
      h.calls.push('discover');
      return h.discover();
    },
  } as unknown as ApiClient;
}

function setup(opts: { secret?: boolean; directBody?: (url: string) => string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kanshan-comp-'));
  const h: Harness = {
    calls: [],
    zhihuStatus: 'bound',
    recent: () => ok({ items: [favItem()], isEnd: true, nextOffset: null, total: null, capturedAt: '' }),
    discover: () =>
      ok({
        opener: '翻到你之前存的《南京三日游攻略》，又冒出几篇新路线，歇会儿一起看看？',
        reason: '挑了 2 篇避开人潮的新路线。',
        suggestedPrompt: '聊聊我收藏的《南京三日游攻略》',
        items: [
          { title: '南京小众路线[赞同] - 知乎', url: 'https://www.zhihu.com/question/5/answer/6', authorName: '答主', voteUpCount: 88, excerpt: '避开人潮', capturedAt: '' },
          { title: '已收藏的', url: 'https://zhihu.com/question/1/answer/2', authorName: null, voteUpCount: null, excerpt: null, capturedAt: '' },
          { title: '外站', url: 'https://example.com/x', authorName: null, voteUpCount: null, excerpt: null, capturedAt: '' },
        ],
        queries: ['南京'],
        generatedBy: 'model',
      }),
  };
  const directCalls: string[] = [];
  const keys = new PersonalZhihuKeyStore(dir, cipher);
  if (opts.secret) keys.save(SECRET, 'now');
  const direct = new PersonalZhihuDirectClient({
    secret: () => keys.reveal(),
    fetch: async (url: string) => {
      directCalls.push(url);
      return new Response(opts.directBody?.(url) ?? '{"Code":0,"Data":{"Items":[]}}');
    },
  });
  const local = new LocalFavoritesStore(dir, cipher);
  const client = fakeClient(h);
  let t = new Date(2026, 11, 3, 15).getTime();
  const now = () => t;
  const favorites = new FavoritesService({ userData: dir, cipher, client: () => client, direct, keys, local, now });
  const discovery = new DiscoverService({ client: () => client, direct, now, rng: () => 0.1 });
  let prefs: Prefs = DEFAULT_PREFS;
  const env: CompanionEnv = { busyUi: false, taskRunning: false, serviceDown: false, idleSec: 300 };
  const sent: CompanionNudge[] = [];
  const engine = new CompanionEngine({ userData: dir, prefs: () => prefs, favorites, discover: (i) => discovery.discover(i), env: () => env, sendNudge: (n) => sent.push(n), now, rng: () => 0.1 });
  return {
    dir, h, directCalls, keys, local, favorites, discovery, engine, sent, env,
    setPrefs: (p: Partial<Prefs>) => (prefs = { ...prefs, ...p }),
    advance: (ms: number) => (t += ms),
    now,
  };
}

describe('相似发现：后端 → 个人直连 → 老收藏回顾', () => {
  const seed = { title: '南京三日游攻略', url: 'https://www.zhihu.com/question/1/answer/2' };

  it('后端可用：用后端结果，清洗表情码、只留知乎链接、排除已收藏', async () => {
    const s = setup();
    const r = await s.discovery.discover({ seeds: [seed], focusKeywords: [], excludeUrls: [], mode: 'proactive' });
    expect(r.via).toBe('backend');
    expect(r.items).toEqual([{ title: '南京小众路线👍', url: 'https://www.zhihu.com/question/5/answer/6', authorName: '答主', voteUpCount: 88, excerpt: '避开人潮' }]);
    expect(r.opener).toContain('南京');
  });

  it('后端是旧版（404）且有个人密钥：本机直连知乎搜索，同一主题 6 小时内不重复请求', async () => {
    const s = setup({
      secret: true,
      directBody: () => JSON.stringify({ Code: 0, Data: { Items: [{ Title: '南京避坑', Url: 'https://www.zhihu.com/question/8/answer/9', AuthorName: '甲', VoteUpCount: 12 }, { Title: '南京夜游', Url: 'https://www.zhihu.com/question/10' }] } }),
    });
    s.h.discover = () => fail(404, 'VALIDATION_ERROR');
    const r = await s.discovery.discover({ seeds: [seed], focusKeywords: ['小众'], excludeUrls: [], mode: 'proactive' });
    expect(r.via).toBe('personal');
    expect(r.items.map((i) => i.title)).toEqual(['南京避坑', '南京夜游']);
    expect(s.directCalls[0]).toContain('/api/v1/content/zhihu_search?Query=');
    await s.discovery.discover({ seeds: [seed], focusKeywords: ['小众'], excludeUrls: [], mode: 'proactive' });
    expect(s.directCalls).toHaveLength(1);
  });

  it('额度不足且没有个人密钥：降级为老收藏回顾，不抛错', async () => {
    const s = setup();
    s.h.discover = () => fail(429, 'QUOTA_EXHAUSTED');
    const r = await s.discovery.discover({ seeds: [seed], focusKeywords: [], excludeUrls: [], mode: 'chat-recall' });
    expect(r).toMatchObject({ via: 'recall', items: [] });
    expect(r.opener).toContain('南京');
  });
});

describe('三轨收藏服务', () => {
  it('OAuth 已绑定优先；授权过期且有个人密钥时退到直连；都没有时只用本地', async () => {
    const s = setup({ secret: true, directBody: () => JSON.stringify({ Code: 0, Data: { Items: [{ Title: '直连收藏', Url: 'https://www.zhihu.com/question/77' }] } }) });
    s.local.add({ title: '本地的', url: 'https://www.zhihu.com/question/66' });
    let r = await s.favorites.recent();
    expect(r.remote).toBe('oauth');
    expect(r.items.map((i) => i.source)).toEqual(['oauth', 'local']);
    s.h.recent = () => fail(409, 'ZHIHU_AUTH_EXPIRED');
    r = await s.favorites.recent();
    expect(r.remote).toBe('personal_key');
    expect(r.items.map((i) => i.title)).toEqual(['直连收藏', '本地的']);
    s.h.zhihuStatus = 'unbound';
    s.favorites.clearPersonalKey();
    s.favorites.invalidateOauth();
    r = await s.favorites.recent();
    expect(r.remote).toBeNull();
    expect(r.remoteError).toBeNull();
    expect(r.items.map((i) => i.source)).toEqual(['local']);
  });

  it('巡检最多 3 次请求：近期收藏 + 至多 2 个勾选收藏夹首页；快照加密落盘', async () => {
    const s = setup();
    await s.favorites.oauthStatus();
    s.h.calls.length = 0;
    await s.favorites.patrol(['1', '2', '3']);
    expect(s.h.calls).toEqual(['recent', 'favlist:1', 'favlist:2']);
    expect(Object.keys(s.favorites.snapshot())).toHaveLength(3);
    expect(readFileSync(join(s.dir, 'fav-snapshot.bin')).toString('utf8')).not.toContain('南京');
  });

  it('清除个人密钥同时清掉该来源的快照', async () => {
    const s = setup({ secret: true, directBody: () => JSON.stringify({ Code: 0, Data: { Items: [{ Title: '直连收藏', Url: 'https://www.zhihu.com/question/77' }] } }) });
    s.h.zhihuStatus = 'unbound';
    await s.favorites.recent();
    expect(Object.values(s.favorites.snapshot()).map((e) => e.source)).toEqual(['personal_key']);
    s.favorites.clearPersonalKey();
    expect(s.favorites.snapshot()).toEqual({});
    expect(s.keys.reveal()).toBeNull();
  });
});

describe('随手问直接聊收藏：主进程按需供数', () => {
  it('快照里有收藏：直接用，不发任何请求；生成的参考不含任何凭证', async () => {
    const s = setup({ secret: true });
    s.local.add({ title: '南京小众景点合集', url: 'https://www.zhihu.com/question/66', summary: '老城南、颐和路' });
    s.favorites.absorb(s.local.list());
    s.h.calls.length = 0;
    const { items, remote } = await s.favorites.chatItems();
    expect(items.map((i) => i.title)).toEqual(['南京小众景点合集']);
    expect(remote).toBe('personal_key');
    expect(s.h.calls).toEqual([]);
    expect(s.directCalls).toEqual([]);
    const ctx = buildFavoritesContext('按我收藏的南京攻略再推荐几篇', items, { remote })!;
    expect(ctx.count).toBe(1);
    expect(ctx.block).not.toContain(SECRET);
  });

  it('快照为空但绑定了知乎：只拉一次近期收藏', async () => {
    const s = setup();
    const { items, remote } = await s.favorites.chatItems();
    expect(remote).toBe('oauth');
    expect(items.map((i) => i.title)).toEqual(['南京三日游攻略']);
    expect(s.h.calls.filter((c) => c === 'recent')).toHaveLength(1);
  });

  it('拉取卡住：4 秒兜底（这里 50 毫秒），按现有数据回答，不卡住发送', async () => {
    const s = setup();
    s.h.recent = () => new Promise(() => undefined) as never;
    const started = Date.now();
    const { items } = await s.favorites.chatItems(50);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(items).toEqual([]);
  });

  it('什么都没连、本地也没有：返回空列表（参考里如实说明，不编造）', async () => {
    const s = setup();
    s.h.zhihuStatus = 'unbound';
    const { items, remote } = await s.favorites.chatItems();
    expect({ items, remote }).toEqual({ items: [], remote: null });
    expect(buildFavoritesContext('你可以看到我的收藏吗', items, { remote })!.count).toBe(0);
  });
});

describe('主动陪伴引擎', () => {
  it('还没有任何收藏：如实告诉用户，不冒泡', async () => {
    const s = setup();
    s.h.zhihuStatus = 'unbound';
    expect(await s.engine.triggerNow()).toMatchObject({ status: 'no-favorites' });
    expect(s.sent).toEqual([]);
  });

  it('立刻体验：巡检 → 选种子 → 相似发现 → 冒泡；不占每日次数', async () => {
    const s = setup();
    const r = await s.engine.triggerNow();
    expect(r.status).toBe('sent');
    expect(s.sent).toHaveLength(1);
    const n = s.sent[0];
    expect(n).toMatchObject({ kind: 'similar', via: 'backend', seed: { title: '南京三日游攻略' } });
    expect(n.items).toHaveLength(1);
    expect(s.engine.nudge(n.id)).toEqual(n);
    expect(s.engine.debugState().sentToday).toBe(0);
    // 状态文件里没有收藏链接明文
    expect(readFileSync(join(s.dir, 'companion-state.json'), 'utf8')).not.toContain('zhihu.com');
  });

  it('收藏评论真实增长：发「新动态」气泡，只说真实数字，不调相似发现', async () => {
    const s = setup();
    await s.favorites.patrol([]);
    s.h.recent = () => ok({ items: [favItem({ commentCount: 22 })], isEnd: true, nextOffset: null, total: null, capturedAt: '' });
    s.h.calls.length = 0;
    await s.engine.triggerNow();
    const n = s.sent[0];
    expect(n).toMatchObject({ kind: 'update', delta: { comments: 12, likes: 0 } });
    expect(n.text).toContain('多了 12 条新评论');
    expect(s.h.calls).not.toContain('discover');
    // 提醒过：基线重置，72 小时内同一篇不再当新动态
    s.advance(3 * 3600_000);
    await s.engine.triggerNow();
    expect(s.sent[1].kind).not.toBe('update');
  });

  it('心跳：60 秒内只看一次；到点且轻度空闲才冒泡；正在忙 / 打字时不打扰', async () => {
    const s = setup();
    s.setPrefs({ companion: { ...DEFAULT_PREFS.companion, dailyLimit: 1 } });
    s.engine.tick();
    const [w] = s.engine.debugState().windows;
    expect(w).toBeGreaterThanOrEqual(s.now());
    s.advance(w - s.now() + 1000);
    s.env.busyUi = true;
    s.engine.tick();
    expect(s.engine.lastGate).toBe('busy');
    s.env.busyUi = false;
    s.engine.tick();
    expect(s.engine.lastGate).toBe('busy'); // 60 秒内不再检查
    s.advance(61_000);
    s.env.idleSec = 10;
    s.engine.tick();
    expect(s.engine.lastGate).toBe('active');
    s.advance(61_000);
    s.env.idleSec = 400;
    s.engine.tick();
    expect(s.engine.lastGate).toBe('ok');
    await new Promise((r) => setTimeout(r, 20));
    expect(s.sent).toHaveLength(1);
    expect(s.engine.debugState().sentToday).toBe(1);
  });

  it('连续两次「先不用」当天收手', async () => {
    const s = setup();
    await s.engine.triggerNow();
    s.engine.feedback(s.sent[0].id, 'later');
    s.advance(3 * 3600_000);
    await s.engine.triggerNow();
    s.engine.feedback(s.sent[1].id, 'later');
    expect(s.engine.debugState().dismissStreak).toBe(2);
    s.engine.tick();
    expect(['stopped', null, 'not-yet']).toContain(s.engine.lastGate);
  });

  it('回忆卡只读本地快照，不发请求', async () => {
    const s = setup();
    s.local.add({ title: '想研究 AI 编程', url: '' });
    s.favorites.absorb(s.local.list());
    s.h.calls.length = 0;
    const cards = s.engine.recall(0);
    expect(cards.map((c) => c.title)).toContain('想研究 AI 编程');
    expect(s.h.calls).toEqual([]);
  });
});
