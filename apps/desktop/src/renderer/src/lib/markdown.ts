/**
 * 回答正文的轻量 Markdown 解析（随手问）。只认常见写法：标题、加粗、斜体、行内代码、无序 / 有序列表、引用、分隔线、
 * 代码块和简单表格。输出结构化数据，由 Markdown.tsx 渲染成 React 元素——全程不生成 HTML 字符串，正文里的 <script> 之类
 * 只会当作文字显示。链接只保留文字、不可点击：回答正文里的链接不算可核验来源（来源只看下方的知乎来源卡）。
 *
 * 流式输出时末尾常有还没闭合的 `**`：没有配对的标记直接去掉，不把星号露给用户。
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b'; c: Inline[] }
  | { t: 'i'; c: Inline[] }
  | { t: 'code'; v: string };

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { t: 'p'; lines: Inline[][] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; start: number; items: Inline[][] }
  | { t: 'quote'; lines: Inline[][] }
  | { t: 'code'; v: string }
  | { t: 'hr' }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] };

const HEADING = /^(#{1,6})[ \t]*(\S.*?)[ \t]*#*[ \t]*$/;
/** 「#话题#」这种是话题标签，不是标题。 */
const HASHTAG = /^#[^#\s][^#]*#\s*$/;
const BULLET = /^[ \t]*[-*+•·][ \t]+(.*)$/;
const ORDERED = /^[ \t]*(\d{1,3})[.)、．][ \t]*(\S.*)$/;
const QUOTE = /^[ \t]*>[ \t]?(.*)$/;
const RULE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^[ \t]*(```|~~~)/;
const TABLE_SEP = /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/;

function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let para: Inline[][] = [];
  const flush = () => {
    if (para.length) out.push({ t: 'p', lines: para });
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      flush();
      i++;
      continue;
    }
    if (FENCE.test(line)) {
      flush();
      const fence = line.trim().slice(0, 3);
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence)) body.push(lines[i++]!);
      i++; // 跳过收尾的 ```（流式时可能还没到，也没关系）
      out.push({ t: 'code', v: body.join('\n') });
      continue;
    }
    if (RULE.test(line)) {
      flush();
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    const h = HEADING.exec(line);
    if (h && !HASHTAG.test(line.trim())) {
      flush();
      const n = h[1]!.length;
      out.push({ t: 'h', level: n <= 1 ? 1 : n === 2 ? 2 : 3, c: parseInline(h[2]!) });
      i++;
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!)) {
      flush();
      const head = cells(line).map(parseInline);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim().startsWith('|')) rows.push(cells(lines[i++]!).map(parseInline));
      out.push({ t: 'table', head, rows });
      continue;
    }
    if (BULLET.test(line)) {
      flush();
      const items: Inline[][] = [];
      while (i < lines.length) {
        const m = BULLET.exec(lines[i]!);
        if (!m) break;
        items.push(parseInline(m[1]!));
        i++;
      }
      out.push({ t: 'ul', items });
      continue;
    }
    const o = ORDERED.exec(line);
    if (o) {
      flush();
      const items: Inline[][] = [];
      const start = Number(o[1]);
      while (i < lines.length) {
        const m = ORDERED.exec(lines[i]!);
        if (!m) break;
        items.push(parseInline(m[2]!));
        i++;
      }
      out.push({ t: 'ol', start, items });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const q: Inline[][] = [];
      while (i < lines.length) {
        const m = QUOTE.exec(lines[i]!);
        if (!m) break;
        if (m[1]!.trim()) q.push(parseInline(m[1]!));
        i++;
      }
      out.push({ t: 'quote', lines: q });
      continue;
    }
    para.push(parseInline(line.trim()));
    i++;
  }
  flush();
  return out;
}

/** 行内：`代码` → **加粗** / __加粗__ → *斜体*；[文字](链接) 和 ![图](地址) 只留文字。 */
export function parseInline(src: string): Inline[] {
  const text = src.replace(/!?\[([^\]\n]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, '$1');
  return inline(text);
}

function inline(s: string): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const push = (node: Inline) => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
    out.push(node);
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === '\\' && i + 1 < s.length && '*_`#\\[]'.includes(s[i + 1]!)) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      const end = s.indexOf('`', i + 1);
      if (end > i + 1) {
        push({ t: 'code', v: s.slice(i + 1, end) });
        i = end + 1;
      } else i++; // 没闭合的反引号直接去掉
      continue;
    }
    const two = s.slice(i, i + 2);
    if (two === '**' || two === '__') {
      const end = s.indexOf(two, i + 2);
      if (end > i + 2) {
        push({ t: 'b', c: inline(s.slice(i + 2, end)) });
        i = end + 2;
      } else i += 2; // 流式中还没闭合：先不显示星号
      continue;
    }
    if (ch === '*' && s[i + 1] && s[i + 1] !== ' ') {
      const end = s.indexOf('*', i + 1);
      if (end > i + 1 && s[end - 1] !== ' ') {
        push({ t: 'i', c: inline(s.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
      if (end === -1) {
        i++; // 孤立的星号（多半是流式中的半个标记）
        continue;
      }
    }
    buf += ch;
    i++;
  }
  if (buf) out.push({ t: 'text', v: buf });
  return out;
}
