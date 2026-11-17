/**
 * 浏览器里显示的结果页。纯静态 HTML：不引用任何外部资源（回调地址带授权码，不能通过 Referer 泄露），
 * 不回显授权码、token 或任何请求参数。
 */
import type { FastifyReply } from 'fastify';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function sendPage(reply: FastifyReply, status: number, title: string, text: string) {
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title>
<style>body{font:16px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:#f6f7f9;color:#1f2329;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}main{background:#fff;border-radius:12px;padding:32px 36px;max-width:420px;box-shadow:0 2px 12px rgba(0,0,0,.06)}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#4e5969}</style></head>
<body><main><h1>${esc(title)}</h1><p>${esc(text)}</p></main></body></html>`;
  return reply
    .code(status)
    .header('Content-Type', 'text/html; charset=utf-8')
    .header('Cache-Control', 'no-store')
    .header('Referrer-Policy', 'no-referrer')
    .header('X-Frame-Options', 'DENY')
    .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    .send(html);
}

export const PAGES = {
  badLink: ['链接无效或已使用', '这个绑定链接只能打开一次，并且 10 分钟内有效。请回到看山，重新点“绑定知乎账号”。'],
  done: ['授权完成', '请回到看山，确认绑定的是你自己的知乎账号后才会生效。这个页面可以关闭了。'],
  denied: ['没有完成授权', '你在知乎取消了授权，看山没有拿到任何信息。需要时可以在看山里重新绑定。'],
  mismatch: ['无法确认这次授权', '这次回调和看山发起的绑定对不上（链接过期、已经用过，或者不是在同一个浏览器里完成的）。请回到看山重新绑定。'],
  failed: ['绑定没有完成', '知乎暂时没有返回账号信息，请稍后回到看山重新绑定。'],
  cancelled: ['这次绑定已取消', '授权完成前，你在看山里解除了绑定或重新发起了绑定，这次授权结果已丢弃。'],
  stateMissing: ['无法确认这次授权', '知乎的回调没有带回校验参数（state），为安全起见看山没有接受这次授权。请联系看山的维护者。'],
} as const;
