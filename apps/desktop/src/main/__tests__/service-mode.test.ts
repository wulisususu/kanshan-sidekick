import { describe, expect, it } from 'vitest';
import { effectiveApiMode, probeService } from '../api/service-mode';
import { prefsPatch } from '../validate';

describe('服务模式判定：下载即直连真实服务，Mock 只给开发 / 自动化测试', () => {
  it('什么都不传（普通用户打包运行）→ 真实服务', () => {
    expect(effectiveApiMode({})).toBe('http');
    expect(effectiveApiMode({ apiMode: '', mockScenario: '' })).toBe('http');
    expect(effectiveApiMode({ apiMode: 'http' })).toBe('http');
  });
  it('只有显式 KANSHAN_API_MODE=mock 或 KANSHAN_MOCK_SCENARIO 才用本地演示数据', () => {
    expect(effectiveApiMode({ apiMode: 'mock' })).toBe('mock');
    expect(effectiveApiMode({ apiMode: ' MOCK ' })).toBe('mock');
    expect(effectiveApiMode({ mockScenario: 'default' })).toBe('mock');
    // 两个都给时 KANSHAN_API_MODE=http 优先
    expect(effectiveApiMode({ apiMode: 'http', mockScenario: 'default' })).toBe('http');
    // 不认识的取值不会意外落进演示
    expect(effectiveApiMode({ apiMode: 'demo' })).toBe('http');
  });
});

describe('偏好兼容', () => {
  it('prefsPatch 接受 useRealService / onboardedAt，拒绝错误类型', () => {
    expect(prefsPatch({ useRealService: true })).toEqual({ useRealService: true });
    expect(prefsPatch({ useRealService: false })).toEqual({ useRealService: false });
    expect(prefsPatch({ onboardedAt: '2026-11-16T10:00:00.000Z' })).toEqual({ onboardedAt: '2026-11-16T10:00:00.000Z' });
    expect(prefsPatch({ onboardedAt: null })).toEqual({ onboardedAt: null });
    expect(prefsPatch({ useRealService: 'yes' })).toBeNull();
    expect(prefsPatch({ onboardedAt: 42 })).toBeNull();
    expect(prefsPatch({ useRealService: true, unknownField: 1 })).toBeNull();
  });
});

describe('服务可达性探测', () => {
  const ok = (status = 200) => new Response('{}', { status, headers: { 'content-type': 'application/json' } });

  it('健康检查 2xx → 可达并记录延迟', async () => {
    const r = await probeService('https://kanshan.example.com', async () => ok());
    expect(r.reachable).toBe(true);
    expect(r.reason).toBeNull();
    expect(typeof r.latencyMs).toBe('number');
  });

  it('拼接 base 时不产生双斜杠，路径以 /api/v1/health 结尾', async () => {
    let seen = '';
    await probeService('https://kanshan.example.com/', async (input) => {
      seen = input;
      return ok();
    });
    expect(seen).toBe('https://kanshan.example.com/api/v1/health');
  });

  it('非 2xx → reachable=false 且 reason=server', async () => {
    const r = await probeService('https://kanshan.example.com', async () => ok(503));
    expect(r).toMatchObject({ reachable: false, reason: 'server' });
  });

  it('网络错误 → reason=network；超时 → reason=timeout', async () => {
    const netErr = await probeService('https://kanshan.example.com', async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(netErr).toMatchObject({ reachable: false, reason: 'network', latencyMs: null });

    const timeout = await probeService('https://kanshan.example.com', async () => {
      const e = new Error('aborted');
      e.name = 'TimeoutError';
      throw e;
    });
    expect(timeout).toMatchObject({ reachable: false, reason: 'timeout' });
  });

  it('探测请求带超时 signal 且不携带任何凭证头', async () => {
    let init: RequestInit | undefined;
    await probeService('https://kanshan.example.com', async (_input, i) => {
      init = i;
      return ok();
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.headers).toBeUndefined();
  });
});
