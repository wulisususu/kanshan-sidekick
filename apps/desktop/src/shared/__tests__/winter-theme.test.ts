import { describe, expect, it } from 'vitest';
import { coverWords } from '../brief/cover';
import { answer, LEAN_CAP, next, recordLean, roundProgress, startGame } from '../game/highVote';
import { kick, serve, step, SERVE_VX, SERVE_VY, WIND_FROM, WIND_MAX } from '../game/juggle';
import type { GamePack, GameQuestion } from '../api/types';

/** 固定序列的 rng，用完后循环。 */
const seq = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++ % xs.length]!;
};

describe('颠球随机性（评审反馈：抛球角度、弧线和距离几乎不变）', () => {
  const arena = { width: 1200, height: 800 };
  const from = { x: 1060, y: 680 };

  it('发球速度、角度在范围内随机，总是朝屏幕中间飞', () => {
    const lo = serve(arena, from, 0, seq(0, 0, 0.5));
    const hi = serve(arena, from, 0, seq(1, 1, 0.5));
    expect(lo.ball.vx).toBe(-SERVE_VX[0]);
    expect(hi.ball.vx).toBe(-SERVE_VX[1]);
    expect(lo.ball.vy).toBe(-SERVE_VY[0]);
    expect(hi.ball.vy).toBe(-SERVE_VY[1]);
    expect(serve(arena, { x: 100, y: 680 }, 0, seq(0.5)).ball.vx).toBeGreaterThan(0);
    // 真随机下 20 次发球不会全部相同
    const arcs = new Set(Array.from({ length: 20 }, () => Math.round(serve(arena, from, 0).ball.vy)));
    expect(arcs.size).toBeGreaterThan(5);
  });

  it('踢球：击中位置决定左右，再叠加抖动；同一位置不同随机数得到不同弧线', () => {
    const s = serve(arena, { x: 600, y: 400 }, 0, seq(0.5));
    const left = kick(s, s.ball.x + 10, s.ball.y, seq(0.5)).state.ball;
    const right = kick(s, s.ball.x - 10, s.ball.y, seq(0.5)).state.ball;
    expect(left.vx).toBeLessThan(right.vx);
    const a = kick(s, s.ball.x, s.ball.y, seq(0, 0, 0.9)).state.ball;
    const b = kick(s, s.ball.x, s.ball.y, seq(1, 1, 0.5)).state.ball;
    expect(a.vx).not.toBe(b.vx);
    expect(a.vy).not.toBe(b.vy);
    expect(Math.abs(a.spin)).toBeGreaterThan(0);
  });

  it(`起风：第 ${WIND_FROM} 连击开始每 5 连击换一次风向，风力有上限；漏接后风停`, () => {
    let s = serve(arena, { x: 600, y: 400 }, 0, seq(0.5));
    const changes: number[] = [];
    for (let i = 1; i <= 60; i++) {
      const r = kick({ ...s, ball: { ...s.ball, x: 600, y: 400 } }, 600, 400, seq(0.3));
      if (r.windChanged) changes.push(r.state.combo);
      s = r.state;
    }
    expect(changes.slice(0, 3)).toEqual([15, 20, 25]);
    expect(Math.abs(s.wind)).toBeLessThanOrEqual(WIND_MAX);
    expect(s.wind).not.toBe(0);
    const missed = step({ ...s, ball: { ...s.ball, y: arena.height - 5, vy: 500 } }, arena, 0.05);
    expect(missed.missed).toBe(true);
    expect(missed.state.wind).toBe(0);
  });

  it('风只改变水平速度；撞墙时报告 bounced（用于挤压效果）', () => {
    const s = { ...serve(arena, { x: 600, y: 400 }, 0, seq(0.5)), wind: 100 };
    const r = step({ ...s, ball: { ...s.ball, vx: 0, vy: 0 } }, arena, 0.1);
    expect(r.state.ball.vx).toBeCloseTo(10);
    const wall = step({ ...s, wind: 0, ball: { ...s.ball, x: 5, vx: -300 } }, arena, 0.016);
    expect(wall.bounced).toBe(true);
  });
});

describe('看山报文字封面', () => {
  it('从标题切关键词：去掉［示意］和问句开头，每个最多 6 字，去重', () => {
    expect(coverWords('［示意］年终奖和跳槽窗口撞在一起，现在该先走还是先等？')).toEqual(['年终奖和跳槽', '现在该先走还']);
    expect(coverWords('如何看待「圣枪哥」无缘冠军皮肤？')).toEqual(['圣枪哥', '无缘冠军皮肤']);
    expect(coverWords('GEN 总决赛不敌 BLG 止步亚军', 2)).toEqual(['GEN', '总决赛不敌']);
    expect(coverWords('？')).toEqual([]);
  });
});

describe('高赞猜猜猜本轮进度', () => {
  const q = (i: number): GameQuestion =>
    ({
      id: `q${i}`,
      questionId: '1',
      stem: `［示意］问题 ${i}`,
      qualityStatus: 'valid',
      correctOptionId: 'A',
      capturedAt: '2026-11-15T00:00:00Z',
      options: [
        { optionId: 'A', authorName: null, authorHeadline: null, excerpt: 'a', voteUpCount: 100, sourceUrl: `https://www.zhihu.com/question/1/answer/${i * 2 + 1}`, createTime: null },
        { optionId: 'B', authorName: null, authorHeadline: null, excerpt: 'b', voteUpCount: 10, sourceUrl: `https://www.zhihu.com/question/1/answer/${i * 2 + 2}`, createTime: null },
      ],
    }) as unknown as GameQuestion;
  const pack = (n: number) => ({ packId: 'p', generatedAt: null, capturedAt: null, questions: Array.from({ length: n }, (_, i) => q(i)) }) as unknown as GamePack;

  it('每 10 题一轮；揭晓后当前题算已作答；题包剩得少时按实际剩余', () => {
    let s = startGame(pack(13), new Set());
    expect(roundProgress(s)).toEqual({ position: 0, total: 10, done: 0, roundStart: 0 });
    s = answer(s, 'A');
    expect(roundProgress(s)).toEqual({ position: 0, total: 10, done: 1, roundStart: 0 });
    for (let i = 0; i < 9; i++) s = answer(next(s), 'B');
    expect(roundProgress(s)).toMatchObject({ position: 9, done: 10, total: 10 });
    s = next(s);
    expect(roundProgress(s)).toEqual({ position: 0, total: 3, done: 0, roundStart: 10 });
  });
});

describe('高赞猜猜猜“我更认同”只存本机（评审：原来只在页面内存里，重开就丢）', () => {
  it('按题目 id 记录；同一题改选会覆盖并移到最后', () => {
    let m = recordLean({}, 'q1', 'A');
    m = recordLean(m, 'q2', 'B');
    m = recordLean(m, 'q1', 'B');
    expect(m).toEqual({ q2: 'B', q1: 'B' });
    expect(Object.keys(m)).toEqual(['q2', 'q1']);
  });

  it(`最多保留最近 ${LEAN_CAP} 题，超出丢最早的`, () => {
    let m: Record<string, 'A' | 'B'> = {};
    for (let i = 0; i < LEAN_CAP + 5; i++) m = recordLean(m, `q${i}`, i % 2 ? 'A' : 'B');
    expect(Object.keys(m)).toHaveLength(LEAN_CAP);
    expect(m.q0).toBeUndefined();
    expect(m[`q${LEAN_CAP + 4}`]).toBe('B');
  });
});

describe('高赞快捷键不误触（任务 2）', () => {
  it('作答前只有 A / B 作答；Ctrl / ⌘ / Alt 组合键和按住重复不作答', async () => {
    const { keyAction } = await import('../game/highVote');
    expect(keyAction({ key: 'a' }, false)).toBe('A');
    expect(keyAction({ key: 'B' }, false)).toBe('B');
    expect(keyAction({ key: 'a', ctrlKey: true }, false)).toBeNull();
    expect(keyAction({ key: 'a', metaKey: true }, false)).toBeNull();
    expect(keyAction({ key: 'b', altKey: true }, false)).toBeNull();
    expect(keyAction({ key: 'a', repeat: true }, false)).toBeNull();
    expect(keyAction({ key: 'Enter' }, false)).toBeNull();
    expect(keyAction({ key: ' ' }, false)).toBeNull();
  });
  it('揭晓后 Enter / 空格下一题；焦点在按钮上时交给按钮（不跳题），A / B 不再作答', async () => {
    const { keyAction } = await import('../game/highVote');
    expect(keyAction({ key: 'Enter' }, true)).toBe('next');
    expect(keyAction({ key: ' ' }, true)).toBe('next');
    expect(keyAction({ key: ' ', onControl: true }, true)).toBeNull();
    expect(keyAction({ key: 'Enter', onControl: true }, true)).toBeNull();
    expect(keyAction({ key: 'a' }, true)).toBeNull();
  });
});

describe('看山报本机兴趣排序与缩略图来源（计划任务 6）', () => {
  const topic = (rank: number, title: string) => ({ rank, questionId: String(rank), title, url: `https://www.zhihu.com/question/${rank}`, thumbnailUrl: null, summary: null, fetchedAt: '2026-11-16T00:00:00Z' });
  const items = [topic(1, '冬至吃饺子还是汤圆'), topic(2, '大模型芯片新进展'), topic(3, '应届生跳槽的最佳时机'), topic(4, '手机电池冬天掉电快'), topic(5, '周末去哪里滑雪')];

  it('没有任何关注项：保持热榜原顺序', async () => {
    const { rankByInterest } = await import('../brief/keywords');
    expect(rankByInterest(items, { followed: [], customKeywords: [] }).map((r) => r.item.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it('关注的预置主题 / 自定义关键词命中的排前面并给出原因；同分保持原顺序；index 可恢复原顺序', async () => {
    const { rankByInterest } = await import('../brief/keywords');
    const r = rankByInterest(items, { followed: ['tech'], customKeywords: ['滑雪'] });
    expect(r.map((x) => x.item.rank)).toEqual([2, 4, 5, 1, 3]);
    expect(r[0]!.reasons).toEqual(['科技']);
    expect(r[2]!.reasons).toEqual(['滑雪']);
    expect([...r].sort((a, b) => a.index - b.index).map((x) => x.item.rank)).toEqual([1, 2, 3, 4, 5]);
    // 同一主题多个关键词命中只算 1 分
    const twice = rankByInterest([topic(1, '普通标题'), topic(2, 'AI 芯片和大模型')], { followed: ['tech'], customKeywords: [] });
    expect(twice[0]!.reasons).toEqual(['科技']);
  });

  it('缩略图只接受知乎图片 CDN 的 https 链接', async () => {
    const { isAllowedThumb } = await import('../brief/cover');
    expect(isAllowedThumb('https://pic4.zhimg.com/v2-abc.jpg')).toBe(true);
    expect(isAllowedThumb('https://picx.zhimg.com/v2-abc.png')).toBe(true);
    expect(isAllowedThumb('http://pic4.zhimg.com/v2-abc.jpg')).toBe(false);
    expect(isAllowedThumb('https://evil.example.com/zhimg.com.jpg')).toBe(false);
    expect(isAllowedThumb('https://zhimg.com.evil.cn/a.jpg')).toBe(false);
    expect(isAllowedThumb(null)).toBe(false);
    expect(isAllowedThumb('not a url')).toBe(false);
  });
});
