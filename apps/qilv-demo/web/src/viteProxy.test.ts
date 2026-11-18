import {describe, expect, it} from 'vitest';
import {apiProxy} from '../vite.proxy';

describe('Vite 本地联调代理（I1-5）', () => {
  it('默认把 /api/v1 转发到本机后端 127.0.0.1:8787，不指向公网', () => {
    const p = apiProxy({});
    expect(Object.keys(p)).toEqual(['/api/v1']);
    expect(p['/api/v1'].target).toBe('http://127.0.0.1:8787');
    expect(p['/api/v1'].changeOrigin).toBe(false);
  });

  it('QILV_PROXY_TARGET 可改为另一台本机 / 受控测试后端（非 VITE_ 前缀，不会打进前端包）', () => {
    expect(apiProxy({QILV_PROXY_TARGET: 'http://127.0.0.1:18787'})['/api/v1'].target).toBe('http://127.0.0.1:18787');
  });

  it('拒绝非 http(s) 目标', () => {
    expect(() => apiProxy({QILV_PROXY_TARGET: 'file:///etc/passwd'})).toThrow();
  });

  it('SSE 不被缓冲：代理不改写响应体', () => {
    expect(apiProxy({})['/api/v1'].selfHandleResponse).toBeFalsy();
  });
});
