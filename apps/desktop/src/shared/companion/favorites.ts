/**
 * 收藏的纯函数：URL 规范化、三轨合并去重、条目完整度。无副作用，主进程和渲染进程共用。
 */
import type { ZhihuContentType } from '../api/types';
import { isZhihuUrl } from '../zhihu/url';
import type { FavSource, UnifiedFavItem } from './types';

/**
 * 知乎链接规范化（去重键）：统一 https + 小写主机、zhihu.com → www.zhihu.com、去掉 query / hash / 末尾斜杠。
 * 不是知乎链接返回 null。
 */
export function normalizeFavUrl(raw: string | null | undefined): string | null {
  if (!raw || !isZhihuUrl(raw.trim())) return null;
  const u = new URL(raw.trim());
  const host = u.hostname.toLowerCase() === 'zhihu.com' ? 'www.zhihu.com' : u.hostname.toLowerCase();
  const path = u.pathname.replace(/\/+$/, '') || '/';
  return `https://${host}${path}`;
}

/** 收藏去重键：有知乎链接用规范化链接，否则（本地主题收藏）用「topic:」+ 折叠空白后的标题。 */
export function favKey(item: { url: string; title: string }): string {
  return normalizeFavUrl(item.url) ?? `topic:${item.title.replace(/\s+/g, ' ').trim().toLowerCase()}`;
}

/** 信息完整度：非空字段越多越完整（合并时保留更完整的一条）。 */
export function completeness(item: UnifiedFavItem): number {
  let n = 0;
  if (item.summary) n += 2;
  if (item.author) n += 1;
  if (item.likeCount !== null) n += 1;
  if (item.commentCount !== null) n += 1;
  if (item.favoriteCount !== null) n += 1;
  if (item.favTime) n += 1;
  if (item.createdAt) n += 1;
  if (item.favlists.length) n += 1;
  if (item.contentType !== 'unknown') n += 1;
  // 远程知乎源的计数是真实快照，略优先于本地手动记录
  if (item.source !== 'local') n += 0.5;
  return n;
}

/**
 * 合并多路收藏：同一去重键保留信息更完整的一条，收藏夹标签与本地标签取并集，
 * 本地收藏的 localId / savedAt / note 也带到合并结果上（方便就地取消）。顺序：先出现的在前。
 */
export function mergeFavItems(...lists: UnifiedFavItem[][]): UnifiedFavItem[] {
  const map = new Map<string, UnifiedFavItem>();
  const order: string[] = [];
  for (const list of lists) {
    for (const item of list) {
      const key = favKey(item);
      const prev = map.get(key);
      if (!prev) {
        map.set(key, item);
        order.push(key);
        continue;
      }
      const [keep, other] = completeness(item) > completeness(prev) ? [item, prev] : [prev, item];
      const favlists = [...keep.favlists];
      for (const f of other.favlists) if (!favlists.some((x) => x.title === f.title)) favlists.push(f);
      const tags = Array.from(new Set([...(keep.tags ?? []), ...(other.tags ?? [])]));
      const local = keep.source === 'local' ? keep : other.source === 'local' ? other : null;
      map.set(key, {
        ...keep,
        favlists,
        ...(tags.length ? { tags } : {}),
        ...(local?.localId ? { localId: local.localId, savedAt: local.savedAt, ...(local.note ? { note: local.note } : {}) } : {}),
      });
    }
  }
  return order.map((k) => map.get(k)!);
}

export const SOURCE_LABEL: Record<FavSource, string> = { oauth: '知乎授权', personal_key: '个人密钥直连', local: '看山本地收藏' };

/** 按字符（码点）截断，超出时以“…”结尾。 */
export function clip(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, Math.max(1, max - 1)).join('')}…`;
}

/** 标题短写（气泡里用）：去掉末尾“ - 知乎”与问号句尾。 */
export function shortTitle(title: string, max = 14): string {
  return clip(title.replace(/\s*-\s*知乎\s*$/, '').replace(/[？?！!。]+$/, ''), max);
}

/** 从知乎链接推断内容类型（本地手动收藏没有类型时用）：/answer/ → 回答，专栏 /p/ → 文章，只有 /question/ → 问题。 */
export function inferContentType(url: string): ZhihuContentType {
  const n = normalizeFavUrl(url);
  if (!n) return 'unknown';
  if (/\/answer\/\d+$/.test(n)) return 'answer';
  if (/^https:\/\/zhuanlan\.zhihu\.com\/p\/\d+$/.test(n)) return 'article';
  if (/\/question\/\d+$/.test(n)) return 'question';
  if (/\/zvideo\/\d+$/.test(n)) return 'zvideo';
  if (/\/pin\/\d+$/.test(n)) return 'pin';
  return 'unknown';
}
