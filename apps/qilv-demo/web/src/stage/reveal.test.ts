import {describe, expect, it} from 'vitest';
import {revealText, type RevealLine, type RevealTimeline} from './reveal';

const line: RevealLine = {id: 'x', text: '一二三四五六七八九十'};
// 两段配音，各 1000ms，各读 5 个字
const timeline: RevealTimeline = {
  duration: 2000,
  words: [
    [0, 1000, '一二三四五'],
    [1000, 2000, '六七八九十'],
  ],
};

describe('revealText', () => {
  it('没有时间轴时直接给出完整文本（素材缺失降级）', () => {
    expect(revealText(line, 0, undefined)).toBe(line.text);
    expect(revealText(line, 0, {duration: 0, words: []})).toBe(line.text);
  });

  it('时间 0 时不揭示任何字', () => {
    expect(revealText(line, 0, timeline)).toBe('');
  });

  it('中点揭示约一半', () => {
    expect(revealText(line, 1000, timeline)).toBe('一二三四五');
  });

  it('播完揭示全部', () => {
    expect(revealText(line, 2000, timeline)).toBe(line.text);
  });

  it('超时不会越界', () => {
    expect(revealText(line, 99999, timeline)).toBe(line.text);
  });

  it('负时间按 0 处理', () => {
    expect(revealText(line, -500, timeline)).toBe('');
  });

  it('展示文本与配音文本长度不同时按比例映射', () => {
    const short: RevealLine = {id: 'x', text: '甲乙丙丁'};
    expect(revealText(short, 1000, timeline)).toBe('甲乙');
  });

  it('揭示长度单调不减', () => {
    let prev = 0;
    for (let ms = 0; ms <= 2000; ms += 100) {
      const len = revealText(line, ms, timeline).length;
      expect(len).toBeGreaterThanOrEqual(prev);
      prev = len;
    }
  });
});
