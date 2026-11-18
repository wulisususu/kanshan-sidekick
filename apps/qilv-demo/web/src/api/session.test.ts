import {describe, expect, it, vi} from 'vitest';
import pkg from '../../package.json';
import {APP_VERSION, SessionManager, detectPlatform, memorySessionStorage, webSessionStorage, type StoredSession} from './session';
import {QilvApiError} from './types';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

const sessionOk = (token: string, expiresAt = '2026-11-18T10:00:00.000Z', dataMode = 'mock') =>
  json(200, {
    data: {sessionToken: token, expiresAt, features: {dailyBrief: true, highVote: true, quickAsk: true, decision: true, oauth: true, qilv: true}},
    meta: {requestId: 'r', servedAt: '2026-11-18T08:00:00Z', dataMode, stale: false},
  });

const NOW = Date.parse('2026-11-18T08:00:00Z');
const UUID = '7a1c6a0e-3b9f-4c3e-9f7b-2f1d3c4b5a69';

const make = (fetchImpl: typeof fetch, storage = memorySessionStorage(), now = () => NOW) =>
  new SessionManager({fetch: fetchImpl, storage, now, uuid: () => UUID, platform: 'windows'});

const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);
const headersOf = (call: unknown[]) => ((call[1] as RequestInit).headers ?? {}) as Record<string, string>;

describe('SessionManager：向真实服务申请匿名会话', () => {
  it('首次调用 POST /api/v1/sessions，body 带合法 UUID deviceId、appVersion、platform', async () => {
    const f = vi.fn(async () => sessionOk('tok_real_session_0001'));
    const m = make(f as unknown as typeof fetch);
    expect(await m.token()).toBe('tok_real_session_0001');
    const call = f.mock.calls[0] as unknown[];
    expect(call[0]).toBe('/api/v1/sessions');
    const body = bodyOf(call);
    expect(body).toEqual({deviceId: UUID, appVersion: APP_VERSION, platform: 'windows'});
    expect(body.deviceId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    // 首次领取不带 Authorization（签发全新归属）
    expect(headersOf(call).Authorization).toBeUndefined();
  });

  it('appVersion 与 package.json 一致', () => {
    expect(APP_VERSION).toBe(pkg.version);
  });

  it('有效期内复用 token；并发调用只发一次请求', async () => {
    const f = vi.fn(async () => sessionOk('tok_real_session_0001'));
    const m = make(f as unknown as typeof fetch);
    const [a, b] = await Promise.all([m.token(), m.token()]);
    expect(a).toBe(b);
    await m.token();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('记录服务端数据模式与功能开关（用于界面标注 Mock / Live）', async () => {
    const m = make((async () => sessionOk('tok_real_session_0001', undefined, 'live')) as unknown as typeof fetch);
    await m.token();
    expect(m.info()?.dataMode).toBe('live');
    expect(m.info()?.features.qilv).toBe(true);
  });

  it('过期后带旧 token 续期（继承任务归属）', async () => {
    const storage = memorySessionStorage();
    let t = NOW;
    const f = vi
      .fn()
      .mockResolvedValueOnce(sessionOk('tok_real_session_0001', '2026-11-18T08:10:00.000Z'))
      .mockResolvedValueOnce(sessionOk('tok_real_session_0002', '2026-11-18T10:10:00.000Z'));
    const m = make(f as unknown as typeof fetch, storage, () => t);
    await m.token();
    t = Date.parse('2026-11-18T08:20:00Z'); // 已过期
    expect(await m.token()).toBe('tok_real_session_0002');
    expect(headersOf(f.mock.calls[1] as unknown[]).Authorization).toBe('Bearer tok_real_session_0001');
  });

  it('续期被拒（401 renewal_rejected）→ 丢弃旧 token，不带 Authorization 重新领取', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(sessionOk('tok_real_session_0001'))
      .mockResolvedValueOnce(json(401, {error: {code: 'AUTH_REQUIRED', message: '无法续期', retryable: false, details: [{field: 'authorization', reason: 'renewal_rejected'}]}}))
      .mockResolvedValueOnce(sessionOk('tok_real_session_0003'));
    const m = make(f as unknown as typeof fetch);
    const first = await m.token();
    m.invalidate(first);
    expect(await m.token()).toBe('tok_real_session_0003');
    expect(headersOf(f.mock.calls[1] as unknown[]).Authorization).toBe('Bearer tok_real_session_0001');
    expect(headersOf(f.mock.calls[2] as unknown[]).Authorization).toBeUndefined();
    expect(m.renewalLost).toBe(true);
  });

  it('invalidate 只作废对应的 token（迟到的 401 不会冲掉已续期的新 token）', async () => {
    const f = vi.fn().mockResolvedValueOnce(sessionOk('tok_real_session_0001')).mockResolvedValueOnce(sessionOk('tok_real_session_0002'));
    const m = make(f as unknown as typeof fetch);
    const a = await m.token();
    m.invalidate(a);
    const b = await m.token();
    m.invalidate(a); // 迟到的 401
    expect(await m.token()).toBe(b);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('申请失败必须可见：抛出带错误码的 QilvApiError，状态为 failed，不伪装成功', async () => {
    const m = make((async () => json(403, {error: {code: 'ACCESS_CODE_REQUIRED', message: '需要有效的体验码', retryable: false}})) as unknown as typeof fetch);
    await expect(m.token()).rejects.toMatchObject({code: 'ACCESS_CODE_REQUIRED', status: 403, scope: 'session'});
    expect(m.status).toBe('failed');
    expect(m.lastError).toBeInstanceOf(QilvApiError);
  });

  it('后端不可达：网络错误归一化为 NETWORK_ERROR（status 0）', async () => {
    const m = make((async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch);
    await expect(m.token()).rejects.toMatchObject({code: 'NETWORK_ERROR', status: 0, scope: 'session'});
  });

  it('服务端返回的会话不完整 → 失败，不保存', async () => {
    const storage = memorySessionStorage();
    const m = make((async () => json(200, {data: {sessionToken: ''}, meta: {}})) as unknown as typeof fetch, storage);
    await expect(m.token()).rejects.toMatchObject({code: 'INVALID_SESSION'});
    expect(await storage.loadSession()).toBeNull();
  });

  it('accessCode 来自调用方（运行时输入），不是构建期常量', async () => {
    const f = vi.fn(async () => sessionOk('tok_real_session_0001'));
    const m = new SessionManager({fetch: f as unknown as typeof fetch, storage: memorySessionStorage(), now: () => NOW, uuid: () => UUID, platform: 'linux', accessCode: () => 'judge_code_0123456789'});
    await m.token();
    expect(bodyOf(f.mock.calls[0] as unknown[])).toMatchObject({platform: 'linux', accessCode: 'judge_code_0123456789'});
  });
});

describe('会话存储策略', () => {
  it('Web：deviceId 存 localStorage（跨标签复用），token 只存 sessionStorage（关标签即失效）', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const s = webSessionStorage();
    expect(s.kind).toBe('web');
    await s.saveDeviceId(UUID);
    const sess: StoredSession = {token: 'tok_real_session_0001', expiresAt: '2026-11-18T10:00:00.000Z', dataMode: 'mock', features: {qilv: true}};
    await s.saveSession(sess);
    expect(localStorage.getItem('qilv.deviceId')).toBe(UUID);
    expect(JSON.stringify({...localStorage})).not.toContain('tok_real_session_0001');
    expect(sessionStorage.getItem('qilv.session')).toContain('tok_real_session_0001');
    expect(await s.loadSession()).toEqual(sess);
    await s.saveSession(null);
    expect(sessionStorage.getItem('qilv.session')).toBeNull();
  });

  it('deviceId 持久化：同一浏览器第二次启动复用同一个 deviceId', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const f = vi.fn(async () => sessionOk('tok_real_session_0001'));
    let n = 0;
    const uuid = () => `00000000-0000-4000-8000-00000000000${++n}`;
    await new SessionManager({fetch: f as unknown as typeof fetch, storage: webSessionStorage(), now: () => NOW, uuid, platform: 'windows'}).token();
    sessionStorage.clear();
    await new SessionManager({fetch: f as unknown as typeof fetch, storage: webSessionStorage(), now: () => NOW, uuid, platform: 'windows'}).token();
    expect(bodyOf(f.mock.calls[0] as unknown[]).deviceId).toBe(bodyOf(f.mock.calls[1] as unknown[]).deviceId);
  });

  it('存储里的坏数据被忽略，重新领取', async () => {
    localStorage.clear();
    sessionStorage.setItem('qilv.session', '{not json');
    localStorage.setItem('qilv.deviceId', 'not-a-uuid');
    const f = vi.fn(async () => sessionOk('tok_real_session_0001'));
    await new SessionManager({fetch: f as unknown as typeof fetch, storage: webSessionStorage(), now: () => NOW, uuid: () => UUID, platform: 'windows'}).token();
    expect(bodyOf(f.mock.calls[0] as unknown[]).deviceId).toBe(UUID);
  });

  it('平台识别只产出契约允许的三个值', () => {
    expect(detectPlatform('Win32')).toBe('windows');
    expect(detectPlatform('MacIntel')).toBe('macos');
    expect(detectPlatform('Linux x86_64')).toBe('linux');
    expect(detectPlatform('')).toBe('linux');
  });
});
