/**
 * 随手问里直接聊收藏（纯函数，单测覆盖）：
 * - detectFavoritesChatIntent：用户在问 / 引用自己的收藏（「你能看到我的收藏吗」「我最近收藏了什么」「按我收藏的南京攻略再推荐几篇」）；
 * - buildFavoritesContext：挑最相关的至多 5 条（问题里有具体词就按词匹配，否则取最近的），生成紧凑参考；没有收藏时如实说明，绝不编造；
 * - attachFavoritesContext / splitFavoritesContext：带明确边界标记地附在问题后面发给现有 POST /ask（不改契约），
 *   显示时再剥掉——提问气泡、历史标题里只出现用户原话。
 *
 * 附在问题「后面」而不是前面：服务端用问题开头的 100 字检索知乎来源，用户原话在前，紧跟着的是收藏标题，检索仍围绕用户在问的事。
 */
import { TEXT_LIMIT } from '../text/limit';
import { clip, SOURCE_LABEL } from './favorites';
import type { FavOverview, FavSource, UnifiedFavItem } from './types';

export const FAV_CONTEXT_MAX_ITEMS = 5;
export const FAV_EXCERPT_MAX = 50;
const OPEN = '〔看山附带·我的收藏 ';
const OPEN_RE = /\n\n〔看山附带·我的收藏 (\d+) 条〕\n/;
const CLOSE = '〔/看山附带〕';

/** 用户在问 / 引用自己的收藏。泛泛聊“收藏”这个词（例如“怎么批量收藏”）不算。 */
const INTENT_PATTERNS: RegExp[] = [
  /我的收藏/,
  /收藏夹/,
  /收藏了/,
  /收藏过/,
  /我收藏的/,
  /看山收藏/,
  /我存的(?!钱|款)/,
  /我存过(?!钱|款)/,
  /看[到得见].{0,6}收藏/,
  /(回顾|翻翻|翻一翻|整理|总结|盘点).{0,6}收藏/,
  /(结合|根据|基于|按照?|参考).{0,8}收藏/,
];

export function detectFavoritesChatIntent(question: string): boolean {
  const q = question.replace(/\s+/g, '');
  if (!q) return false;
  return INTENT_PATTERNS.some((re) => re.test(q));
}

/** 去掉问收藏时的泛词，剩下的才是用户关心的主题词（例如「按我收藏的南京攻略再推荐几篇」→「南京攻略」）。 */
const GENERIC = [
  '你可以', '你能不能', '你能', '可以', '能不能', '看得到', '看得见', '看到', '看见', '看看', '帮我', '给我', '告诉我', '我的', '我最近', '最近', '之前', '以前',
  '收藏夹', '收藏了', '收藏过', '收藏的', '收藏', '看山', '我存的', '我存过', '存的', '存过', '一下', '什么', '哪些', '几篇', '几个', '再', '推荐', '一些', '有没有', '有什么',
  '结合', '根据', '基于', '按照', '按', '参考', '回顾', '翻翻', '翻一翻', '整理', '总结', '盘点', '里的', '里面', '关于', '相关', '内容', '文章', '回答', '东西', '吗', '呢', '吧', '呀', '啊',
  '你好', '嗨', '请', '我', '你', '了', '的', '和', '跟', '都', '是', '有',
];
const GENERIC_ASCII = /\b(hi|hello|hey|ok)\b/g;
const SPLIT_RE = /[\s,，.。!！?？、:：;；~～()（）[\]【】「」“”"'《》<>]+/;

export function topicTerms(question: string): string[] {
  let t = question.toLowerCase().replace(GENERIC_ASCII, ' ');
  for (const g of [...GENERIC].sort((a, b) => b.length - a.length)) t = t.split(g).join(' ');
  return Array.from(new Set(t.split(SPLIT_RE).map((s) => s.trim()).filter((s) => Array.from(s).length >= 2)));
}

/** 主题词与收藏的相关度：整词命中最高，其次按两字片段命中计分（中文没有分词也能大致匹配）。 */
function relevance(item: UnifiedFavItem, terms: string[]): number {
  if (!terms.length) return 0;
  const hay = `${item.title} ${item.summary ?? ''} ${item.favlists.map((f) => f.title).join(' ')} ${(item.tags ?? []).join(' ')}`.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (hay.includes(term)) {
      score += 10;
      continue;
    }
    const chars = Array.from(term);
    for (let i = 0; i + 1 < chars.length; i++) if (hay.includes(chars[i] + chars[i + 1])) score += 1;
  }
  return score;
}

const favTimeOf = (i: UnifiedFavItem) => Date.parse(i.favTime ?? i.savedAt ?? '') || 0;

export interface FavChatContext {
  /** 附带了几条收藏；0 = 没有收藏（只附诚实说明）。 */
  count: number;
  /** 收藏总数（三轨合并去重后）。 */
  total: number;
  /** 按主题词匹配到的（true），还是取的最近收藏（false）。 */
  matched: boolean;
  /** 附在问题后面的完整参考块（含边界标记）。 */
  block: string;
}

const sourceLine = (items: UnifiedFavItem[], overview: Pick<FavOverview, 'remote'>): string => {
  const sources = Array.from(new Set(items.map((i) => i.source))) as FavSource[];
  const names = (sources.length ? sources : overview.remote ? [overview.remote] : ['local']).map((s) => SOURCE_LABEL[s as FavSource]);
  return names.join('、');
};

/**
 * 生成收藏参考块。room = 问题本身之外还能用多少字（默认按 TEXT_LIMIT 减去问题长度）；放不下时先缩摘录、再减条数，
 * 连说明都放不下就返回 null（照常只发问题）。
 */
export function buildFavoritesContext(question: string, items: UnifiedFavItem[], overview: Pick<FavOverview, 'remote'>, limit = TEXT_LIMIT): FavChatContext | null {
  const room = limit - Array.from(question.trim()).length;
  const wrap = (n: number, body: string) => `\n\n${OPEN}${n} 条〕\n${body}\n${CLOSE}`;
  const fits = (s: string) => Array.from(s).length <= room;

  if (!items.length) {
    const body =
      '用户目前还没有可读取的收藏：没有绑定知乎账号、没有填写个人 Access Secret，看山本地收藏也是空的。请如实说明暂时看不到收藏，并建议用户到「设置 › 知乎账号」连接知乎，或在「我的收藏」里手动添加；不要编造任何收藏。';
    const block = wrap(0, body);
    return fits(block) ? { count: 0, total: 0, matched: false, block } : null;
  }

  const terms = topicTerms(question);
  const scored = items.map((it) => ({ it, s: relevance(it, terms) }));
  const matched = scored.some((x) => x.s > 0);
  const picked = (matched ? scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s || favTimeOf(b.it) - favTimeOf(a.it)) : scored.sort((a, b) => favTimeOf(b.it) - favTimeOf(a.it)))
    .slice(0, FAV_CONTEXT_MAX_ITEMS)
    .map((x) => x.it);

  const line = (it: UnifiedFavItem, i: number, excerptMax: number) => {
    const folder = it.favlists.find((f) => f.title && f.title !== '看山本地收藏')?.title;
    const excerpt = excerptMax > 0 && it.summary ? `：${clip(it.summary, excerptMax)}` : '';
    return `${i + 1}. 《${clip(it.title, 40)}》${folder ? `（收藏夹：${clip(folder, 12)}）` : ''}${excerpt}`;
  };
  const tail = `（以上是用户自己的知乎收藏，共 ${items.length} 条，${matched ? '按问题挑了最相关的' : '列出最近收藏的'} ${'{n}'} 条，来源：${sourceLine(picked, overview)}；由看山桌宠在本机读取附上，只作回答参考，列表以外的收藏不要编造。）`;

  for (let n = picked.length; n >= 1; n--) {
    for (const excerptMax of [FAV_EXCERPT_MAX, 24, 0]) {
      const body = `${picked.slice(0, n).map((it, i) => line(it, i, excerptMax)).join('\n')}\n${tail.replace('{n}', String(n))}`;
      const block = wrap(n, body);
      if (fits(block)) return { count: n, total: items.length, matched, block };
    }
  }
  return null;
}

/** 把参考块接在问题后面；问题里已经带着标记（例如用户粘贴）或总长超限时原样返回问题。 */
export function attachFavoritesContext(question: string, ctx: FavChatContext | null, limit = TEXT_LIMIT): string {
  const q = question.trim();
  if (!ctx || q.includes(CLOSE) || OPEN_RE.test(q)) return q;
  const full = `${q}${ctx.block}`;
  return Array.from(full).length <= limit ? full : q;
}

/** 剥掉附带的收藏参考：返回用户原话和附带了几条（没有附带时 favorites 为 null）。attach 的逆运算，往返无损。 */
export function splitFavoritesContext(raw: string): { question: string; favorites: { count: number } | null } {
  if (!raw.endsWith(CLOSE)) return { question: raw, favorites: null };
  const m = OPEN_RE.exec(raw);
  if (!m) return { question: raw, favorites: null };
  // 取最后一个开头标记：用户原话里即使碰巧出现相似文字也不受影响
  let idx = m.index;
  for (let next = raw.indexOf(`\n\n${OPEN}`, idx + 1); next !== -1; next = raw.indexOf(`\n\n${OPEN}`, next + 1)) idx = next;
  const head = OPEN_RE.exec(raw.slice(idx));
  if (!head || head.index !== 0) return { question: raw, favorites: null };
  return { question: raw.slice(0, idx), favorites: { count: Number(head[1]) } };
}
