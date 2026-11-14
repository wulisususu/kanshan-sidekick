import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ConfigError, describeConfig, loadConfig } from '../../src/core/config.js';

describe('配置管理', () => {
  it('默认值：mock 模式、本机监听、上海时区、规范建议的额度', () => {
    const c = loadConfig({});
    expect(c.mode).toBe('mock');
    expect(c.host).toBe('127.0.0.1');
    expect(c.port).toBe(8787);
    expect(c.quota.timeZone).toBe('Asia/Shanghai');
    expect(c.quota.limits).toMatchObject({ zhihuSearch: 5000, hotList: 100, questionDiscovery: 100, zhihuDirect: 100, zhihuDirectDevice: 5 });
    expect(c.allowDemoSessions).toBe(false);
    expect(c.zhihu.accessSecret).toBeNull();
  });

  it('非法值给出明确错误', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(ConfigError);
    expect(() => loadConfig({ KANSHAN_MODE: 'prod' })).toThrow(/KANSHAN_MODE/);
    expect(() => loadConfig({ QUOTA_TIME_ZONE: 'Mars/Base' })).toThrow(/时区/);
    expect(() => loadConfig({ ALLOW_DEMO_SESSIONS: 'maybe' })).toThrow(/ALLOW_DEMO_SESSIONS/);
  });

  it('生产环境禁止以 mock 模式启动', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/mock/);
    expect(loadConfig({ NODE_ENV: 'production', KANSHAN_MODE: 'live' }).mode).toBe('live');
  });

  it('密钥不会被序列化、打印或出现在配置摘要里', () => {
    const value = 'sk-test-should-never-leak-123456';
    const c = loadConfig({ DEEPSEEK_API_KEY: value, ZHIHU_ACCESS_SECRET: value });
    expect(c.deepseek.apiKey?.reveal()).toBe(value);
    expect(JSON.stringify(c)).not.toContain(value);
    expect(String(c.zhihu.accessSecret)).not.toContain(value);
    expect(inspect(c, { depth: 5 })).not.toContain(value);
    expect(JSON.stringify(describeConfig(c))).not.toContain(value);
    expect(describeConfig(c)).toMatchObject({ zhihu: 'configured', deepseek: 'configured' });
  });
});
