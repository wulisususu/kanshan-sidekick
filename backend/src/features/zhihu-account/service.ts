/**
 * 配置齐全时组装知乎账号绑定与收藏数据服务。
 */
import type { AppConfig } from '../../core/config.js';
import { OAUTH_CALLBACK_SUFFIX, oauthReady } from '../../core/config.js';
import type { Db } from '../../core/db.js';
import type { FetchLike } from '../../core/upstream.js';
import { TokenCipher } from './crypto.js';
import { AccountStore } from './store.js';
import { ZhihuOAuthClient, ZhihuUserData } from './upstream.js';

export interface LiveAccount {
  store: AccountStore;
  oauth: ZhihuOAuthClient;
  data: ZhihuUserData;
}

export class ZhihuAccountService {
  readonly live: LiveAccount | null;
  /** 浏览器入口与回调共用的公开前缀，来自登记的回调地址。 */
  private readonly publicApiBase: string | null;
  readonly cookiePath: string;
  readonly secureCookie: boolean;
  /** 回调不带 state 时是否接受（默认 false；见 config.zhihuOAuth.allowMissingState）。 */
  readonly allowMissingState: boolean;

  constructor(config: AppConfig, db: Db, now: () => number, fetchImpl?: FetchLike) {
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
