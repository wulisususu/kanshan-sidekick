import { describe, expect, it } from 'vitest';
import { decisionRequest, isZhihuUrl, panelOpen, prefsPatch } from '../validate';

describe('IPC 入参校验', () => {
  it('只允许知乎官方 https 链接', () => {
    expect(isZhihuUrl('https://www.zhihu.com/question/1')).toBe(true);
    expect(isZhihuUrl('https://zhuanlan.zhihu.com/p/1')).toBe(true);
    expect(isZhihuUrl('http://www.zhihu.com/question/1')).toBe(false);
    expect(isZhihuUrl('javascript:alert(1)')).toBe(false);
    expect(isZhihuUrl('https://evil.com/?zhihu.com')).toBe(false);
    expect(isZhihuUrl('https://zhihu.com.evil.com/')).toBe(false);
  });
  it('拒绝未知设置键和非法取值', () => {
    expect(prefsPatch({ animation: 'normal' })).toEqual({ animation: 'normal' });
    expect(prefsPatch({ petPosition: { displayId: 1 } })).toBeNull();
    // 小岛窗口几何只由主进程写入；颠球最高分必须是非负整数
    expect(prefsPatch({ stageBounds: { x: 0, y: 0, width: 800, height: 600 } })).toBeNull();
    expect(prefsPatch({ juggleBest: 12 })).toEqual({ juggleBest: 12 });
    expect(prefsPatch({ juggleBest: -1 })).toBeNull();
    expect(prefsPatch({ juggleBest: 3.5 })).toBeNull();
    expect(prefsPatch({ juggleBest: '99' })).toBeNull();
    // 运动公园：点球大战 5 球一局（0–5），篮球得分非负整数
    expect(prefsPatch({ penaltyBest: 4 })).toEqual({ penaltyBest: 4 });
    expect(prefsPatch({ penaltyBest: 6 })).toBeNull();
    expect(prefsPatch({ hoopBest: 17 })).toEqual({ hoopBest: 17 });
    expect(prefsPatch({ hoopBest: -2 })).toBeNull();
    expect(prefsPatch({ hoopOneBest: 9 })).toEqual({ hoopOneBest: 9 });
    expect(prefsPatch({ hoopOneBest: 1.5 })).toBeNull();
    // M7 记忆灯：最多 7 盏，只有日期和天气；请帖日期只由主进程写入
    const lamps = [{ day: '2026-11-29', weather: 'drizzle' }];
    expect(prefsPatch({ islandLamps: lamps })).toEqual({ islandLamps: lamps });
    expect(prefsPatch({ islandLamps: Array.from({ length: 8 }, (_, i) => ({ day: `2026-11-${String(i + 10)}`, weather: 'night' })) })).toBeNull();
    expect(prefsPatch({ islandLamps: [{ day: '2026-11-29', weather: 'sunny' }] })).toBeNull();
    expect(prefsPatch({ islandLamps: [{ day: '昨天', weather: 'night' }] })).toBeNull();
    expect(prefsPatch({ islandLamps: [{ day: '2026-11-29', weather: 'night', streak: 3 }] })).toBeNull();
    expect(prefsPatch({ lastInviteDay: '2026-11-29' })).toBeNull();
    expect(prefsPatch({ animation: 'disco' })).toBeNull();
    expect(prefsPatch({ theme: 'winter' })).toEqual({ theme: 'winter' });
    expect(prefsPatch({ theme: 'default' })).toEqual({ theme: 'default' });
    expect(prefsPatch({ theme: 'neon' })).toBeNull();
    expect(prefsPatch({ briefOrder: 'original' })).toEqual({ briefOrder: 'original' });
    expect(prefsPatch({ briefOrder: 'random' })).toBeNull();
    expect(prefsPatch({ highVoteLeans: { q1: 'A', q2: 'B' } })).toEqual({ highVoteLeans: { q1: 'A', q2: 'B' } });
    expect(prefsPatch({ highVoteLeans: { q1: 'C' } })).toBeNull();
    expect(prefsPatch({ highVoteLeans: ['A'] })).toBeNull();
    expect(prefsPatch({ highVoteLeans: Object.fromEntries(Array.from({ length: 601 }, (_, i) => [`q${i}`, 'A'])) })).toBeNull();
  });
  it('决策请求 2–3 个角度（与 OpenAPI DecisionRequest 一致），sourceRef 只接受知乎链接', () => {
    const base = { question: 'q', planId: 'p', angles: [{ angleId: 'a', query: 'x' }, { angleId: 'b', query: 'y' }], depth: 'compact', sourceContext: 'panel', sourceRef: null, parentTaskId: null };
    expect(decisionRequest(base)).not.toBeNull();
    expect(decisionRequest({ ...base, angles: [{ angleId: 'a', query: 'x' }] })).toBeNull();
    expect(decisionRequest({ ...base, angles: [1, 2, 3, 4].map((i) => ({ angleId: `${i}`, query: 'x' })) })).toBeNull();
    expect(decisionRequest({ ...base, sourceRef: { url: 'https://evil.com' } })).toBeNull();
  });
  it('面板打开请求过滤未知路由，并保留随手问进入意图/会话', () => {
    expect(panelOpen({ route: 'quick-ask' })).toEqual({ route: 'quick-ask' });
    expect(panelOpen({ route: 'quick-ask', qaIntent: 'new-topic' })).toEqual({ route: 'quick-ask', qaIntent: 'new-topic' });
    expect(panelOpen({ route: 'quick-ask', qaIntent: 'resume-conversation', conversationId: 'conv_1' })).toEqual({ route: 'quick-ask', qaIntent: 'resume-conversation', conversationId: 'conv_1' });
    expect(panelOpen({ route: 'quick-ask', qaIntent: 'bogus' })).toEqual({ route: 'quick-ask' });
    expect(panelOpen({ route: 'admin' })).toBeNull();
  });
});
