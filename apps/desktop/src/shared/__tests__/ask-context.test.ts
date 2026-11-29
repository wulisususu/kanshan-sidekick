import { describe, expect, it } from 'vitest';
import { clipContextTitle, withAskContext } from '../text/ask-context';
import { TEXT_LIMIT } from '../text/limit';

describe('随手问「接续自」', () => {
  it('发送时把问题接在话题后面；没有话题原样', () => {
    expect(withAskContext('那如果先去创业公司呢？', '毕业后去大厂还是创业公司')).toBe('关于“毕业后去大厂还是创业公司”：那如果先去创业公司呢？');
    expect(withAskContext('  只问这个  ', null)).toBe('只问这个');
    expect(withAskContext('', '话题')).toBe('');
  });
  it('话题过长时截短，不截用户自己的问题', () => {
    const long = '为'.repeat(80);
    expect(clipContextTitle(long)).toBe(`${'为'.repeat(40)}…`);
    expect(withAskContext('问题', long)).toBe(`关于“${'为'.repeat(40)}…”：问题`);
    const q = '问'.repeat(TEXT_LIMIT - 3);
    expect(withAskContext(q, '话题话题话题')).toBe(q);
    expect(Array.from(withAskContext('问'.repeat(TEXT_LIMIT - 20), '一个很长的话题标题啊啊啊啊')).length).toBeLessThanOrEqual(TEXT_LIMIT);
  });
});
