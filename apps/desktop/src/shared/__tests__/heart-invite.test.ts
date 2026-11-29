/**
 * 桌宠请帖频控与「过几天问问我」闭环（V5.0 模块 3）。
 */
import { describe, expect, it } from 'vitest';
import { heartMemoryDraft, inviteDue, isHeartMemory, MEMORY_ORIGIN_LABEL, memoryOrigin, revisitPatch } from '../heart';

const at = (h: number, m = 0, d = 29) => new Date(2026, 10, d, h, m);
const base = { lastInviteDay: null, reminderBubbles: true, idle: true, stageOpen: false };

describe('晚间请帖', () => {
  it('19:00 以后、桌宠空闲才递；每天最多一次', () => {
    expect(inviteDue({ ...base, now: at(18, 59) })).toBe(false);
    expect(inviteDue({ ...base, now: at(19) })).toBe(true);
    expect(inviteDue({ ...base, now: at(23, 30) })).toBe(true);
    expect(inviteDue({ ...base, now: at(21), lastInviteDay: '2026-11-29' })).toBe(false);
    expect(inviteDue({ ...base, now: at(21, 0, 30), lastInviteDay: '2026-11-29' })).toBe(true);
  });
  it('关了提醒气泡、用户在忙、小岛已经开着：都不递', () => {
    expect(inviteDue({ ...base, now: at(20), reminderBubbles: false })).toBe(false);
    expect(inviteDue({ ...base, now: at(20), idle: false })).toBe(false);
    expect(inviteDue({ ...base, now: at(20), stageOpen: true })).toBe(false);
  });
});

describe('写给自己 → 看山记得', () => {
  it('原话一字不改；过几天问问我写进 revisitAt', () => {
    const text = '今天也算熬过来了,明天再说吧';
    const d = heartMemoryDraft({ mood: 'tired', text, revisitDays: 3, like: { name: '匿名知友', question: '累的时候怎么办？' } }, '2026-11-29');
    expect(d.choice).toBe(text);
    expect(d.topic).toBe('心事剧场 · 累了的一晚');
    expect(d.revisitAt).toBe('2026-12-02');
    expect(d.concerns).toContain('匿名知友');
    expect(isHeartMemory({ topic: d.topic })).toBe(true);
    expect(heartMemoryDraft({ mood: 'calm', text: 'x', revisitDays: 0, like: null }, '2026-11-29').revisitAt).toBeNull();
    expect(isHeartMemory({ topic: '要不要换工作' })).toBe(false);
  });
  it('到期回访的三个轻回应：好多了静音、还那样再约 3 天、别提了删除', () => {
    expect(revisitPatch('better', '2026-12-02')).toEqual({ status: 'muted' });
    expect(revisitPatch('same', '2026-12-02')).toEqual({ revisitAt: '2026-12-05' });
    expect(revisitPatch('forget', '2026-12-02')).toBe('remove');
  });
});

describe('看山记得：标出记忆从哪里来', () => {
  it('帮我拿主意 / 同路人小屋 / 自己记的', () => {
    expect(memoryOrigin({ topic: '要不要换工作', sourceTaskId: 'tsk_1' })).toBe('decision');
    expect(memoryOrigin({ topic: '心事剧场 · 累了的一晚', sourceTaskId: null })).toBe('heart');
    expect(memoryOrigin({ topic: '周末去爬山', sourceTaskId: null })).toBe('manual');
    expect(MEMORY_ORIGIN_LABEL.heart).toBe('来自同路人小屋');
    expect(MEMORY_ORIGIN_LABEL.manual).toBeNull();
  });
});
