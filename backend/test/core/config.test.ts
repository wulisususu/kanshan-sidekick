import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { assertNodeVersion, ConfigError, describeConfig, liveWarnings, loadConfig, MIN_NODE_VERSION } from '../../src/core/config.js';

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

  it('可信代理只接受明确的 IP 或网段，不接受通配、全网或错误掩码', () => {
    expect(loadConfig({}).trustedProxies).toEqual([]);
    expect(loadConfig({ TRUSTED_PROXIES: '127.0.0.1, 10.1.0.0/16, ::1, 2001:db8::/32' }).trustedProxies)
      .toEqual(['127.0.0.1', '10.1.0.0/16', '::1', '2001:db8::/32']);
    for (const bad of ['*', 'true', '0.0.0.0/0', '::/0', '10.0.0.1/33', '2001:db8::/129', 'not-an-ip', '127.0.0.1,,::1']) {
      expect(() => loadConfig({ TRUSTED_PROXIES: bad }), bad).toThrow(/TRUSTED_PROXIES/);
    }
  });

  it('生产环境禁止以 mock 模式启动', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/mock/);
    expect(loadConfig({ NODE_ENV: 'production', KANSHAN_MODE: 'live' }).mode).toBe('live');
  });

  it('生产环境禁止把上游指向本机 http 测试替身（替身数据不能以真实数据的名义进入生产库）', () => {
    const prod = { NODE_ENV: 'production', KANSHAN_MODE: 'live' };
    expect(() => loadConfig({ ...prod, ZHIHU_API_BASE: 'http://127.0.0.1:18931' })).toThrow(/ZHIHU_API_BASE.*https/);
    expect(() => loadConfig({ ...prod, DEEPSEEK_API_BASE: 'http://localhost:18931' })).toThrow(/DEEPSEEK_API_BASE.*https/);
    expect(loadConfig({ KANSHAN_MODE: 'live', ZHIHU_API_BASE: 'http://127.0.0.1:18931' }).zhihu.baseUrl).toBe('http://127.0.0.1:18931');
  });

  it('liveWarnings：live 模式缺密钥、非官方上游、关闭后台任务时给出启动提示；不含密钥值；mock 模式不提示', () => {
    expect(liveWarnings(loadConfig({}))).toEqual([]);
    const full = loadConfig({ KANSHAN_MODE: 'live', BACKGROUND_JOBS: 'true', ZHIHU_ACCESS_SECRET: 'zh-secret-value', DEEPSEEK_API_KEY: 'sk-secret-value' });
    expect(liveWarnings(full)).toEqual([]);
    const bare = liveWarnings(loadConfig({ KANSHAN_MODE: 'live', BACKGROUND_JOBS: 'false', ZHIHU_API_BASE: 'http://127.0.0.1:18931' }));
    expect(bare.join('\n')).toMatch(/ZHIHU_ACCESS_SECRET[\s\S]*DEEPSEEK_API_KEY[\s\S]*ZHIHU_API_BASE[\s\S]*BACKGROUND_JOBS/);
    expect(JSON.stringify(liveWarnings(loadConfig({ KANSHAN_MODE: 'live', ZHIHU_ACCESS_SECRET: 'zh-secret-value' })))).not.toContain('zh-secret-value');
  });

  it('Node 版本检查：低于 22.13.0 拒绝启动；与 package.json、README 保持一致', () => {
    expect(MIN_NODE_VERSION).toBe('22.13.0');
    for (const ok of ['22.13.0', 'v22.13.1', '22.14.0', '23.0.0', '24.11.1']) expect(() => assertNodeVersion(ok)).not.toThrow();
    for (const bad of ['22.12.9', '22.5.0', '20.19.0', 'v18.20.4']) expect(() => assertNodeVersion(bad)).toThrow(/22\.13\.0/);
    expect(() => assertNodeVersion()).not.toThrow(); // 当前测试进程本身满足要求

    const root = resolve(import.meta.dirname, '../..');
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { engines: { node: string } };
    expect(pkg.engines.node).toBe(`>=${MIN_NODE_VERSION}`);
    expect(readFileSync(resolve(root, '.npmrc'), 'utf8')).toMatch(/^engine-strict=true$/m);
    expect(readFileSync(resolve(root, 'README.md'), 'utf8')).toContain('Node.js **22.13+**');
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
