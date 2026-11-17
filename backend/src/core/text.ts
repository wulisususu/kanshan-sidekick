/**
 * 不可信文本的清洗工具（V1.2 §11.4）：知乎返回的摘要、标题、评论都按纯文本处理。
 * A/B/C 共用：去掉 <em> 高亮等标签、解码常见实体、折叠空白、按字符（码点）截断。
 */

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

/** 去掉 HTML 标签与常见实体，折叠空白；结果为空返回 null。 */
export function plainText(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw
    .replace(/<[^>]{0,200}>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text : null;
}

/** 按码点截断，超出时以“…”结尾（标明这是摘录，不是全文）。 */
export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, Math.max(1, max - 1)).join('').trimEnd()}…`;
}

/** 码点长度（中文、emoji 都按 1 计）。 */
export function charLength(text: string): number {
  return Array.from(text).length;
}

/** 搜索与缓存键用的规范化：折叠空白、去首尾空白、小写。 */
export function normalizeQuery(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}
