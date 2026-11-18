import {defineConfig} from 'vitest/config';

/**
 * 跨真实 HTTP 的联调测试：启动真实 Fastify 子进程（mock / 接本机上游替身的 live），
 * 前端代码（SessionManager → httpTransport → QilvApiClient → JourneyController）用真实 fetch 调用它。
 * 运行：npm run test:integration（需要先在 backend/ 执行 npm ci）。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.live.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 90_000,
    fileParallelism: false,
  },
});
