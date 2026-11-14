import { describe, expect, it } from 'vitest';
import { computeAnimation, pickBubble, type AnimationInput, type Bubble } from '../pet/animation';

const input = (over: Partial<AnimationInput> = {}): AnimationInput => ({
  now: 1_000_000,
  hour: 14,
  service: 'available',
  tasks: { working: false, reconnecting: false, unknownResult: false },
  oneShot: null,
  dragging: false,
  gameActive: false,
  lastInteractionAt: 1_000_000,
  wanderEnabled: true,
  mode: 'normal',
  hidden: false,
  ...over,
});

describe('动画状态机（V1.2 第 10 章优先级）', () => {
  it('空闲时待机', () => expect(computeAnimation(input()).action).toBe('idle'));
  it('有任务时 working', () => expect(computeAnimation(input({ tasks: { working: true, reconnecting: false, unknownResult: false } })).action).toBe('working'));
  it('第 1 级：额度耗尽在任务进行中也显示 sleepy（只影响显示）', () => {
    const out = computeAnimation(input({ service: 'quota_exhausted', tasks: { working: true, reconnecting: false, unknownResult: false } }));
    expect(out).toMatchObject({ action: 'sleepy', level: 1 });
  });
  it('降级到通用模型不触发第 1 级', () => expect(computeAnimation(input({ service: 'degraded' })).action).toBe('idle'));
  it('庆祝不打断 working', () => {
    const out = computeAnimation(input({ tasks: { working: true, reconnecting: false, unknownResult: false }, oneShot: { kind: 'celebrate', until: 2_000_000, fromInteraction: false } }));
    expect(out.action).toBe('working');
  });
  it('用户唤醒的问候优先于 working', () => {
    const out = computeAnimation(input({ tasks: { working: true, reconnecting: false, unknownResult: false }, oneShot: { kind: 'greeting', until: 2_000_000, fromInteraction: true } }));
    expect(out).toMatchObject({ action: 'greeting', level: 2 });
  });
  it('闲置 3 分钟后晃悠最长 20 秒，15 分钟后瞌睡', () => {
    const t0 = 1_000_000;
    expect(computeAnimation(input({ now: t0 + 181_000 })).action).toBe('wander');
    expect(computeAnimation(input({ now: t0 + 201_000 })).action).toBe('idle');
    expect(computeAnimation(input({ now: t0 + 15 * 60_000 })).action).toBe('sleepy');
  });
  it('23:00 后闲置 5 分钟瞌睡', () => expect(computeAnimation(input({ hour: 23, now: 1_000_000 + 5 * 60_000 })).action).toBe('sleepy'));
  it('“少一点”不闲逛；拖动 / 动画关闭只定格', () => {
    expect(computeAnimation(input({ mode: 'reduced', now: 1_000_000 + 181_000 })).action).toBe('idle');
    expect(computeAnimation(input({ dragging: true })).paused).toBe(true);
    expect(computeAnimation(input({ mode: 'off' })).paused).toBe(true);
  });
  it('气泡：警告 > 进度 > 信息，同级取最新；过期的不显示', () => {
    const b = (id: string, kind: Bubble['kind'], createdAt: number, expiresAt: number | null = null): Bubble => ({ id, kind, text: id, createdAt, expiresAt });
    expect(pickBubble([b('i', 'info', 3), b('p', 'progress', 1), b('w', 'warn', 0)], 10)?.id).toBe('w');
    expect(pickBubble([b('i1', 'info', 1), b('i2', 'info', 2)], 10)?.id).toBe('i2');
    expect(pickBubble([b('i', 'info', 1, 5)], 10)).toBeNull();
  });
});
