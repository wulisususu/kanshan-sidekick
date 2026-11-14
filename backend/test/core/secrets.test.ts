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

  // 以下栈帧取自 Windows 上 Node 24 / Vitest 的真实输出（ESM 为 file:///C:/…，CJS 为 C:\…，Vitest 为 D:/…），另加 UNC 与含空格 / 中文的用户目录。
  const withStack = (header: string, frames: string[]) => {
    const err = new Error(header.replace(/^Error: /, ''));
    err.stack = [header, ...frames.map((f) => `    ${f}`)].join('\n');
    return err;
  };

  it('Windows 路径的正常调用栈被保留', async () => {
    const { safeError } = await import('../../src/core/log.js');
    const frames = [
      'at inner (file:///C:/Users/Administrator/AppData/Local/Temp/probe/probe.mjs:1:43)',
      'at async Promise.all (index 0)',
      'at async file:///D:/kanshan-sidekick/backend/src/app.ts:3:7',
      'at Array.map (<anonymous>)',
      'at Object.openSync (node:fs:560:18)',
      'at Object.<anonymous> (C:\\Users\\Administrator\\AppData\\Local\\Temp\\probe\\probe.cjs:1:20)',
      'at Module.executeUserEntryPoint [as runMain] (node:internal/modules/run_main:154:5)',
      'at D:\\kanshan-sidekick\\backend\\dist\\index.js:10:5',
    ];
    expect(safeError(withStack('Error: boom', frames)).frames).toEqual(frames);
    const moreFrames = [
      // Vitest（Vite 源码映射）在 Windows 上输出盘符 + 正斜杠
      'at D:/kanshan-sidekick/backend/test/core/secrets.test.ts:3:31',
      'at runWithCancel (file:///D:/kanshan-sidekick/backend/node_modules/vitest/dist/chunks/run.CjdgFZiW.js:3333:10)',
      'at run (\\\\fileserver\\share\\kanshan\\x.js:2:9)',
      'at C:\\Users\\张 三\\My Projects\\kanshan-sidekick\\backend\\x.js:4:1',
      'at load (file:///C:/Users/%E5%BC%A0%20%E4%B8%89/kanshan/x.mjs:5:6)',
    ];
    expect(safeError(withStack('Error: boom', moreFrames)).frames).toEqual(moreFrames);
  });

  it('Windows 形式的伪造行仍会让整段调用栈被丢弃', async () => {
    const { safeError } = await import('../../src/core/log.js');
    const secret = 'sk-win-WWWWXXXXYYYYZZZZ';
    for (const bad of [
      `at leak (C:\\tmp\\${secret}:token=abc.js:1:1)`, // 路径中带冒号
      `at leak (C:\\tmp\\"${secret}".js:1:1)`, // 引号
      `at leak (C:tmp\\${secret}.js:1:1)`, // 不是绝对路径
      `at leak (file://C:/${secret}.js:1:1)`, // file URL 少一个斜杠
      `C:\\tmp\\${secret}.js:1:1`, // 没有 at
    ]) {
      const err = withStack('Error: boom', ['at ok (C:\\app\\x.js:1:1)', bad]);
      expect(safeError(err).frames, bad).toBeUndefined();
    }
  });

  it('当前平台上真实抛出的异常（含 async 栈）保留调用栈', async () => {
    const { safeError } = await import('../../src/core/log.js');
    const inner = async () => {
      await null;
      throw new Error('real');
    };
    const err = await inner().catch((e: Error) => e);
    const frames = safeError(err).frames ?? [];
    expect(frames.length, String(err.stack)).toBeGreaterThan(0);
  });
});
