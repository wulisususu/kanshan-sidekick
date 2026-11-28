import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** 只在构建产物里注入严格 CSP；开发时 Vite 的 HMR 需要内联脚本。 */
function cspPlugin(): Plugin {
  const csp = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    // 看山报缩略图来自知乎图片 CDN（pic1–4 / picx.zhimg.com）。只放开这一个域名；其他来源的图片仍被拦截，
    // 由页面回退到文字封面。缺了这一项，构建产物里所有热榜配图都会被 CSP 拦掉（开发模式不注入 CSP，看不出来）。
    "img-src 'self' kanshan: data: blob: https://*.zhimg.com",
    "connect-src 'self' kanshan:",
    "font-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    name: 'kanshan-csp',
    apply: 'build',
    transformIndexHtml: (html: string) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`),
  };
}

const __dirname = dirname(fileURLToPath(import.meta.url));
/** 「谢邀·入戏」小岛源码直接复用 apps/xieyao-stage（不复制一份）。 */
const XIEYAO = resolve(__dirname, '../xieyao-stage/src');

export default defineConfig({
  main: {
    build: {
      outDir: 'out/main',
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } },
    },
  },
  preload: {
    build: {
      outDir: 'out/preload',
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        // 沙箱化 preload 必须是 CommonJS
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react(), cspPlugin()],
    resolve: {
      alias: { '@xieyao': XIEYAO },
      // 小岛源码里的 three 一律解析到桌面端自己的依赖（只打一份，也不依赖 xieyao-stage 是否装过依赖）
      dedupe: ['three'],
    },
    // 开发服务器允许读取仓库里的 xieyao-stage 源码
    server: { fs: { allow: [resolve(__dirname, '..'), resolve(__dirname, '../..')] } },
    build: {
      outDir: resolve(__dirname, 'out/renderer'),
      rollupOptions: {
        input: {
          pet: resolve(__dirname, 'src/renderer/pet.html'),
          panel: resolve(__dirname, 'src/renderer/panel.html'),
          game: resolve(__dirname, 'src/renderer/game.html'),
          stage: resolve(__dirname, 'src/renderer/stage.html'),
        },
      },
    },
  },
});
