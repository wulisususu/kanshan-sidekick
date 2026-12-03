import { describe, expect, it } from 'vitest';
import { probeService } from '../api/service-mode';
import { prefsPatch } from '../validate';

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
