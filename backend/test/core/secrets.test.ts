/** 密钥只在后端环境变量中：不得出现在任何响应或日志里（规范 0.7、§10 验收）。 */
import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { makeApp, newSession } from '../helpers.js';

let app: FastifyInstance;
afterEach(async () => {
  await app?.close();
});

it('响应与日志都不包含知乎 / DeepSeek 密钥和会话 token', async () => {
  const zhihu = 'zhihu-secret-AAAABBBBCCCCDDDD';
  const deepseek = 'sk-deepseek-EEEEFFFFGGGGHHHH';
  let logs = '';
  const logStream = new Writable({
    write(chunk, _enc, cb) {
      logs += chunk.toString();
      cb();
    },
  });
  app = await makeApp({ KANSHAN_MODE: 'live', ZHIHU_ACCESS_SECRET: zhihu, DEEPSEEK_API_KEY: deepseek, LOG_LEVEL: 'debug' }, { logStream });
  const s = await newSession(app);
  const bodies: string[] = [];
  for (const url of ['/health', '/usage', '/brief', '/game/high-vote/pack', '/tasks/tsk_x']) {
    bodies.push((await app.inject({ method: 'GET', url: `/api/v1${url}`, headers: s.auth })).body);
  }
  bodies.push((await app.inject({ method: 'POST', url: '/api/v1/ask', headers: s.auth, payload: { question: '测试一下密钥', conversationId: null } })).body);
  const all = bodies.join('\n') + logs;
  expect(logs.length).toBeGreaterThan(0);
  expect(all).not.toContain(zhihu);
  expect(all).not.toContain(deepseek);
  expect(logs).not.toContain(s.token);
});

it('引擎或路由抛出含敏感信息的异常时，日志只记录脱敏字段', async () => {
  const secret = 'sk-upstream-IIIIJJJJKKKKLLLL';
  const question = '用户的私人问题内容-独特标记';
  let logs = '';
  const logStream = new Writable({
    write(chunk, _enc, cb) {
      logs += chunk.toString();
      cb();
    },
  });
  const { buildApp } = await import('../../src/app.js');
  const { testConfig } = await import('../helpers.js');
  const { UpstreamError } = await import('../../src/core/errors.js');
  app = await buildApp({ config: testConfig({ LOG_LEVEL: 'info' }), logStream });
  app.get('/api/v1/__boom', { config: { public: true } }, async () => {
    throw new Error(`request failed Authorization: Bearer ${secret} body=${question}`);
  });
  await app.ready();
  await app.inject({ method: 'GET', url: '/api/v1/__boom' });

  const snap = app.tasks.create({
    kind: 'ask',
    ownerKey: 'own_test',
    deviceId: 'dev',
    dataMode: 'mock',
    input: { question },
    engine: async () => {
      const err = new UpstreamError('deepseek', 'unavailable', 500, `upstream said: key=${secret} prompt=${question}`);
      (err as unknown as { cause: unknown }).cause = { headers: { authorization: `Bearer ${secret}` } };
      throw err;
    },
  });
  for (let i = 0; i < 100 && app.tasks.isRunning(snap.taskId); i++) await new Promise((r) => setTimeout(r, 5));

  expect(logs).toContain('task engine failed');
  expect(logs).toContain('request failed');
  expect(logs).toContain('"upstreamKind":"unavailable"');
  expect(logs).not.toContain(secret);
  expect(logs).not.toContain(question);
});

describe('safeError 调用栈核验', () => {
  it('多行异常消息里伪造的栈帧行不会被当成调用栈输出', async () => {
    const { safeError } = await import('../../src/core/log.js');
    const secret = 'sk-multiline-MMMMNNNNOOOOPPPP';
    const err = new Error(`upstream failed\n    at /tmp/${secret}/x.js:1:1\n    at leak (${'/opt/' + secret}.js:2:2)`);
    const out = JSON.stringify(safeError(err));
    expect(out).not.toContain(secret);
    expect(safeError(err).frames?.length).toBeGreaterThan(0);
  });

  it('message 在生成 stack 之后被改写：头部对不上就整段放弃', async () => {
    const { safeError } = await import('../../src/core/log.js');
    const err = new Error('original');
    void err.stack;
    err.message = 'changed';
    expect(safeError(err).frames).toBeUndefined();
    const custom = new Error('x');
    custom.stack = `Error: x\n    at fake (/opt/sk-custom-QQQQRRRRSSSSTTTT:1:1)\nnot a frame sk-custom-QQQQRRRRSSSSTTTT`;
    expect(JSON.stringify(safeError(custom))).not.toContain('sk-custom');
  });

  it('普通异常保留核验过的调用栈帧，便于排查', async () => {
    const { safeError } = await import('../../src/core/log.js');
    const frames = safeError(new TypeError('boom')).frames ?? [];
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((f) => f.startsWith('at '))).toBe(true);
  });
});
