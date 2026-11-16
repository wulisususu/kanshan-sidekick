/**
 * 决策台证据集（规范 API-08、V1.2 §4.2.2 步骤 4）：zhihu_search 结果 → ZhihuEvidence。
 *
 * - 只收回答和专栏文章；url 必须是可信知乎链接（去 utm），否则整条丢弃，不保留原链接；
 * - questionId / answerId 只从 URL 解析，ContentID 不能冒充 answerId；
 * - 作者为空保持 null（前端显示“匿名用户”），不从别处猜；赞同数 / 评论数缺失为 null，不是 0；
 * - excerpt 是截断摘录（超长以“…”结尾），不是全文；太短的内容（“谢邀”之类）不算证据；
 * - 去重：同一链接、同一回答 ID、同一内容（摘录完全相同，或一条只是另一条的开头部分 / 另一条只多了转载说明）
 *   都只保留第一条，重复回答不能当成独立证据去凑“共识”。只是开头相同、后文不同的回答（例如先复述同样的背景、
 *   再给出相反结论）是不同的证据，必须都保留，否则会丢掉反方观点；
 * - capturedAt 是这批搜索结果真实的抓取时间（命中缓存时是缓存写入时间）；
 * - evidenceId 按进入证据集的顺序编号 E1、E2…，一次任务内稳定，报告只能引用这些 ID。
 * - 同一来源（同一路径、同一回答 / 文章 ID，只是链接参数不同）只算一条；
 * - 不同作者 / 链接但内容几乎相同（转载、搬运后小改）的证据都保留，但由 similarGroups 标成一组，
 *   报告里只能算一条独立来源（共识至少要 2 组）。分组只看内容重合度且阈值很高，拿不准时不分组。
 * 相关性只依赖知乎搜索自身的排序与上述过滤，没有做语义相关性判断（V1.2 §4.2.5 把语义核验列为 P1）。
 */
import { plainText, truncate } from '../text.js';
import type { FeaturedComment, ZhihuEvidence } from '../types.js';
import type { ZhihuSearchItem } from '../zhihu/port.js';
import { parseZhihuRef, sanitizeZhihuUrl, stripZhihuTitleSuffix } from '../zhihu/url.js';

/** 证据卡保存的摘录上限：深入分析每条最多用 700 字（V1.2 §4.2.3），所以证据里至少要留这么多。 */
export const EVIDENCE_EXCERPT_MAX = 700;
/** 少于这个字数的回答不算证据。 */
export const EVIDENCE_MIN_CHARS = 15;
export const EVIDENCE_TITLE_MAX = 80;
const META_MAX = 60;
const COMMENT_MAX = 100;
const COMMENTS_PER_EVIDENCE = 2;
/** 转载 / 重复发布常见的尾注：一条摘录只比另一条多出这类说明时视为同一内容。 */
const REPOST_TAIL = /^(?:转载|转自|本文转|原文|来源|出处|著作权|版权|商业转载|非商业转载|未经授权|编辑于|发布于|首发于|原载)/u;
/** 尾注最长多少字（去掉标点空白后），超过就当作有实质新内容。 */
const REPOST_TAIL_MAX = 60;

/** 一条证据及它来自第几个检索角度（只在服务端使用，用于精简分析时各角度均衡取样）。 */
export interface EvidenceEntry {
  evidence: ZhihuEvidence;
  angle: number;
}

const count = (v: number | null): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const meta = (v: string | null): string | null => {
  const t = plainText(v);
  return t ? truncate(t, META_MAX) : null;
};

function sourceType(item: ZhihuSearchItem, url: string): 'answer' | 'article' | null {
  const t = item.contentType?.toLowerCase() ?? '';
  const { hostname, pathname } = new URL(url);
  // 类型与链接必须一致；问题、想法、视频等不作为经验证据。
  if ((t === 'article' || !t) && hostname === 'zhuanlan.zhihu.com') return 'article';
  if ((t === 'answer' || !t) && hostname !== 'zhuanlan.zhihu.com' && /\/answer\/\d+/.test(pathname)) return 'answer';
  return null;
}

function comments(item: ZhihuSearchItem): FeaturedComment[] {
  const out: FeaturedComment[] = [];
  for (const c of item.commentInfoList) {
    if (out.length >= COMMENTS_PER_EVIDENCE) break;
    const content = plainText(c.content);
    if (!content) continue;
    out.push({ authorName: plainText(c.authorName), content: truncate(content, COMMENT_MAX), likeCount: count(c.likeCount) });
  }
  return out;
}

/** 单条搜索结果 → 证据；不可信、不是回答 / 文章、或没有足够正文时返回 null。 */
export function toEvidence(item: ZhihuSearchItem, evidenceId: string, capturedAt: string): ZhihuEvidence | null {
  const url = sanitizeZhihuUrl(item.url);
  if (!url) return null;
  const type = sourceType(item, url);
  if (!type) return null;
  const text = plainText(item.contentText);
  if (!text || Array.from(text).length < EVIDENCE_MIN_CHARS) return null;
  const ref = parseZhihuRef(url);
  const title = stripZhihuTitleSuffix(plainText(item.title) ?? '');
  const author = plainText(item.authorName);
  return {
    evidenceId,
    sourceType: type,
    questionId: ref.questionId,
    answerId: ref.answerId,
    questionTitle: title ? truncate(title, EVIDENCE_TITLE_MAX) : null,
    url,
    excerpt: truncate(text, EVIDENCE_EXCERPT_MAX),
    // 知乎对匿名回答返回“匿名用户”：统一成 null，由前端显示，避免把它当成一个真实答主。
    authorName: author && author !== '匿名用户' ? truncate(author, META_MAX) : null,
    authorHeadline: meta(item.authorHeadline),
    authorBadgeText: meta(item.authorBadgeText),
    voteUpCount: count(item.voteUpCount),
    commentCount: count(item.commentCount),
    featuredComments: comments(item),
    authorityLevel: meta(item.authorityLevel),
    createTime: item.createTime,
    editTime: item.editTime,
    capturedAt,
  };
}

/** 比较内容用的键：完整摘录去掉空白和标点（截断标记“…”也是标点）。 */
function textKey(excerpt: string): string {
  return excerpt.replace(/[\s\p{P}\p{S}]/gu, '');
}

/**
 * longer 是否只是 shorter 加了点“没有新观点”的东西：shorter 必须是 longer 的开头，
 * 而且多出来的部分要么不存在，要么是转载说明之类的尾注。只是开头相同不算重复。
 */
function sameContent(shorter: string, longer: string): boolean {
  if (!longer.startsWith(shorter)) return false;
  const tail = longer.slice(shorter.length);
  return tail === '' || (REPOST_TAIL.test(tail) && Array.from(tail).length <= REPOST_TAIL_MAX);
}

/** 一次决策任务的证据集：跨角度去重、顺序编号。 */
export class EvidenceSet {
  private readonly urls = new Set<string>();
  private readonly answers = new Set<string>();
  private readonly articles = new Set<string>();
  private readonly texts: string[] = [];
  readonly entries: EvidenceEntry[] = [];

  constructor(private readonly max = 30) {}

  get size(): number {
    return this.entries.length;
  }

  /**
   * 新条目与已有条目是同一内容：新条目只是已有条目的开头部分（截断摘录、内容更少，不带来新观点），
   * 或者新条目 = 已有条目 + 转载说明。已有条目是新条目开头、但新条目后面还有实质内容时不算重复。
   */
  private sameText(key: string): boolean {
    if (Array.from(key).length < EVIDENCE_MIN_CHARS) return false;
    return this.texts.some((k) => k.startsWith(key) || sameContent(k, key));
  }

  /** 加入一个角度的搜索结果，返回本次新加入的证据（保持搜索返回的相关性顺序）。 */
  add(items: ZhihuSearchItem[], angle: number, capturedAt: string): ZhihuEvidence[] {
    const added: ZhihuEvidence[] = [];
    for (const item of items) {
      if (this.entries.length >= this.max) break;
      const e = toEvidence(item, `E${this.entries.length + 1}`, capturedAt);
      if (!e) continue;
      const key = textKey(e.excerpt);
      // 同一来源：只比较主机 + 路径（链接参数不同也是同一条），以及回答 / 文章 ID。
      const path = sourcePath(e.url);
      const articleId = parseZhihuRef(e.url).articleId;
      if (this.urls.has(path) || (e.answerId && this.answers.has(e.answerId)) || (articleId && this.articles.has(articleId)) || this.sameText(key)) continue;
      this.urls.add(path);
      if (e.answerId) this.answers.add(e.answerId);
      if (articleId) this.articles.add(articleId);
      this.texts.push(key);
      this.entries.push({ evidence: e, angle });
      added.push(e);
    }
    return added;
  }
}

function sourcePath(url: string): string {
  const u = new URL(url);
  return `${u.hostname}${u.pathname.replace(/\/+$/, '')}`;
}

/** 内容几乎相同才分到一组（字符三元组 Jaccard 相似度）。0.8 很保守：只共享背景、结论不同的回答远低于这个值。 */
export const SIMILAR_THRESHOLD = 0.8;
/** 太短的摘录不参与分组（几十个字时相似度不可靠）。 */
const SIMILAR_MIN_CHARS = 40;

function shingles(text: string): Set<string> {
  const chars = Array.from(text.replace(/…$/, '').replace(/[\s\p{P}\p{S}]/gu, ''));
  const out = new Set<string>();
  for (let i = 0; i + 3 <= chars.length; i++) out.add(chars.slice(i, i + 3).join(''));
  return out;
}

export function textSimilarity(a: string, b: string): number {
  const sa = shingles(a);
  const sb = shingles(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter);
}

/** 表示立场或否定的字词：两条摘录的不同之处里这些字词的数量对不上，就当作立场可能不同。 */
const STANCE_MARKERS = ['不', '没', '别', '勿', '未', '非', '无', '推荐', '值得', '后悔', '劝', '坑', '避雷', '反对', '支持', '赞成', '建议', '千万', '划算', '浪费', '喜欢', '讨厌', '满意', '失望', '好', '差'];

const normChars = (t: string) => Array.from(t.replace(/…$/, '').replace(/[\s\p{P}\p{S}]/gu, ''));
const countOf = (text: string, m: string) => text.split(m).length - 1;

/**
 * 文字几乎相同的两条摘录，结论是否也一致（评审回归：经历相同、结尾“强烈推荐”与“强烈不推荐”相似度也会超过阈值）。
 * 去掉共同的开头和结尾，只看中间不同的那一段：两边这一段里否定词、立场词的数量对不上，就判为立场可能不同。
 * 搬运时加几个无关字（“所以说到底”）不受影响；判断不了的情况一律当作不同，保留为独立来源。
 */
export function sameStance(a: string, b: string): boolean {
  const ca = normChars(a);
  const cb = normChars(b);
  let p = 0;
  while (p < ca.length && p < cb.length && ca[p] === cb[p]) p++;
  let q = 0;
  while (q < ca.length - p && q < cb.length - p && ca[ca.length - 1 - q] === cb[cb.length - 1 - q]) q++;
  // 前后共享的字可能正好是立场词的一部分（“推荐”/“不推荐”）：把差异段两边各扩一个字再数。
  const da = ca.slice(Math.max(0, p - 1), ca.length - q + 1).join('');
  const db = cb.slice(Math.max(0, p - 1), cb.length - q + 1).join('');
  return STANCE_MARKERS.every((m) => countOf(da, m) === countOf(db, m));
}

/**
 * 内容几乎相同的证据分组（只返回至少 2 条的组，组内按编号排序）。每条证据仍保留自己的 ID 和链接，
 * 分组只用于“不能当成多条独立来源”。传递式合并：A≈B、B≈C 则三者一组。
 * 合并前还要立场一致（sameStance）：文字再像，结论或否定说法不同也各算各的。
 */
export function similarGroups(evidence: ZhihuEvidence[], threshold = SIMILAR_THRESHOLD): string[][] {
  const items = evidence.filter((e) => Array.from(e.excerpt).length >= SIMILAR_MIN_CHARS);
  const parent = new Map(items.map((e) => [e.evidenceId, e.evidenceId]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (textSimilarity(items[i]!.excerpt, items[j]!.excerpt) >= threshold && sameStance(items[i]!.excerpt, items[j]!.excerpt)) parent.set(find(items[j]!.evidenceId), find(items[i]!.evidenceId));
    }
  }
  const groups = new Map<string, string[]>();
  for (const e of items) groups.set(find(e.evidenceId), [...(groups.get(find(e.evidenceId)) ?? []), e.evidenceId]);
  const num = (id: string) => Number(id.replace(/\D/g, '')) || 0;
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => num(a) - num(b)));
}

/** evidenceId → 所在组的代表（组内第一个 ID）；不在任何组里的证据代表自己。 */
export function groupKeyOf(groups: string[][]): (id: string) => string {
  const m = new Map<string, string>();
  for (const g of groups) for (const id of g) m.set(id, g[0]!);
  return (id) => m.get(id) ?? id;
}

/** 父任务快照里的证据（深入分析复用）：只接受结构完整的条目，防御快照被改坏。 */
export function reusableEvidence(raw: unknown[]): ZhihuEvidence[] {
  return raw.filter((e): e is ZhihuEvidence => {
    if (typeof e !== 'object' || e === null) return false;
    const x = e as Record<string, unknown>;
    return typeof x.evidenceId === 'string' && typeof x.excerpt === 'string' && typeof x.url === 'string' && sanitizeZhihuUrl(x.url) === x.url;
  });
}
