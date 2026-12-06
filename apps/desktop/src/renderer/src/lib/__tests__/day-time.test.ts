/**
 * 设置 › 知乎账号：绑定时间 / 授权到期时间要带日期。
 * 2026-12-06 实录里出现过“绑定于 23:10；知乎授权 23:09 到期”——到期其实是 30 天后，只写时分看着像已经过期。
 */
import { describe, expect, it } from 'vitest';
import { dayTime } from '../format';

const at = (y: number, m: number, d: number, hh: number, mm: number) => new Date(y, m - 1, d, hh, mm).toISOString();
const now = new Date(2026, 11, 6, 23, 10);

describe('dayTime', () => {
  it('今天 / 明天 / 昨天只写时分', () => {
    expect(dayTime(at(2026, 12, 6, 23, 10), now)).toBe('今天 23:10');
    expect(dayTime(at(2026, 12, 7, 0, 5), now)).toBe('明天 00:05');
    expect(dayTime(at(2026, 12, 5, 9, 0), now)).toBe('昨天 09:00');
  });
  it('同一年的其他日子补上月日', () => {
    expect(dayTime(at(2026, 12, 20, 8, 0), now)).toBe('12月20日 08:00');
  });
  it('跨年再补年份：30 天后的授权到期不会被看成“已过期”', () => {
    expect(dayTime(at(2027, 1, 5, 23, 9), now)).toBe('2027年1月5日 23:09');
  });
  it('缺失或无法解析显示“—”', () => {
    expect(dayTime(null, now)).toBe('—');
    expect(dayTime(undefined, now)).toBe('—');
    expect(dayTime('not-a-date', now)).toBe('—');
  });
});
