import { describe, expect, it } from 'vitest';
import { placePanel, clampIntoWorkArea } from '../geometry/panel';
import { prepareText, checkQuestion } from '../text/limit';
import { applyTopicFilter } from '../brief/keywords';
import { MOCK_PACK, MOCK_TOPICS } from '../../../tests/fixtures/mock-fixtures';
import { answer, isPlayable, isResumable, revealedAuthor, startGame, toPrompt, currentQuestion } from '../game/highVote';
import { kick, serve, step } from '../game/juggle';
import { dilate, hit, maskFromAlpha } from '../pet/hitmap';
import { addDays, dueMemories, dueReminders, groupOf, type KanshanMemory } from '../memory';

describe('面板尺寸与小屏幕（INTERACTION_MAP 1.1）', () => {
  const pet = (wa: { x: number; y: number; width: number; height: number }) => ({ x: wa.x + wa.width - 184, y: wa.y + wa.height - 184, width: 160, height: 160 });
  it('常规屏：首选 420×640，贴在角色左侧，底边对齐', () => {
    const wa = { x: 0, y: 0, width: 1920, height: 1040 };
    const p = placePanel({ workArea: wa, pet: pet(wa) });
    expect(p.bounds.width).toBe(420);
    expect(p.bounds.height).toBe(640);
    expect(p.side).toBe('left');
    expect(p.bounds.y + p.bounds.height).toBe(pet(wa).y + 160);
  });
  it('1280×720 @125%（工作区约 1024×536）：高度收缩到工作区内，低于最小值也不越界', () => {
    const wa = { x: 0, y: 0, width: 1024, height: 536 };
    const p = placePanel({ workArea: wa, pet: pet(wa) });
    expect(p.bounds.height).toBe(512);
    expect(p.min.height).toBe(480);
    expect(p.bounds.y).toBeGreaterThanOrEqual(12);
    expect(p.bounds.y + p.bounds.height).toBeLessThanOrEqual(536 - 12);
  });
  it('工作区比最小高度还小：最小值让位于工作区', () => {
    const wa = { x: 0, y: 0, width: 800, height: 400 };
    const p = placePanel({ workArea: wa, pet: pet(wa) });
    expect(p.min.height).toBe(376);
    expect(p.bounds.height).toBe(376);
  });
  it('副屏负坐标 + 两侧都放不下时居中', () => {
    const wa = { x: -900, y: -200, width: 700, height: 900 };
    const p = placePanel({ workArea: wa, pet: { x: -650, y: 400, width: 160, height: 160 } });
    expect(p.side).toBe('center');
    expect(p.bounds.x).toBeGreaterThanOrEqual(-888);
  });
  it('拖到工作区外：吸回', () => {
    expect(clampIntoWorkArea({ x: 2000, y: -50, width: 160, height: 160 }, { x: 0, y: 0, width: 1920, height: 1040 })).toEqual({ x: 1760, y: 0, width: 160, height: 160 });
  });
});

describe('拖放文字长度（B7：不得静默截断）', () => {
  it('超过 2000 字标记 exceedsLimit 并保留原文字数', () => {
    const r = prepareText('字'.repeat(2500))!;
    expect(r.exceedsLimit).toBe(true);
    expect(r.originalLength).toBe(2500);
    expect(Array.from(r.text)).toHaveLength(2000);
  });
  it('按字符计数（emoji 不被拆开）；空白返回 null', () => {
    expect(prepareText('😀'.repeat(3))!.originalLength).toBe(3);
    expect(prepareText('  \n ')).toBeNull();
  });
  it('问题 4–2000 字（API-06）', () => {
    expect(checkQuestion('abc')).toEqual({ ok: false, reason: 'too-short' });
    expect(checkQuestion('第一份工作')).toEqual({ ok: true, question: '第一份工作' });
  });
});

describe('看山报本地关键词（B10）', () => {
  it('预置主题只按关键词匹配，不依赖分类字段', () => {
    const career = applyTopicFilter(MOCK_TOPICS, { active: 'career', customKeywords: [] });
    expect(career.length).toBeGreaterThan(0);
    expect(career.every((t) => /工作|大厂|创业|应届|公司/.test(t.title + (t.summary ?? '')))).toBe(true);
  });
  it('自定义关键词让命中的条目稳定上浮', () => {
    const out = applyTopicFilter(MOCK_TOPICS, { active: null, customKeywords: ['猫'] });
    expect(out[0].title).toContain('猫');
    expect(out).toHaveLength(MOCK_TOPICS.length);
  });
});

describe('高赞猜猜猜（API-05）', () => {
  it('Mock 题包全部满足同题、3 倍、≥20 规则', () => {
    expect(MOCK_PACK.questions.every(isPlayable)).toBe(true);
  });
  it('作答前的视图对象不含赞同数、正确答案、答主身份简介和回答日期', () => {
    const s = startGame(MOCK_PACK, new Set());
    const q = currentQuestion(s)!;
    const json = JSON.stringify(toPrompt(q));
    expect(json).not.toMatch(/voteUpCount|correctOptionId|sourceUrl|authorHeadline|createTime/);
    for (const o of q.options) if (o.authorHeadline) expect(json).not.toContain(o.authorHeadline);
  });
  it('揭晓后才能拿到两位答主的身份简介和回答日期', () => {
    const s0 = startGame(MOCK_PACK, new Set());
    const q = currentQuestion(s0)!;
    const s1 = answer(s0, 'A');
    for (const id of ['A', 'B'] as const) {
      const o = q.options.find((x) => x.optionId === id)!;
      expect(revealedAuthor(s1.reveal!, id)).toEqual({ headline: o.authorHeadline?.trim() || null, createTime: o.createTime });
    }
  });
  it('作答前的摘录里知乎表情码换成表情', () => {
    const q0 = MOCK_PACK.questions[0]!;
    const q = { ...q0, options: [{ ...q0.options[0], excerpt: '我也是这么过来的[抱抱][赞]' }, q0.options[1]] } as typeof q0;
    expect(toPrompt(q).options[0].excerpt).toBe('我也是这么过来的🤗👍');
  });
  it('不合格的题被跳过并计数', () => {
    const bad = { ...MOCK_PACK.questions[0], id: 'bad', options: [MOCK_PACK.questions[0].options[0], { ...MOCK_PACK.questions[0].options[1], sourceUrl: 'https://www.zhihu.com/question/1/answer/2' }] } as typeof MOCK_PACK.questions[0];
    const s = startGame({ ...MOCK_PACK, questions: [bad, ...MOCK_PACK.questions] }, new Set());
    expect(s.skipped).toBe(1);
  });
  it('答对累计连对，答错清零', () => {
    let s = startGame(MOCK_PACK, new Set());
    const q = currentQuestion(s)!;
    s = answer(s, q.correctOptionId);
    expect(s.streak).toBe(1);
    expect(s.reveal?.isCorrect).toBe(true);
  });
  it('只有已答且未结束的对局才提供继续上次挑战', () => {
    const fresh = startGame(MOCK_PACK, new Set());
    expect(isResumable(fresh)).toBe(false);
    const one = answer(fresh, currentQuestion(fresh)!.correctOptionId);
    expect(isResumable(one)).toBe(true);
    expect(isResumable({ ...one, index: one.queue.length })).toBe(false);
    expect(isResumable(null)).toBe(false);
  });
});

describe('颠球物理', () => {
  const arena = { width: 800, height: 600 };
  it('点到球（外扩 12px）踢起并加连击；每 10 连击一个里程碑', () => {
    let s = serve(arena, { x: 400, y: 300 }, 0);
    let milestone: number | null = null;
    for (let i = 0; i < 10; i++) {
      const r = kick(s, s.ball.x + s.ball.r + 10, s.ball.y);
      expect(r.hit).toBe(true);
      s = r.state;
      milestone = r.milestone ?? milestone;
    }
    expect(s.combo).toBe(10);
    expect(milestone).toBe(10);
  });
  it('落到底边算失误，连击清零', () => {
    let s = { ...serve(arena, { x: 400, y: 580 }, 5), combo: 7 };
    s = { ...s, ball: { ...s.ball, vy: 500 } };
    const r = step(s, arena, 0.1);
    expect(r.missed).toBe(true);
    expect(r.state.combo).toBe(0);
  });
});

describe('Alpha 命中图', () => {
  it('阈值 0.5 + 外扩 8px', () => {
    const w = 40;
    const rgba = new Uint8ClampedArray(w * w * 4);
    rgba[(20 * w + 20) * 4 + 3] = 200;
    rgba[(5 * w + 5) * 4 + 3] = 100; // 低于阈值
    const m = dilate(maskFromAlpha(rgba, w, w));
    expect(hit(m, 28, 20)).toBe(true);
    expect(hit(m, 29, 20)).toBe(false);
    expect(hit(m, 5, 5)).toBe(false);
  });
});

describe('看山记得分组与提醒', () => {
  const m = (over: Partial<KanshanMemory>): KanshanMemory => ({ memoryId: 'm', topic: 't', choice: '', concerns: '', nextStep: '', revisitAt: '2026-11-14', status: 'active', sourceTaskId: null, createdAt: '', updatedAt: '', lastRemindedOn: null, ...over });
  it('到期 / 之后 / 不提醒', () => {
    expect(groupOf(m({}), '2026-11-14')).toBe('due');
    expect(groupOf(m({ revisitAt: '2026-11-20' }), '2026-11-14')).toBe('upcoming');
    expect(groupOf(m({ status: 'muted' }), '2026-11-14')).toBe('muted');
  });
  it('同一条一天最多提醒一次', () => {
    expect(dueReminders([m({ lastRemindedOn: '2026-11-14' })], '2026-11-14')).toHaveLength(0);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('到期未处理与今天尚未提醒分开：前者含已提醒今天，后者不含', () => {
    const reminded = m({ lastRemindedOn: '2026-11-14' });
    const fresh = m({ memoryId: 'm2', lastRemindedOn: null });
    expect(dueMemories([reminded, fresh], '2026-11-14').map((x) => x.memoryId)).toEqual(['m', 'm2']);
    expect(dueReminders([reminded, fresh], '2026-11-14').map((x) => x.memoryId)).toEqual(['m2']);
  });
});
