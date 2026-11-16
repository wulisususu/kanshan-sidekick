/**
 * 组装知乎账号绑定：live 部分只在配置齐全（oauthReady）时构造；演示部分始终可用，只服务 dataMode=mock 的请求。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppConfig } from '../../core/config.js';
import { OAUTH_CALLBACK_SUFFIX, oauthReady } from '../../core/config.js';
import type { Db } from '../../core/db.js';
import { AppError } from '../../core/errors.js';
import { newId } from '../../core/ids.js';
import type { FetchLike } from '../../core/upstream.js';
import { TokenCipher } from './crypto.js';
import { AccountStore, ATTEMPT_TTL_MS, type AccountView } from './store.js';
import { ZhihuOAuthClient, ZhihuUserData, type FavItem, type FavPage, type Favlist } from './upstream.js';

export interface LiveAccount {
  store: AccountStore;
  oauth: ZhihuOAuthClient;
  data: ZhihuUserData;
}

interface MockFixture {
  account: { name: string; headline: string | null; avatarUrl: string | null };
  favlists: Favlist[];
  items: FavItem[];
}

/** 演示绑定：内存里按归属记状态；发起后直接进入待确认（不打开浏览器）。所有内容都是示意数据。 */
export class MockAccounts {
  private readonly state = new Map<string, { status: 'awaiting_confirm' | 'bound'; attemptId: string; at: number }>();
  private readonly fx: MockFixture;

  constructor(contractsDir: string, private readonly now: () => number) {
    this.fx = JSON.parse(readFileSync(join(contractsDir, 'mock', 'fixtures', 'zhihu-favorites.json'), 'utf8')) as MockFixture;
  }

  start(owner: string) {
    const attemptId = newId('zat');
    this.state.set(owner, { status: 'awaiting_confirm', attemptId, at: this.now() });
    return { attemptId, expiresAt: this.now() + ATTEMPT_TTL_MS };
  }

  confirm(owner: string, attemptId: string, accept: boolean): boolean {
    const s = this.state.get(owner);
    if (!s || s.status !== 'awaiting_confirm' || s.attemptId !== attemptId) return false;
    if (accept) this.state.set(owner, { ...s, status: 'bound', at: this.now() });
    else this.state.delete(owner);
    return true;
  }

  unbind(owner: string) {
    this.state.delete(owner);
  }

  view(owner: string): AccountView {
    const s = this.state.get(owner);
    const account = { hashId: null, ...this.fx.account };
    if (!s) return { status: 'unbound', account: null, boundAt: null, tokenExpiresAt: null, attempt: null, lastFailure: null };
    if (s.status === 'awaiting_confirm') {
      return { status: 'awaiting_confirm', account, boundAt: null, tokenExpiresAt: null, attempt: { attemptId: s.attemptId, expiresAt: s.at + ATTEMPT_TTL_MS }, lastFailure: null };
    }
    return { status: 'bound', account, boundAt: s.at, tokenExpiresAt: null, attempt: null, lastFailure: null };
  }

  favlists(owner: string): Favlist[] {
    this.guard(owner);
    return structuredClone(this.fx.favlists);
  }

  items(owner: string, favlistId: string, offset: number, limit: number): FavPage {
    this.guard(owner);
    const all = this.fx.items.filter((i) => i.favlists.some((f) => f.favlistId === favlistId));
    const page = all.slice(offset, offset + limit);
    const end = offset + limit >= all.length;
    return { items: structuredClone(page), isEnd: end, nextOffset: end ? null : String(offset + limit), total: all.length };
  }

  recent(owner: string, limit: number): FavPage {
    this.guard(owner);
    const sorted = [...this.fx.items].sort((a, b) => Date.parse(b.favTime ?? '') - Date.parse(a.favTime ?? ''));
    return { items: structuredClone(sorted.slice(0, limit)), isEnd: true, nextOffset: null, total: null };
  }

  private guard(owner: string) {
    if (this.state.get(owner)?.status !== 'bound') throw new AppError('ZHIHU_NOT_BOUND');
  }
}

export class ZhihuAccountService {
  readonly live: LiveAccount | null;
  readonly mock: MockAccounts;
  /** 浏览器入口与回调共用的公开前缀（来自登记的回调地址），例如 https://example.com/kanshan/api/v1。 */
  private readonly publicApiBase: string | null;
  readonly cookiePath: string;
  readonly secureCookie: boolean;
  /** 回调不带 state 时是否接受（默认 false；见 config.zhihuOAuth.allowMissingState）。 */
  readonly allowMissingState: boolean;

  constructor(config: AppConfig, db: Db, now: () => number, fetchImpl?: FetchLike) {
    this.mock = new MockAccounts(config.contractsDir, now);
    const o = config.zhihuOAuth;
    this.allowMissingState = o.allowMissingState;
    if (o.redirectUri) {
      const u = new URL(o.redirectUri);
      const prefix = u.pathname.slice(0, u.pathname.length - OAUTH_CALLBACK_SUFFIX.length);
      this.publicApiBase = `${u.origin}${prefix}/api/v1`;
      this.cookiePath = `${prefix}/api/v1/zhihu/oauth`;
      this.secureCookie = u.protocol === 'https:';
    } else {
      this.publicApiBase = null;
      this.cookiePath = '/api/v1/zhihu/oauth';
      this.secureCookie = true;
    }
    if (oauthReady(config)) {
      this.live = {
        store: new AccountStore(db, new TokenCipher(o.tokenKey!), now),
        oauth: new ZhihuOAuthClient({ baseUrl: o.baseUrl, appId: o.appId!, appKey: o.appKey!, redirectUri: o.redirectUri!, fetch: fetchImpl }),
        data: new ZhihuUserData({ baseUrl: config.zhihu.baseUrl, accessSecret: config.zhihu.accessSecret!, fetch: fetchImpl, now }),
      };
      this.live.store.recoverInterrupted();
    } else {
      this.live = null;
    }
  }

  beginUrl(browserKey: string): string {
    return `${this.publicApiBase}/zhihu/oauth/begin?k=${encodeURIComponent(browserKey)}`;
  }
}
