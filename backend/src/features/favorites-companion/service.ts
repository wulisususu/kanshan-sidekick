/**
 * 收藏相似发现（V1.4 主动式收藏陪伴）：1–3 条收藏摘要 → 1–2 条知乎检索词 → 真实知乎搜索（6 小时缓存）→ 2–3 条延伸回答。
 *
 * - 只读：不保存种子、不写任何表；请求和结果都不进日志（日志只记降级原因）；
 * - 搜索走 CachedZhihuSearch：命中缓存不扣上游额度，未命中先扣全局 zhihuSearch；
 * - 通用模型可用时只做一次超短调用（≤260 tokens，默认 6 秒超时）写开场白 / 理由 / 建议首句；
 *   未配置、额度紧张、超时、输出不合格都降级为规则模板——永不因为模型失败整条报错；
 * - 结果只含搜索里真实存在的标题、作者、赞同数、摘录与原文链接，不编造任何内容。
 */
import type { FastifyBaseLogger } from 'fastify';
import { AppError, UpstreamError } from '../../core/errors.js';
import type { Clock } from '../../core/http.js';
import { iso } from '../../core/http.js';
import { modelConfigured, type ModelPort } from '../../core/model/port.js';
import type { QuotaManager } from '../../core/quota.js';
import { charLength, plainText, truncate } from '../../core/text.js';
import type { CachedZhihuSearch } from '../../core/zhihu/search.js';
import { sanitizeZhihuUrl, stripZhihuTitleSuffix } from '../../core/zhihu/url.js';

export interface DiscoverSeed {
  title: string;
  summary?: string;
  url: string;
  favlistTitle?: string;
  deltaComments?: number;
}

export interface DiscoverRequest {
  seeds: DiscoverSeed[];
  focusKeywords?: string[];
  excludeUrls?: string[];
  mode: 'proactive' | 'chat-recall';
}

export interface DiscoverItem {
  title: string;
  url: string;
  authorName: string | null;
  voteUpCount: number | null;
  excerpt: string | null;
  capturedAt: string;
}

export interface DiscoverData {
  opener: string;
  reason: string;
  suggestedPrompt: string;
  items: DiscoverItem[];
  queries: string[];
  generatedBy: 'model' | 'template';
}

export interface DiscoverDeps {
  search: CachedZhihuSearch;
  model: ModelPort;
  quota: QuotaManager;
  clock: Clock;
  log?: FastifyBaseLogger;
  modelTimeoutMs?: number;
}

export const ITEM_LIMIT = 3;
export const OPENER_MAX = 46;
const MODEL_MAX_TOKENS = 260;

/** 去重键：清洗后的链接去掉 query 与末尾斜杠。 */
export function urlKey(raw: string): string | null {
  const clean = sanitizeZhihuUrl(raw);
  if (!clean) return null;
  const u = new URL(clean);
  return `https://${u.hostname}${u.pathname.replace(/\/+$/, '') || '/'}`;
}

const clip = (s: string, max: number) => truncate(s.replace(/\s+/g, ' ').trim(), max);
const shortTitle = (t: string, max = 12) => clip(stripZhihuTitleSuffix(t).replace(/[？?！!。]+$/, ''), max);

/** 种子 → 1–2 条检索词：兴趣词在前，标题去掉问句开头和标点后截短（与桌面端 seedQueries 一致）。 */
export function seedQueries(seed: DiscoverSeed, keywords: string[]): string[] {
  const core = stripZhihuTitleSuffix(seed.title)
    .replace(/^(如何|怎么样?|怎样|为什么|有哪些|有什么|是否)/, '')
    .replace(/[？?！!。，,、：:；;「」“”"《》()（）【】[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const kw = keywords.map((k) => k.trim()).find((k) => k && !core.includes(k));
  const q1 = clip(kw ? `${kw} ${core}` : core, 30).replace(/…$/, '');
  const out = q1 ? [q1] : [];
  if (seed.favlistTitle && !core.includes(seed.favlistTitle)) out.push(clip(`${seed.favlistTitle} ${core}`, 30).replace(/…$/, ''));
  return out.slice(0, 2);
}

function templateOpener(title: string, found: number, keyword: string | null): string {
  const t = shortTitle(title);
  if (found > 0) return keyword ? `你想多留意「${clip(keyword, 6)}」，我翻到几篇和《${t}》相关的新回答。` : `翻到你之前存的《${t}》，知乎上又冒出几篇相关回答，歇会儿一起看看？`;
  return `想起你之前存过《${t}》，最近还在琢磨吗？要不要接着聊聊？`;
}

function templateReason(found: number): string {
  return found > 0 ? `按你这篇收藏的主题在知乎搜了搜，挑了 ${found} 篇可以对照着看的回答。` : '这次没有找到新的延伸内容，先陪你回顾一下这篇收藏。';
}

function templatePrompt(title: string, found: number): string {
  const t = clip(stripZhihuTitleSuffix(title), 40);
  return found > 0 ? `聊聊我收藏的《${t}》，结合这几篇新找到的知乎回答，帮我补充些实用建议。` : `聊聊我之前收藏的《${t}》：它的核心观点是什么？现在还适用吗？`;
}

const MODEL_PROMPT = `你是知乎的刘看山，一只住在用户电脑桌面上的北极狐，像一个记得用户偏好的老朋友。
用户之前收藏过一篇知乎内容，你在知乎上又找到几篇相关的回答。请写：
- opener：桌宠气泡里的一句搭话，不超过 46 个字，口语、自然、轻松，不推销、不说“作为 AI”、不用感叹号堆砌；
- reason：一句话说明这几篇和原收藏怎么互补，不超过 60 个字，只依据给出的标题和摘录，不编造内容；
- suggested_prompt：用户点进聊天时的第一句话（第一人称，提到收藏标题），不超过 80 个字。
只输出 JSON：{"opener":"…","reason":"…","suggested_prompt":"…"}`;

/** 模型输出校验：字段齐全、长度合规、不带链接；不合格返回 null（降级为模板）。 */
export function parseCopy(raw: string): { opener: string; reason: string; suggestedPrompt: string } | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = v as { opener?: unknown; reason?: unknown; suggested_prompt?: unknown };
  const s = (x: unknown) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
  const opener = s(o.opener);
  const reason = s(o.reason);
  const prompt = s(o.suggested_prompt);
  if (!opener || !reason || !prompt) return null;
  if (charLength(opener) > OPENER_MAX || charLength(reason) > 80 || charLength(prompt) > 200 || charLength(prompt) < 4) return null;
  if ([opener, reason, prompt].some((x) => /https?:\/\/|作为(一个)?\s*AI|作为人工智能/i.test(x))) return null;
  return { opener, reason, suggestedPrompt: prompt };
}

export async function discover(deps: DiscoverDeps, req: DiscoverRequest, signal?: AbortSignal): Promise<{ data: DiscoverData; fromCache: boolean }> {
  const seed = req.seeds[0];
  if (!seed) throw new AppError('VALIDATION_ERROR', { message: '至少需要一条收藏', details: [{ field: 'seeds', reason: 'required' }] });
  const keywords = (req.focusKeywords ?? []).map((k) => k.trim()).filter(Boolean).slice(0, 5);
  const exclude = new Set([...(req.excludeUrls ?? []), ...req.seeds.map((s) => s.url)].map(urlKey).filter((k): k is string => !!k));
  const queries = seedQueries(seed, keywords);
  if (!queries.length) throw new AppError('VALIDATION_ERROR', { message: '收藏标题太短，找不到可以检索的主题', details: [{ field: 'seeds.0.title', reason: 'invalid_value' }] });

  const items: DiscoverItem[] = [];
  const seen = new Set<string>();
  let fromCache = true;
  for (const q of queries) {
    let result;
    try {
      result = await deps.search.search(q, 8, signal);
    } catch (err) {
      // 第一条检索词就失败：如实返回（客户端据此改走个人直连或老收藏回顾）；第二条失败用已有结果
      if (items.length || q !== queries[0]) break;
      throw err;
    }
    fromCache &&= result.fromCache;
    for (const it of result.items) {
      const key = urlKey(it.url);
      const url = sanitizeZhihuUrl(it.url);
      const title = stripZhihuTitleSuffix(plainText(it.title) ?? '');
      const excerpt = plainText(it.contentText);
      const votes = typeof it.voteUpCount === 'number' && Number.isInteger(it.voteUpCount) && it.voteUpCount >= 0 ? it.voteUpCount : null;
      // 低质项：没有链接 / 标题、已收藏、重复，或既没有摘录也没有赞同数
      if (!key || !url || !title || charLength(title) < 4 || exclude.has(key) || seen.has(key) || (!excerpt && votes === null)) continue;
      seen.add(key);
      items.push({ title: clip(title, 80), url, authorName: plainText(it.authorName), voteUpCount: votes, excerpt: excerpt ? clip(excerpt, 120) : null, capturedAt: iso(result.storedAt) });
      if (items.length >= ITEM_LIMIT) break;
    }
    if (items.length >= 2) break;
  }

  const base: DiscoverData = {
    opener: templateOpener(seed.title, items.length, keywords[0] ?? null),
    reason: templateReason(items.length),
    suggestedPrompt: templatePrompt(seed.title, items.length),
    items,
    queries,
    generatedBy: 'template',
  };
  if (!items.length || !modelConfigured(deps.model)) return { data: base, fromCache };

  // 文案只是锦上添花：通用模型额度紧张时直接用模板，把额度留给分析
  const limit = deps.quota.limit('generalModel');
  if (deps.quota.available('generalModel') <= Math.max(10, Math.ceil(limit * 0.2))) return { data: base, fromCache };
  try {
    deps.quota.consume({ resource: 'generalModel' });
  } catch (err) {
    if (err instanceof AppError && err.code === 'QUOTA_EXHAUSTED') return { data: base, fromCache };
    throw err;
  }
  const timeout = AbortSignal.timeout(deps.modelTimeoutMs ?? 6000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const user = [
    `收藏：《${clip(seed.title, 80)}》${seed.summary ? `\n摘要：${clip(seed.summary, 160)}` : ''}${seed.favlistTitle ? `\n所在收藏夹：${clip(seed.favlistTitle, 20)}` : ''}`,
    keywords.length ? `用户关注：${keywords.join('、')}` : '',
    '找到的回答：',
    ...items.map((it, i) => `${i + 1}. ${it.title}${it.excerpt ? `——${it.excerpt}` : ''}`),
  ]
    .filter(Boolean)
    .join('\n');
  try {
    const raw = await deps.model.chatJson({ messages: [{ role: 'system', content: MODEL_PROMPT }, { role: 'user', content: user }], maxTokens: MODEL_MAX_TOKENS }, combined);
    const copy = parseCopy(raw);
    if (copy) return { data: { ...base, ...copy, generatedBy: 'model' }, fromCache };
    deps.log?.warn({ reason: 'invalid_output' }, 'favorites discover copy fell back to template');
  } catch (err) {
    if (signal?.aborted) throw err;
    const reason = timeout.aborted ? 'timeout' : err instanceof UpstreamError ? err.kind : 'error';
    deps.log?.warn({ reason }, 'favorites discover copy fell back to template');
  }
  return { data: base, fromCache };
}
