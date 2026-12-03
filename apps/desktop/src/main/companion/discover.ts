/**
 * 相似内容发现的双保险链路（主进程）：
 *   1. 看山后端 POST /api/v1/favorites/discover（真实知乎搜索 + 可选的一次超短模型调用）；
 *   2. 后端是旧版（404）、额度不足或连不上，且用户配置了个人 Access Secret：本机直连知乎搜索（6 小时内存缓存，同一主题不重复请求），
 *      用规则模板组装开场白；
 *   3. 两条都不通：只做「老收藏回顾」，不弹错误。
 * 所有结果都经知乎表情码清洗、只留知乎 https 链接、排除已收藏 / 推过的链接。
 */
import type { ApiResult, FavoritesDiscoverData, FavoritesDiscoverRequest } from '../../shared/api/types';
import { clip, normalizeFavUrl } from '../../shared/companion/favorites';
import { filterDiscoverItems, seedQueries, templateOpener, templatePrompt, templateReason } from '../../shared/companion/pick';
import type { DiscoverItem, DiscoverMode, DiscoverResult, DiscoverSeed } from '../../shared/companion/types';
import { cleanZhihuEmoji } from '../../shared/zhihu/emoji';
import { isZhihuUrl } from '../../shared/zhihu/url';
import type { ApiClient } from '../api/client';
import type { PersonalZhihuDirectClient } from '../favorites/direct-client';

export const LOCAL_SEARCH_TTL_MS = 6 * 3600_000;
/** 后端这些失败时改走个人直连（404 = 线上还是没有这条路由的旧版服务）。 */
const FALLBACK = new Set(['FEATURE_DISABLED', 'QUOTA_EXHAUSTED', 'RATE_LIMITED', 'NETWORK_ERROR', 'UPSTREAM_UNAVAILABLE', 'INTERNAL_ERROR', 'AUTH_REQUIRED', 'ACCESS_CODE_REQUIRED']);

export interface DiscoverDeps {
  client: () => ApiClient;
  direct: PersonalZhihuDirectClient;
  now?: () => number;
  rng?: () => number;
}

export interface DiscoverInput {
  seeds: DiscoverSeed[];
  focusKeywords: string[];
  excludeUrls: string[];
  mode: DiscoverMode;
}

function cleanItem(i: { title: string; url: string; authorName: string | null; voteUpCount: number | null; excerpt: string | null }): DiscoverItem | null {
  if (!isZhihuUrl(i.url)) return null;
  const title = clip(cleanZhihuEmoji(i.title).replace(/\s*-\s*知乎\s*$/, ''), 80);
  if (!title) return null;
  const excerpt = i.excerpt ? clip(cleanZhihuEmoji(i.excerpt), 120) : null;
  return {
    title,
    url: i.url,
    authorName: i.authorName?.trim() ? clip(i.authorName, 40) : null,
    voteUpCount: typeof i.voteUpCount === 'number' && Number.isInteger(i.voteUpCount) && i.voteUpCount >= 0 ? i.voteUpCount : null,
    excerpt: excerpt || null,
  };
}

export class DiscoverService {
  private readonly cache = new Map<string, { at: number; items: DiscoverItem[] }>();
  private readonly now: () => number;
  private readonly rng: () => number;

  constructor(private readonly d: DiscoverDeps) {
    this.now = d.now ?? Date.now;
    this.rng = d.rng ?? Math.random;
  }

  async discover(input: DiscoverInput): Promise<DiscoverResult> {
    const seed = input.seeds[0];
    const exclude = new Set([...input.excludeUrls, ...input.seeds.map((s) => s.url)].map((u) => normalizeFavUrl(u)).filter((u): u is string => !!u));
    const req: FavoritesDiscoverRequest = {
      seeds: input.seeds.slice(0, 3).map((s) => ({
        title: clip(s.title, 120),
        url: s.url,
        ...(s.summary ? { summary: clip(s.summary, 300) } : {}),
        ...(s.favlistTitle ? { favlistTitle: clip(s.favlistTitle, 40) } : {}),
        ...(typeof s.deltaComments === 'number' ? { deltaComments: s.deltaComments } : {}),
      })),
      focusKeywords: input.focusKeywords.slice(0, 5).map((k) => clip(k, 20)),
      excludeUrls: [...exclude].slice(0, 50),
      mode: input.mode,
    };

    // 1. 看山后端
    const r: ApiResult<FavoritesDiscoverData> = await this.d.client().favoritesDiscover(req).catch(() => ({ ok: false as const, error: { code: 'NETWORK_ERROR', message: '', retryable: true }, status: null }));
    if (r.ok) {
      const items = filterDiscoverItems(r.data.items.map(cleanItem).filter((x): x is DiscoverItem => x !== null), exclude, normalizeFavUrl);
      const kind = items.length ? 'similar' : 'recall';
      return {
        opener: r.data.opener?.trim() ? clip(r.data.opener, 60) : templateOpener({ kind, title: seed.title, found: items.length }, this.rng),
        reason: r.data.reason?.trim() ? clip(r.data.reason, 80) : templateReason(kind, items.length),
        suggestedPrompt: r.data.suggestedPrompt?.trim() ? clip(r.data.suggestedPrompt, 200) : templatePrompt(kind, seed.title),
        items,
        via: 'backend',
      };
    }

    // 2. 个人密钥本机直连
    const canFallback = r.status === 404 || FALLBACK.has(r.error.code);
    if (canFallback && this.d.direct.configured()) {
      const items = await this.directSearch(seed, input.focusKeywords, exclude).catch(() => null);
      if (items) {
        const kind = items.length ? 'similar' : 'recall';
        return {
          opener: templateOpener({ kind, title: seed.title, found: items.length, keyword: input.focusKeywords[0] ?? null }, this.rng),
          reason: templateReason(kind, items.length),
          suggestedPrompt: templatePrompt(kind, seed.title),
          items,
          via: 'personal',
        };
      }
    }

    // 3. 只做老收藏回顾
    return {
      opener: templateOpener({ kind: 'recall', title: seed.title }, this.rng),
      reason: templateReason('recall', 0),
      suggestedPrompt: templatePrompt('recall', seed.title),
      items: [],
      via: 'recall',
    };
  }

  /** 至多两条检索词；第一条够 2 篇就不再发第二个请求。 */
  private async directSearch(seed: DiscoverSeed, keywords: string[], exclude: Set<string>): Promise<DiscoverItem[]> {
    const queries = seedQueries({ title: seed.title, favlistTitle: seed.favlistTitle ?? null }, keywords);
    let found: DiscoverItem[] = [];
    for (const q of queries) {
      const key = q.toLowerCase();
      const hit = this.cache.get(key);
      let items: DiscoverItem[];
      if (hit && this.now() - hit.at < LOCAL_SEARCH_TTL_MS) items = hit.items;
      else {
        items = (await this.d.direct.search(q, 6)).map(cleanItem).filter((x): x is DiscoverItem => x !== null);
        this.cache.set(key, { at: this.now(), items });
        if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value!);
      }
      found = filterDiscoverItems([...found, ...items], exclude, normalizeFavUrl);
      if (found.length >= 2) break;
    }
    return found;
  }
}
