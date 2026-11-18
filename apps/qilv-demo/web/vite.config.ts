import {defineConfig, loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
import {apiProxy} from './vite.proxy';

export default defineConfig(({mode}) => {
  // 只读取 QILV_ 前缀（开发服务器进程用），不会暴露给前端代码
  const proxy = apiProxy(loadEnv(mode, '.', 'QILV_'));
  return {
    plugins: [react()],
    // 开发与预览都把 /api/v1 转发到本机后端；生产部署由 nginx 同源转发（或设置 VITE_QILV_API_BASE）
    server: {proxy},
    preview: {proxy},
  };
});
