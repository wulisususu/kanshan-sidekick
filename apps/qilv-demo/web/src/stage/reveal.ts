export type RevealLine = {id: string; text: string};
export type RevealTimeline = {duration: number; words: [number, number, string][]};

/**
 * 按逐词时间轴把展示文本揭示出来。
 * 配音文本里的数字读法可能和展示文本不同，所以按"已读字数 / 总字数"的比例映射到展示文本长度。
 * 逻辑与 F1 之前 App.tsx 内的 revealed() 完全一致，仅把时间轴改为显式入参以便测试。
 */
export function revealText(line: RevealLine, ms: number, info: RevealTimeline | undefined): string {
  if (!info || !info.words.length) return line.text;
  const at = Math.max(0, ms);
  const total = info.words.reduce((n, w) => n + w[2].length, 0);
  if (total === 0) return line.text;
  let spoken = 0;
  for (const [start, end, text] of info.words) {
    if (at >= end) spoken += text.length;
    else if (at > start) spoken += (text.length * (at - start)) / Math.max(1, end - start);
    else break;
  }
  const ratio = Math.min(1, spoken / total);
  return line.text.slice(0, Math.ceil(ratio * line.text.length));
}
