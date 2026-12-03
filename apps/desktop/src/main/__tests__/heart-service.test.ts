/**
 * 心事剧场数据（主进程）：危机前置拦截不调任何接口；复用 plan → decide(compact) 的证据链路，
 * 挑第一人称、不沉重的回答，拿到证据就取消分析；超时 / 额度 / 结果不足时降级并说明。补充句不进随手问（不调 ask）。
 */
import { describe, expect, it, vi } from 'vitest';
import type { ApiResult, TaskSnapshot, ZhihuEvidence } from '../../shared/api/types';
import type { ApiClient } from '../api/client';
import { heartStories, pickStories } from '../heart';

const meta = { requestId: 'r', dataMode: 'live' as const, servedAt: '2026-11-29T12:00:00Z' };
const ok = <T,>(data: T): ApiResult<T> => ({ ok: true, data, meta });

function ev(i: number, over: Partial<ZhihuEvidence> = {}): ZhihuEvidence {
  return {
    evidenceId: `e${i}`, sourceType: 'answer', questionId: `${100 + i}`, answerId: `a${i}`, questionTitle: `问题 ${i}`, url: `https://www.zhihu.com/question/${100 + i}/answer/${i}`,
    excerpt: `那一年我每天加班到很晚，回家路上总是一个人走过那座桥，看着河水发呆，第 ${i} 个冬天才慢慢缓过来。`,
    authorName: `知友${i}`, authorHeadline: null, authorBadgeText: null, voteUpCount: 100 * i, commentCount: 3,
    featuredComments: [{ authorName: null, content: '抱抱你', likeCount: 3 }], authorityLevel: null, createTime: null, editTime: null, capturedAt: '2026-11-29T12:00:00Z',
    ...over,
  };
}

function fakeClient(mode: 'mock' | 'http', snaps: Partial<TaskSnapshot>[] = []) {
  let n = 0;
  const c = {
    mode,
    plan: vi.fn(async () => ok({ planId: 'p1', question: 'q', angles: [{ angleId: 'a', query: 'q' }], expiresAt: '2026-11-30T00:00:00Z' })),
    decide: vi.fn(async () => ok({ taskId: 't1', status: 'submitting' as const, createdAt: '2026-11-29T12:00:00Z' })),
    getTask: vi.fn(async () => ok({ taskId: 't1', kind: 'decision', status: 'running', stage: 'search', evidence: [], ...snaps[Math.min(n++, snaps.length - 1)] } as TaskSnapshot)),
    cancel: vi.fn(async () => ok({ taskId: 't1', status: 'cancelled' as const, updatedAt: '' })),
    ask: vi.fn(),
  };
  return c as unknown as ApiClient & typeof c;
}

const deps = (client: ApiClient, t0 = 0) => {
  let t = t0;
  return { client, now: () => t, sleep: async (ms: number) => { t += ms; }, timeoutMs: 10_000, pollMs: 1_000 };
};

describe('心事剧场数据', () => {
  it('补充句命中危机表达：直接返回 crisis，不调任何接口', async () => {
    for (const mode of ['mock', 'http'] as const) {
      const c = fakeClient(mode);
      expect(await heartStories('tired', '我不想活了', deps(c))).toEqual({ ok: false, reason: 'crisis' });
      expect(c.plan).not.toHaveBeenCalled();
      expect(c.decide).not.toHaveBeenCalled();
      expect(c.ask).not.toHaveBeenCalled();
    }
  });
  it('不认识的心情：拒绝', async () => {
    const r = await heartStories('happy-ish', '', deps(fakeClient('mock')));
    expect(r.ok).toBe(false);
  });
  it('拒绝返回测试数据的客户端', async () => {
    const c = fakeClient('mock');
    const r = await heartStories('down', '考研又没过', deps(c));
    expect(r).toMatchObject({ ok: false, reason: 'error' });
    expect(c.plan).not.toHaveBeenCalled();
  });
  it('Live：plan → decide(compact)，补充句只进这一次检索问题，不走随手问；够了就取消分析', async () => {
    const c = fakeClient('http', [{ evidence: [ev(1)] }, { evidence: [ev(1), ev(2), ev(3), ev(4)] }]);
    const r = await heartStories('tired', '最近总加班', deps(c));
    expect(r.ok && r.source).toBe('live');
    expect(r.ok && r.stories.map((s) => s.id)).toEqual(['e4', 'e3', 'e2']);
    const planReq = (c.plan.mock.calls[0] as unknown as [{ question: string }])[0];
    expect(planReq.question).toContain('最近总加班');
    expect((c.decide.mock.calls[0] as unknown as [{ depth: string }])[0].depth).toBe('compact');
    expect(c.ask).not.toHaveBeenCalled();
    expect(c.cancel).toHaveBeenCalledWith('t1');
    const s = r.ok ? r.stories[0] : null;
    expect(s?.questionUrl).toBe('https://www.zhihu.com/question/104');
    expect(s?.comment?.content).toBe('抱抱你');
  });
  it('过滤沉重 / 非第一人称 / 同一作者重复的回答', () => {
    const list = pickStories([
      ev(1, { excerpt: '他确诊以后我每天都在医院陪着，那段时间我整个人都垮了，什么都不想做。' }),
      ev(2, { excerpt: '建议大家多运动、早睡早起，保持积极心态，这样生活就会越来越好的。' }),
      ev(3),
      ev(4, { authorName: '知友3' }),
      ev(5, { sourceType: 'article' }),
    ]);
    expect(list.map((s) => s.id)).toEqual(['e4']);
  });
  it('带上知乎认证头衔；摘录和评论里的方括号表情码换成表情', () => {
    const [s] = pickStories([
      ev(1, {
        authorBadgeText: ' 优秀答主 ',
        excerpt: '那一年我每天加班到很晚[捂脸]，回家路上总是一个人走过那座桥，看着河水发呆，第二个冬天才慢慢缓过来[红心]。',
        featuredComments: [{ authorName: '路人', content: '抱抱你[抱抱][抱抱][抱抱]', likeCount: 9 }],
      }),
    ]);
    expect(s?.authorBadgeText).toBe('优秀答主');
    expect(s?.excerpt).toContain('加班到很晚🤦');
    expect(s?.excerpt).not.toMatch(/\[(捂脸|红心)\]/);
    expect(s?.comment?.content).toBe('抱抱你🤗🤗');
    expect(pickStories([ev(2)])[0]?.authorBadgeText).toBeNull();
  });
  it('回答里写过后续：excerpt 只放经历，后续单独放在 followup（第 2 幕不剧透）', () => {
    const [s] = pickStories([ev(1, { excerpt: '那一年我每天加班到很晚，回家路上总是一个人走过那座桥，看着河水发呆。更新：现在换了工作，每天能看到晚霞了。' })]);
    expect(s?.excerpt).toBe('那一年我每天加班到很晚，回家路上总是一个人走过那座桥，看着河水发呆。');
    expect(s?.followup).toBe('更新：现在换了工作，每天能看到晚霞了。');
  });
  it('超时：返回可重试的错误；分析还在跑就取消', async () => {
    const c = fakeClient('http', [{ evidence: [] }]);
    const r = await heartStories('torn', '', deps(c));
    expect(r).toMatchObject({ ok: false, reason: 'error', retryable: true, message: expect.stringContaining('找得有点久') });
    expect(c.cancel).toHaveBeenCalled();
  });
  it('检索完成但没有合适的结果时返回空列表', async () => {
    const c = fakeClient('http', [{ status: 'succeeded', evidence: [] }]);
    const r = await heartStories('calm', '', deps(c));
    expect(r).toMatchObject({ ok: true, stories: [] });
    expect(c.cancel).not.toHaveBeenCalled();
  });
  it('额度用完：不卡死，明确告知', async () => {
    const c = fakeClient('http');
    c.plan.mockResolvedValueOnce({ ok: false, error: { code: 'QUOTA_EXHAUSTED', message: 'x', retryable: false }, status: 429 } as never);
    const r = await heartStories('calm', '', deps(c));
    expect(r).toMatchObject({ ok: false, reason: 'error', retryable: false, message: expect.stringContaining('额度用完') });
    expect(c.decide).not.toHaveBeenCalled();
  });
  it('只找到 1 条符合条件的回答时只返回这一条', async () => {
    const c = fakeClient('http', [{ status: 'succeeded', evidence: [ev(1)] }]);
    const r = await heartStories('breathe', '', deps(c));
    expect(r.ok && r.stories.map((s) => s.id)).toEqual(['e1']);
    expect(c.cancel).not.toHaveBeenCalled();
  });
});
