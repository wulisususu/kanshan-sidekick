/**
 * 知乎原生方括号表情码清洗（全端统一：同路人小屋、报告页知友原话 / 评论、随手问来源卡、高赞猜猜猜摘录）。
 *
 * 知乎回答摘录和精选评论里的表情是 `[红心]`、`[大笑][赞]` 这样的方括号码，原样展示像爬虫文本。
 * 这里只认一张明确的白名单：命中的换成自然温和的 Unicode 表情；同一个表情连着刷屏时收成两个。
 * 不在白名单里的方括号一律不动——`［示意］`（全角）、`[1]`、`[更新]`、`[图片]` 这类正常标注原样保留。
 */

/** 知乎常见表情码 → Unicode。宁缺毋滥：没有自然对应的不收（原样保留比乱配一个强）。 */
export const ZHIHU_EMOJI: Readonly<Record<string, string>> = Object.freeze({
  红心: '❤️',
  爱心: '❤️',
  心碎: '💔',
  大笑: '😄',
  呲牙: '😁',
  飙泪笑: '😂',
  笑哭: '😂',
  微笑: '🙂',
  害羞: '😊',
  调皮: '😜',
  机智: '😏',
  酷: '😎',
  惊喜: '😲',
  惊讶: '😮',
  思考: '🤔',
  捂脸: '🤦',
  吃瓜: '🍉',
  doge: '🐶',
  泪: '😢',
  流泪: '😢',
  难过: '😞',
  委屈: '🥺',
  可怜: '🥺',
  叹气: '😮‍💨',
  晕: '😵',
  生气: '😠',
  发怒: '😠',
  抱抱: '🤗',
  拥抱: '🤗',
  赞: '👍',
  赞同: '👍',
  鼓掌: '👏',
  拜托: '🙏',
  抱拳: '🙏',
  握手: '🤝',
  耶: '✌️',
  OK: '👌',
  好的: '👌',
  玫瑰: '🌹',
  哈欠: '🥱',
  打哈欠: '🥱',
});

/** 大小写不敏感地认 [Doge] / [DOGE] / [ok] 这类拉丁写法。 */
const LOOKUP: ReadonlyMap<string, string> = new Map(Object.entries(ZHIHU_EMOJI).map(([k, v]) => [k.toLowerCase(), v]));

/** 方括号里 1–6 个汉字或字母（不含数字和空格，`[1]`、`[ 注 ]` 不会被当成表情码去查表）。 */
const CODE = /\[([一-龥A-Za-z]{1,6})\]/g;

/** 同一个表情连着出现超过 2 次时收成 2 个（`[大笑][大笑][大笑][大笑]` → 😄😄）。 */
const MAX_REPEAT = 2;

export function cleanZhihuEmoji(text: string): string;
export function cleanZhihuEmoji(text: string | null | undefined): string | null | undefined;
export function cleanZhihuEmoji(text: string | null | undefined): string | null | undefined {
  if (!text || !text.includes('[')) return text;
  let out = '';
  let last = '';
  let run = 0;
  let cursor = 0;
  for (const m of text.matchAll(CODE)) {
    const emoji = LOOKUP.get(m[1]!.toLowerCase());
    if (!emoji) continue;
    const between = text.slice(cursor, m.index);
    if (between) {
      out += between;
      run = 0;
      last = '';
    }
    cursor = m.index! + m[0].length;
    run = emoji === last ? run + 1 : 1;
    last = emoji;
    if (run <= MAX_REPEAT) out += emoji;
  }
  return cursor === 0 ? text : out + text.slice(cursor);
}
