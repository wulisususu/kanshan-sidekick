/**
 * 设置页「今日剩余额度」：只给用户看这台设备的随手问 / 帮我拿主意还剩几次；IP、全局资源不展示。
 */
import { describe, expect, it } from 'vitest';
import { errorText, quotaLine } from '../format';

const usage = (resources: { key: string; remaining: number | null; scope: 'global' | 'device' }[]) => ({
  day: '2026-11-29',
  timeZone: 'Asia/Shanghai',
  degraded: false,
  resources: resources.map((r) => ({ ...r, limit: 10, used: 0 })),
});

describe('今日剩余额度', () => {
  it('有设备级额度时给一行人话', () => {
    expect(quotaLine(usage([{ key: 'generalModel', remaining: 380, scope: 'global' }, { key: 'askDevice', remaining: 38, scope: 'device' }, { key: 'decisionDevice', remaining: 0, scope: 'device' }]))).toBe('随手问还剩 38 次 · 帮我拿主意还剩 0 次');
  });
  it('旧后端没有这些资源 / 拿不到额度：不显示', () => {
    expect(quotaLine(usage([{ key: 'generalModel', remaining: 380, scope: 'global' }]))).toBeNull();
    expect(quotaLine(null)).toBeNull();
  });
});

describe('普通用户看不到体验码门槛', () => {
  it('服务端临时开启访问控制时，错误提示不让用户去填体验码', () => {
    const t = errorText('ACCESS_CODE_REQUIRED');
    expect(t).not.toMatch(/体验码|演示模式/);
    expect(t).toContain('照常能玩');
  });
});
