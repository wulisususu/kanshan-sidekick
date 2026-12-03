import { describe, expect, it } from 'vitest';
import { favKey, inferContentType, mergeFavItems, normalizeFavUrl } from '../companion/favorites';
import { filterDiscoverItems, pickRecallCards, planNudge, seedQueries, templateOpener } from '../companion/pick';
import {
  DISMISS_STOP_STREAK,
  emptyState,
  gate,
  inQuietHours,
  MIN_GAP_MS,
  nextTriggerAt,
  planWindows,
  recordFeedback,
  recordSent,
  refreshPlan,
  sanitizeState,
  type GateInput,
} from '../companion/schedule';
import { absorb, markNotified, sanitizeSnapshot, updateCandidates } from '../companion/snapshot';
import { DEFAULT_COMPANION, type UnifiedFavItem } from '../companion/types';

const H = 3600_000;
const at = (h: number, m = 0) => new Date(2026, 11, 3, h, m).getTime();
/** 可复现的伪随机数（线性同余）。 */
const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const fav = (over: Partial<UnifiedFavItem> = {}): UnifiedFavItem => ({
  title: '南京三日游攻略',
  url: 'https://www.zhihu.com/question/1/answer/2',
  contentType: 'answer',
  summary: null,
  createdAt: null,
  favTime: '2026-11-01T00:00:00Z',
  likeCount: 100,
  commentCount: 10,
  favoriteCount: null,
  author: null,
  favlists: [],
  source: 'oauth',
  ...over,
});

describe('收藏 URL 规范化与三轨合并', () => {
  it('统一主机、去掉 query / hash / 末尾斜杠；非知乎链接为 null', () => {
    expect(normalizeFavUrl('https://zhihu.com/question/1/answer/2/?utm_source=x#c')).toBe('https://www.zhihu.com/question/1/answer/2');
    expect(normalizeFavUrl('https://ZHUANLAN.zhihu.com/p/9/')).toBe('https://zhuanlan.zhihu.com/p/9');
    expect(normalizeFavUrl('http://www.zhihu.com/question/1')).toBeNull();
    expect(normalizeFavUrl('https://evil.com/zhihu.com')).toBeNull();
    expect(favKey({ url: '', title: '  南京  小众 ' })).toBe('topic:南京 小众');
    expect(['https://www.zhihu.com/question/1/answer/2', 'https://zhuanlan.zhihu.com/p/3', 'https://zhihu.com/question/4?x', 'https://www.zhihu.com/people/a'].map(inferContentType)).toEqual(['answer', 'article', 'question', 'unknown']);
  });

  it('同一规范化 URL 保留信息更完整的一条，收藏夹标签取并集，本地 id 保留', () => {
    const remote = fav({ summary: '摘要', favlists: [{ favlistId: '1', title: '旅行' }] });
    const local = fav({ url: 'https://zhihu.com/question/1/answer/2?x=1', source: 'local', localId: 'lf_1', savedAt: '2026-12-01T00:00:00Z', likeCount: null, commentCount: null, favlists: [{ favlistId: null, title: '本地' }] });
    const merged = mergeFavItems([local], [remote]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ source: 'oauth', summary: '摘要', localId: 'lf_1', likeCount: 100 });
    expect(merged[0].favlists.map((f) => f.title)).toEqual(['旅行', '本地']);
  });
});

describe('勿扰时段与每日随机时间窗', () => {
  it('跨午夜 23→8：23 点到次日 8 点前都是勿扰；相等表示不设勿扰', () => {
    expect([23, 0, 3, 7].every((h) => inQuietHours(h, 23, 8))).toBe(true);
    expect([8, 12, 22].some((h) => inQuietHours(h, 23, 8))).toBe(false);
    expect(inQuietHours(13, 12, 14)).toBe(true);
    expect(inQuietHours(14, 12, 14)).toBe(false);
    expect(inQuietHours(3, 5, 5)).toBe(false);
  });

  it('随机窗口：全部落在非勿扰时段、彼此至少隔 2.5 小时、不早于现在', () => {
    for (let seed = 1; seed < 200; seed++) {
      const ws = planWindows({ now: at(0, 10), count: 3, quietStartHour: 23, quietEndHour: 8, rng: seeded(seed) });
      expect(ws).toHaveLength(3);
      for (const w of ws) expect(inQuietHours(new Date(w).getHours(), 23, 8)).toBe(false);
      for (let i = 1; i < ws.length; i++) expect(ws[i] - ws[i - 1]).toBeGreaterThanOrEqual(MIN_GAP_MS);
    }
    const late = planWindows({ now: at(21), count: 3, quietStartHour: 23, quietEndHour: 8, rng: seeded(3) });
    // 只剩 2 小时：放不下 3 个，只排 1 个
    expect(late).toHaveLength(1);
    expect(late[0]).toBeGreaterThanOrEqual(at(21));
    expect(planWindows({ now: at(23, 30), count: 2, quietStartHour: 23, quietEndHour: 8, rng: seeded(1) })).toEqual([]);
  });

  it('跨天清零次数与退避；同一天改上限只重排剩下的', () => {
    const p = { ...DEFAULT_COMPANION, dailyLimit: 2 as const };
    let s = refreshPlan(emptyState(), at(9), p, seeded(7));
    expect(s.windows).toHaveLength(2);
    s = recordSent({ ...s, windows: [at(9)] , dismissStreak: 1 }, at(9, 30), 'k');
    expect(s.sentToday).toBe(1);
    const changed = refreshPlan(s, at(10), { ...p, dailyLimit: 3 }, seeded(7));
    expect(changed.sentToday).toBe(1);
    expect(changed.windows.length).toBeLessThanOrEqual(2);
    for (const w of changed.windows) expect(w).toBeGreaterThanOrEqual(at(9, 30) + MIN_GAP_MS);
    const tomorrow = refreshPlan(changed, at(9) + 24 * H, p, seeded(7));
    expect(tomorrow).toMatchObject({ sentToday: 0, dismissStreak: 0 });
  });
});

describe('门控：只在轻度空闲、不打扰的时候搭话', () => {
  const base = (over: Partial<GateInput> = {}): GateInput => ({
    now: at(15),
    prefs: DEFAULT_COMPANION,
    reminderBubbles: true,
    busyUi: false,
    taskRunning: false,
    serviceDown: false,
    idleSec: 5 * 60,
    state: { ...emptyState('2026-12-03'), windows: [at(14)] },
    ...over,
  });

  it('全部满足才放行', () => expect(gate(base())).toEqual({ ok: true }));

  it.each<[string, Partial<GateInput>, string]>([
    ['总开关关闭', { prefs: { ...DEFAULT_COMPANION, enabled: false } }, 'disabled'],
    ['提醒气泡关闭', { reminderBubbles: false }, 'disabled'],
    ['每日 0 次', { prefs: { ...DEFAULT_COMPANION, dailyLimit: 0 } }, 'disabled'],
    ['勿扰时段', { now: at(23, 30), state: { ...emptyState(), windows: [at(14)] } }, 'quiet'],
    ['今天次数用完', { state: { ...emptyState(), windows: [at(14)], sentToday: 2 } }, 'limit'],
    ['还没到时间窗', { state: { ...emptyState(), windows: [at(16)] } }, 'not-yet'],
    ['距上次不足 2.5 小时', { state: { ...emptyState(), windows: [at(14)], lastSentAt: at(13) } }, 'not-yet'],
    ['面板 / 游戏 / 小岛在前台', { busyUi: true }, 'busy'],
    ['有进行中的 AI 任务', { taskRunning: true }, 'task'],
    ['服务离线', { serviceDown: true }, 'offline'],
    ['用户正在打字', { idleSec: 30 }, 'active'],
    ['人离开很久了', { idleSec: 46 * 60 }, 'away'],
    ['连续两次先不用', { state: { ...emptyState(), windows: [at(14)], dismissStreak: DISMISS_STOP_STREAK } }, 'stopped'],
  ])('%s → 不搭话', (_name, over, reason) => {
    expect(gate(base(over))).toEqual({ ok: false, reason });
  });

  it('空闲门槛按偏好：10 分钟门槛下 5 分钟空闲不够', () => {
    expect(gate(base({ prefs: { ...DEFAULT_COMPANION, idleMinutes: 10 } }))).toEqual({ ok: false, reason: 'active' });
  });

  it('连续两次「先不用」当天收手；点「聊聊这个」清零', () => {
    let s = emptyState();
    s = recordFeedback(recordFeedback(s, 'later'), 'later');
    expect(s.dismissStreak).toBe(2);
    expect(recordFeedback(s, 'chat').dismissStreak).toBe(0);
    expect(recordFeedback(s, 'expired').dismissStreak).toBe(2);
  });

  it('nextTriggerAt 取时间窗与最小间隔中较晚的；坏的持久化数据当空状态', () => {
    expect(nextTriggerAt({ ...emptyState(), windows: [at(14)], lastSentAt: at(13) })).toBe(at(13) + MIN_GAP_MS);
    expect(nextTriggerAt(emptyState())).toBeNull();
    expect(sanitizeState({ windows: ['x', 5], sentToday: -3, recommended: { a: 'b', c: 1 } })).toMatchObject({ windows: [5], sentToday: 0, recommended: { c: 1 } });
  });
});

describe('收藏快照：真实增量才算新动态', () => {
  it('评论 +3 或赞同 +20 才提醒；计数缺失不比较；72 小时内不重复', () => {
    const t0 = at(9);
    let s = absorb({}, [fav(), fav({ url: 'https://www.zhihu.com/question/9', title: '无计数', likeCount: null, commentCount: null })], t0);
    expect(updateCandidates(s, t0)).toEqual([]);
    s = absorb(s, [fav({ commentCount: 12 })], t0 + H);
    expect(updateCandidates(s, t0 + H)).toEqual([]);
    // 慢慢涨也会累计到阈值（基线是第一次见到时的 10）
    s = absorb(s, [fav({ commentCount: 22, likeCount: 105 })], t0 + 2 * H);
    const [c] = updateCandidates(s, t0 + 2 * H);
    expect(c).toMatchObject({ deltaComments: 12, deltaLikes: 5, title: '南京三日游攻略' });
    s = markNotified(s, c.key, t0 + 2 * H);
    s = absorb(s, [fav({ commentCount: 40 })], t0 + 10 * H);
    expect(updateCandidates(s, t0 + 10 * H)).toEqual([]);
    expect(updateCandidates(s, t0 + 75 * H)[0]).toMatchObject({ deltaComments: 18 });
  });

  it('只有赞同涨 20 也算；计数变小时基线跟着降', () => {
    let s = absorb({}, [fav({ likeCount: 50 })], 0);
    s = absorb(s, [fav({ likeCount: 30 })], 1);
    s = absorb(s, [fav({ likeCount: 51 })], 2);
    expect(updateCandidates(s, 3)[0]).toMatchObject({ deltaLikes: 21, deltaComments: 0 });
  });

  it('快照只留 200 条、摘要不超过 180 字；坏数据被丢弃', () => {
    const many = Array.from({ length: 230 }, (_, i) => fav({ url: `https://www.zhihu.com/question/${i}`, summary: '字'.repeat(400) }));
    const s = absorb({}, many, 1);
    expect(Object.keys(s)).toHaveLength(200);
    expect(Array.from(Object.values(s)[0].summary ?? '').length).toBeLessThanOrEqual(180);
    expect(sanitizeSnapshot({ a: null, b: { title: 1 }, c: { title: 'ok', url: 'https://www.zhihu.com/q', likeCount: -1 } })).toEqual({
      c: expect.objectContaining({ title: 'ok', likeCount: null }),
    });
  });
});

describe('选材与文案', () => {
  const snap = absorb(
    {},
    [
      fav({ title: '装修避坑指南', url: 'https://www.zhihu.com/question/3', favTime: '2026-11-20T00:00:00Z' }),
      fav({ title: '南京小众景点', url: 'https://www.zhihu.com/question/4', favTime: '2026-12-02T00:00:00Z' }),
    ],
    at(8),
  );

  it('有新动态时优先提醒新动态；关闭监控时改为相似延伸', () => {
    const updates = [{ key: 'k', url: 'https://www.zhihu.com/question/3', title: '装修避坑指南', summary: null, favlistTitle: null, source: 'oauth' as const, deltaComments: 12, deltaLikes: 0 }];
    expect(planNudge({ snapshot: snap, updates, prefs: DEFAULT_COMPANION, now: at(15), recommended: {}, rng: seeded(1) })?.kind).toBe('update');
    expect(planNudge({ snapshot: snap, updates, prefs: { ...DEFAULT_COMPANION, monitorUpdates: false }, now: at(15), recommended: {}, rng: seeded(1) })?.kind).toBe('similar');
  });

  it('兴趣词优先；7 天内聊过的不再当种子；关闭推荐只做回顾', () => {
    const p = { ...DEFAULT_COMPANION, focusKeywords: ['南京'] };
    const plan = planNudge({ snapshot: snap, updates: [], prefs: p, now: at(15), recommended: {}, rng: seeded(2) });
    expect(plan).toMatchObject({ kind: 'similar', keyword: '南京', entry: { title: '南京小众景点' } });
    const cooled = planNudge({ snapshot: snap, updates: [], prefs: p, now: at(15), recommended: { 'https://www.zhihu.com/question/4': at(10) }, rng: seeded(2) });
    expect(cooled).toMatchObject({ entry: { title: '装修避坑指南' } });
    expect(planNudge({ snapshot: snap, updates: [], prefs: { ...p, recommendSimilar: false }, now: at(15), recommended: {}, rng: seeded(2) })?.kind).toBe('recall');
    expect(planNudge({ snapshot: {}, updates: [], prefs: p, now: at(15), recommended: {}, rng: seeded(2) })).toBeNull();
  });

  it('回忆卡片：「换一批」轮换，有真实增长的标上 delta', () => {
    const grown = absorb(snap, [fav({ title: '装修避坑指南', url: 'https://www.zhihu.com/question/3', commentCount: 20 })], at(9));
    const first = pickRecallCards(grown, { keywords: [], offset: 0 });
    expect(first[0]).toMatchObject({ title: '装修避坑指南', delta: { comments: 10 } });
    expect(first[0].prompt).toContain('多了 10 条评论');
    const next = pickRecallCards(grown, { keywords: [], offset: 1, limit: 1 });
    expect(next[0].title).toBe('南京小众景点');
  });

  it('检索词：兴趣词在前、去掉问句尾巴与标点；开场白不超过 46 字、新动态只说真实数字', () => {
    expect(seedQueries({ title: '如何规划南京三日游？' }, ['小众'])).toEqual(['小众 规划南京三日游']);
    const opener = templateOpener({ kind: 'update', title: '这是一个特别特别长的收藏标题用来测试截断', delta: { comments: 12, likes: 0 } }, seeded(1));
    expect(opener).toContain('多了 12 条新评论');
    expect(Array.from(opener).length).toBeLessThanOrEqual(46);
    for (let i = 0; i < 20; i++) {
      for (const kind of ['similar', 'recall'] as const) {
        expect(Array.from(templateOpener({ kind, title: '这是一个特别特别长的收藏标题用来测试截断', found: 2, keyword: '南京' }, seeded(i))).length).toBeLessThanOrEqual(46);
      }
    }
  });

  it('延伸内容排除已收藏 / 重复链接，最多 3 条', () => {
    const item = (url: string) => ({ title: 't', url, authorName: null, voteUpCount: null, excerpt: null });
    const out = filterDiscoverItems(
      [item('https://www.zhihu.com/question/3'), item('https://zhihu.com/question/5?x'), item('https://www.zhihu.com/question/5'), item('https://www.zhihu.com/question/6'), item('https://www.zhihu.com/question/7'), item('https://www.zhihu.com/question/8')],
      new Set(['https://www.zhihu.com/question/3']),
      normalizeFavUrl,
    );
    expect(out.map((i) => i.url)).toEqual(['https://zhihu.com/question/5?x', 'https://www.zhihu.com/question/6', 'https://www.zhihu.com/question/7']);
  });
});
