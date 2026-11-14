/** 密钥只在后端环境变量中：不得出现在任何响应或日志里（规范 0.7、§10 验收）。 */
import { Writable } from 'node:stream';
import { afterEach, expect, it } from 'vitest';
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
