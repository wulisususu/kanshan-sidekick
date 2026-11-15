#!/usr/bin/env node
/**
 * 本机联调中继（只用于开发机验证，绝不用于部署）：
 * 后端没有配置 ZHIHU_ACCESS_SECRET、而项目 Access Secret 只保存在 zhihu-cli 的系统密钥链里时，
 * 用这个中继让 live 模式的后端拿到**真实知乎响应**，同时密钥始终留在 zhihu-cli 内部：
 *
 *   后端 HttpZhihuAdapter ──HTTP──▶ 本中继（127.0.0.1） ──execFile──▶ zhihu-cli（读系统密钥链）──▶ 知乎开放平台
 *
 * - 中继忽略后端发来的 Authorization（后端填占位值即可），不读取、不打印、不保存任何密钥；
 * - zhihu-cli 输出的是服务端原始 JSON / SSE，中继原样返回，所以后端走的是完整的解析路径；
 *   没有覆盖到的只有“后端自己的鉴权头被知乎接受”这一步（由 zhihu-cli 完成）；
 * - 直答只能传最后一条用户消息（zhihu-cli answer 只有 --query），追问上下文不会传到上游；
 * - 每类接口有调用上限（默认 hot 3 / search 30 / chat 6 / quota 20），超过返回 30001，防止误耗真实额度；
 * - 原始响应保存到 RELAY_RAW_DIR（默认仓库已忽略的 spike/raw/relay/），不入库。
 *
 * 用法：node scripts/zhihu-cli-relay.mjs [port]（默认 18932）
 *   环境变量：ZHIHU_CLI（默认 ~/.local/share/zhihu-cli/current/zhihu-cli）、RELAY_RAW_DIR、
 *   RELAY_MAX_HOT / RELAY_MAX_SEARCH / RELAY_MAX_CHAT / RELAY_MAX_QUOTA
 *   GET /__stats 返回各接口实际调用次数（真实上游调用 = 计数中的 real 字段）。
 */
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] ?? 18932);
const cli = process.env.ZHIHU_CLI ?? join(homedir(), '.local/share/zhihu-cli/current/zhihu-cli');
const rawDir = resolve(process.env.RELAY_RAW_DIR ?? join(here, '../../spike/raw/relay'));
mkdirSync(rawDir, { recursive: true });

const limits = {
  hot_list: Number(process.env.RELAY_MAX_HOT ?? 3),
  zhihu_search: Number(process.env.RELAY_MAX_SEARCH ?? 30),
  zhida: Number(process.env.RELAY_MAX_CHAT ?? 6),
  quota: Number(process.env.RELAY_MAX_QUOTA ?? 20),
};
const stats = Object.fromEntries(Object.keys(limits).map((k) => [k, { real: 0, refusedByBudget: 0, cliErrors: 0 }]));
let seq = 0;

// 子进程环境：去掉可能存在的 ZHIHU_ACCESS_SECRET，让 zhihu-cli 按自身规则读系统密钥链。
const childEnv = { ...process.env };
delete childEnv.ZHIHU_ACCESS_SECRET;

const saveRaw = (kind, ext, body) => {
  const file = join(rawDir, `${String(++seq).padStart(3, '0')}_${kind}_${Date.now()}.${ext}`);
  writeFileSync(file, body);
};

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

function overBudget(kind, res) {
  if (stats[kind].real >= limits[kind]) {
    stats[kind].refusedByBudget++;
    send(res, 200, { Code: 30001, Message: `relay budget exceeded for ${kind}` });
    return true;
  }
  stats[kind].real++;
  return false;
}

function runJson(kind, args, res) {
  execFile(cli, args, { env: childEnv, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
    let json = null;
    try {
      json = JSON.parse(stdout);
    } catch {
      json = null;
    }
    if (json && typeof json === 'object' && 'Code' in json) {
      saveRaw(kind, 'json', stdout);
      return send(res, 200, stdout);
    }
    // zhihu-cli 自身的错误（鉴权、网络、超时等）：只返回分类，不透传 CLI 输出。
    stats[kind].cliErrors++;
    const code = /AUTH|20001/.test(stdout) ? 20001 : /RATE|30001/.test(stdout) ? 30001 : 90001;
    send(res, 200, { Code: code, Message: `zhihu-cli failed${err ? ` (exit ${err.code ?? 'signal'})` : ''}` });
  });
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    return {};
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  if (url.pathname === '/__stats') return send(res, 200, { stats, limits, rawDir });

  if (url.pathname === '/api/v1/content/hot_list' && req.method === 'GET') {
    if (overBudget('hot_list', res)) return;
    return runJson('hot_list', ['hot', '--limit', String(Number(url.searchParams.get('Limit') ?? 30) || 30)], res);
  }
  if (url.pathname === '/api/v1/content/zhihu_search' && req.method === 'GET') {
    const query = url.searchParams.get('Query') ?? '';
    if (!query.trim()) return send(res, 200, { Code: 10001, Message: 'Query required' });
    if (overBudget('zhihu_search', res)) return;
    return runJson('zhihu_search', ['search', 'zhihu', '--query', query, '--count', String(Number(url.searchParams.get('Count') ?? 10) || 10)], res);
  }
  if (url.pathname === '/api/v1/quota' && req.method === 'GET') {
    if (overBudget('quota', res)) return;
    const ids = (url.searchParams.get('APIIDs') ?? '').split(',').filter(Boolean);
    return runJson('quota', ['quota', ...ids.flatMap((id) => ['--api-id', id])], res);
  }
  if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    const body = await readBody(req);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const last = [...messages].reverse().find((m) => m && m.role === 'user' && typeof m.content === 'string');
    if (!last) return send(res, 400, { error: { message: 'messages required', code: 'missing_required_parameter' } });
    if (stats.zhida.real >= limits.zhida) {
      stats.zhida.refusedByBudget++;
      return send(res, 429, { error: { message: 'relay budget exceeded', code: 'rate_limit' } });
    }
    stats.zhida.real++;
    const model = typeof body.model === 'string' ? body.model : 'zhida-fast-1p5';
    const child = spawn(cli, ['answer', '--query', last.content, '--model', model, '--stream', '--output', 'sse'], { env: childEnv });
    let raw = '';
    let started = false;
    child.stdout.on('data', (chunk) => {
      if (!started) {
        started = true;
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
      }
      raw += chunk.toString('utf8');
      res.write(chunk);
    });
    child.on('close', (code) => {
      saveRaw('zhida', 'sse', raw);
      if (!started) {
        stats.zhida.cliErrors++;
        return send(res, 502, { error: { message: `zhihu-cli exited ${code}`, code: 'upstream_error' } });
      }
      res.end();
    });
    // 客户端中途断开（例如任务取消）时停止 CLI；用 res 的 close，req 的 close 在请求体读完时就会触发。
    res.on('close', () => {
      if (!res.writableEnded) child.kill();
    });
    return;
  }
  send(res, 404, { Code: 10001, Message: 'not found' });
}).listen(port, '127.0.0.1', () => console.log(`zhihu-cli relay on http://127.0.0.1:${port}, raw → ${rawDir}`));
