/**
 * 本地联调代理（I1-5）：前端 127.0.0.1:5180 → Vite 代理 /api/v1 → 后端（默认 127.0.0.1:8787）。
 * 同源转发，无需开放后端跨域。后端跑 mock 还是受控 live，由后端自己的 KANSHAN_MODE 决定，前端只按响应 meta.dataMode 标注。
 * QILV_PROXY_TARGET 只在开发服务器进程里读取，不带 VITE_ 前缀，不会进入前端产物。
 */
export type ProxyEntry = {target: string; changeOrigin: boolean; ws: boolean; selfHandleResponse?: boolean};

export function apiProxy(env: Record<string, string | undefined>): Record<'/api/v1', ProxyEntry> {
  const target = env.QILV_PROXY_TARGET?.trim() || 'http://127.0.0.1:8787';
  if (!/^https?:\/\//.test(target)) throw new Error(`QILV_PROXY_TARGET 必须是 http(s) 地址：${target}`);
  return {'/api/v1': {target, changeOrigin: false, ws: false}};
}
