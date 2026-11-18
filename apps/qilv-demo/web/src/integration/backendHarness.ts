/**
 * 联调测试用：以子进程启动真实的 Fastify 后端（backend/src/index.ts，经 tsx），
 * 以及可选的上游测试替身（backend/scripts/fake-upstream.mjs）。只在 node 环境的 *.live.test.ts 里使用。
 */
import {spawn, type ChildProcess} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const BACKEND = resolve(import.meta.dirname, '../../../../../backend');
const TSX = join(BACKEND, 'node_modules/tsx/dist/cli.mjs');

export const freePort = (): Promise<number> =>
  new Promise((ok, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as {port: number}).port;
      s.close(() => ok(port));
    });
  });

const waitFor = async (url: string, timeoutMs = 40_000): Promise<void> => {
  const start = Date.now();
  for (;;) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {
      // 还没起来
    }
    if (Date.now() - start > timeoutMs) throw new Error(`等待 ${url} 超时`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

export type Backend = {
  base: string;
  port: number;
  dbPath: string;
  logs: string[];
  stop(): Promise<void>;
};

/** 启动一个后端进程。env 覆盖默认配置；同一个 dbPath 可用于“重启后恢复”测试。 */
export async function startBackend(env: Record<string, string> = {}, opts: {dbPath?: string; port?: number} = {}): Promise<Backend> {
  const port = opts.port ?? (await freePort());
  const dbPath = opts.dbPath ?? join(mkdtempSync(join(tmpdir(), 'qilv-it-')), 'kanshan.db');
  const logs: string[] = [];
  const child: ChildProcess = spawn(process.execPath, [TSX, 'src/index.ts'], {
    cwd: BACKEND,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      KANSHAN_MODE: 'mock',
      HOST: '127.0.0.1',
      PORT: String(port),
      DATABASE_PATH: dbPath,
      LOG_LEVEL: 'warn',
      BACKGROUND_JOBS: 'false',
      RATE_LIMIT_PER_MINUTE: '10000',
      SESSION_RATE_LIMIT_PER_MINUTE: '10000',
      SSE_KEEPALIVE_MS: '200',
      // 不继承开发机上可能存在的真实密钥：联调只用 mock 或本机替身
      ZHIHU_ACCESS_SECRET: '',
      DEEPSEEK_API_KEY: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (d) => logs.push(String(d)));
  child.stderr?.on('data', (d) => logs.push(String(d)));
  const exited = new Promise<void>((r) => child.once('exit', () => r()));
  const base = `http://127.0.0.1:${port}`;
  try {
    // 进程提前退出（例如配置错误）就立即失败，不等满超时
    await Promise.race([
      waitFor(`${base}/api/v1/health`),
      exited.then(() => {
        throw new Error('后端进程提前退出');
      }),
    ]);
  } catch (err) {
    child.kill();
    throw new Error(`${(err as Error).message}\n${logs.join('')}`);
  }
  return {
    base,
    port,
    dbPath,
    logs,
    stop: async () => {
      if (child.exitCode === null) child.kill('SIGTERM');
      await exited;
    },
  };
}

export type Upstream = {base: string; control(mode: Record<string, unknown>): Promise<void>; stop(): Promise<void>};

export async function startFakeUpstream(): Promise<Upstream> {
  const port = await freePort();
  const child = spawn(process.execPath, [join(BACKEND, 'scripts/fake-upstream.mjs'), String(port)], {cwd: BACKEND, stdio: ['ignore', 'pipe', 'pipe']});
  const exited = new Promise<void>((r) => child.once('exit', () => r()));
  const base = `http://127.0.0.1:${port}`;
  await waitFor(`${base}/__stats`);
  return {
    base,
    control: async (mode) => {
      await fetch(`${base}/__control`, {method: 'POST', body: JSON.stringify(mode)});
    },
    stop: async () => {
      child.kill();
      await exited;
    },
  };
}

/** 后端 live 模式接本机替身所需的配置（替身地址只允许 127.0.0.1，非生产环境） */
export const liveWithUpstream = (u: Upstream): Record<string, string> => ({
  KANSHAN_MODE: 'live',
  ZHIHU_API_BASE: u.base,
  DEEPSEEK_API_BASE: u.base,
  ZHIHU_ACCESS_SECRET: 'it-fake-zhihu-secret',
  DEEPSEEK_API_KEY: 'it-fake-deepseek-key',
});
