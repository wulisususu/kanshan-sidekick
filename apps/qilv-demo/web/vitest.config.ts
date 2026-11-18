import {defineConfig} from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // 跨真实 HTTP 的联调测试单独运行：npm run test:integration
    exclude: ['src/**/*.live.test.ts', 'node_modules/**'],
  },
});
