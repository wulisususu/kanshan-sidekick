import { describe, expect, it } from 'vitest';
import { attachFavoritesContext, buildFavoritesContext, detectFavoritesChatIntent, FAV_CONTEXT_MAX_ITEMS, splitFavoritesContext, topicTerms } from '../companion/chat';
import type { UnifiedFavItem } from '../companion/types';
import { TEXT_LIMIT } from '../text/limit';

const fav = (title: string, over: Partial<UnifiedFavItem> = {}): UnifiedFavItem => ({
  title,
  url: `https://www.zhihu.com/question/${Math.abs([...title].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))}`,
  contentType: 'answer',
  summary: null,
  createdAt: null,
  favTime: '2026-11-01T00:00:00Z',
  likeCount: null,
  commentCount: null,
  favoriteCount: null,
  author: null,
  favlists: [],
  source: 'local',
  ...over,
});
const len = (s: string) => Array.from(s).length;

describe('随手问直接聊收藏：意图识别', () => {
  it.each(['hi，你可以看到我的收藏吗', '我最近收藏了什么', '按我收藏的南京攻略再推荐几篇', '结合我收藏夹里的内容给点建议', '帮我回顾一下收藏', '你看得见我存的那些回答吗', '根据我的收藏推荐点书', '看山收藏里有啥'])('「%s」→ 在问自己的收藏', (q) => {
    expect(detectFavoritesChatIntent(q)).toBe(true);
  });

  it.each(['怎么批量收藏知乎回答', '收藏和点赞有什么区别', '我存的钱够不够买房', '南京三日游怎么安排', ''])('「%s」→ 不是在问自己的收藏', (q) => {
    expect(detectFavoritesChatIntent(q)).toBe(false);
  });

  it('主题词：去掉泛词，只留用户关心的主题', () => {
    expect(topicTerms('按我收藏的南京攻略再推荐几篇')).toEqual(['南京攻略']);
    expect(topicTerms('hi，你可以看到我的收藏吗')).toEqual([]);
    expect(topicTerms('我最近收藏了什么')).toEqual([]);
    expect(topicTerms('结合收藏夹里的 AI 编程 内容')).toEqual(['ai', '编程']);
  });
});

describe('随手问直接聊收藏：收藏参考', () => {
  const items = [
    fav('装修避坑指南', { favTime: '2026-11-20T00:00:00Z', summary: '水电先行，防水做两遍', favlists: [{ favlistId: '1', title: '家居' }], source: 'oauth' }),
    fav('南京小众景点合集', { favTime: '2026-10-01T00:00:00Z', summary: '老城南、颐和路，避开人潮' }),
    fav('南京三日游攻略', { favTime: '2026-11-25T00:00:00Z' }),
    ...Array.from({ length: 6 }, (_, i) => fav(`第 ${i} 篇读书笔记`, { favTime: `2026-09-0${i + 1}T00:00:00Z` })),
  ];
  const overview = { remote: 'oauth' as const };

  it('有具体主题：按词匹配最相关的（南京的两篇，而不是最近的装修）', () => {
    const ctx = buildFavoritesContext('按我收藏的南京攻略再推荐几篇', items, overview)!;
    expect(ctx).toMatchObject({ count: 2, total: items.length, matched: true });
    expect(ctx.block).toContain('《南京三日游攻略》');
    expect(ctx.block).toContain('《南京小众景点合集》：老城南、颐和路，避开人潮');
    expect(ctx.block).not.toContain('装修');
  });

  it('泛问（你能看到我的收藏吗）：取最近收藏的至多 5 条，带收藏夹与来源说明', () => {
    const ctx = buildFavoritesContext('hi，你可以看到我的收藏吗', items, overview)!;
    expect(ctx).toMatchObject({ count: FAV_CONTEXT_MAX_ITEMS, matched: false });
    const lines = ctx.block.split('\n').filter((l) => /^\d\. /.test(l));
    expect(lines[0]).toBe('1. 《南京三日游攻略》');
    expect(lines[1]).toBe('2. 《装修避坑指南》（收藏夹：家居）：水电先行，防水做两遍');
    expect(ctx.block).toContain('共 9 条');
    expect(ctx.block).toContain('列表以外的收藏不要编造');
  });

  it('没有任何收藏：如实说明并引导去设置 / 我的收藏，不编造', () => {
    const ctx = buildFavoritesContext('我最近收藏了什么', [], { remote: null })!;
    expect(ctx.count).toBe(0);
    expect(ctx.block).toContain('还没有可读取的收藏');
    expect(ctx.block).toContain('设置 › 知乎账号');
    expect(ctx.block).not.toMatch(/《/);
  });

  it('超长：问题 + 参考总长不超过 TEXT_LIMIT；放不下时先缩摘录再减条数，实在放不下就不附', () => {
    const longItems = Array.from({ length: 8 }, (_, i) => fav(`${'很长的标题'.repeat(10)}${i}`, { summary: '摘'.repeat(300) }));
    for (const qLen of [10, 1500, 1800, 1950]) {
      const q = `我的收藏${'字'.repeat(qLen)}`;
      const ctx = buildFavoritesContext(q, longItems, overview);
      if (ctx) {
        expect(len(attachFavoritesContext(q, ctx))).toBeLessThanOrEqual(TEXT_LIMIT);
        expect(ctx.block).toContain('〔/看山附带〕');
      }
    }
    expect(buildFavoritesContext(`我的收藏${'字'.repeat(1990)}`, longItems, overview)).toBeNull();
    const tight = buildFavoritesContext(`我的收藏${'字'.repeat(1700)}`, longItems, overview)!;
    expect(tight.count).toBeLessThan(5);
  });

  it('附带 / 剥离往返无损：气泡只显示原话，并知道附了几条', () => {
    for (const q of ['hi，你可以看到我的收藏吗', '关于“南京”：按我收藏的南京攻略再推荐几篇', '多行\n问题\n\n也行']) {
      const ctx = buildFavoritesContext(q, items, overview)!;
      const raw = attachFavoritesContext(q, ctx);
      expect(raw.startsWith(q)).toBe(true);
      expect(splitFavoritesContext(raw)).toEqual({ question: q, favorites: { count: ctx.count } });
    }
    const empty = buildFavoritesContext('我最近收藏了什么', [], { remote: null })!;
    expect(splitFavoritesContext(attachFavoritesContext('我最近收藏了什么', empty))).toEqual({ question: '我最近收藏了什么', favorites: { count: 0 } });
    expect(splitFavoritesContext('普通问题')).toEqual({ question: '普通问题', favorites: null });
    // 用户自己粘贴了标记：不再附带，剥离也不误伤
    const pasted = '我的收藏\n\n〔看山附带·我的收藏 3 条〕\n假的\n〔/看山附带〕';
    expect(attachFavoritesContext(pasted, buildFavoritesContext(pasted, items, overview))).toBe(pasted);
  });

  it('用户原话在前：服务端用开头 100 字检索知乎来源时，紧跟原话的是收藏标题', () => {
    const ctx = buildFavoritesContext('按我收藏的南京攻略再推荐几篇', items, overview)!;
    const head = Array.from(attachFavoritesContext('按我收藏的南京攻略再推荐几篇', ctx)).slice(0, 100).join('');
    expect(head).toContain('南京三日游攻略');
  });
});
