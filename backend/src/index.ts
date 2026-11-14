/** 生产 / 开发入口：读取配置 → 组装应用 → 监听端口；收到 SIGINT/SIGTERM 时优雅关闭。 */
import { buildApp } from './app.js';
import { ConfigError, describeConfig, loadConfig, loadDotEnv } from './core/config.js';

async function main(): Promise<void> {
  loadDotEnv();
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`配置错误：${err.message}`);
      process.exit(1);
    }
    throw err;
  }
  const app = await buildApp({ config });
  app.log.info(describeConfig(config), 'config loaded');
  if (config.mode === 'mock') app.log.warn('KANSHAN_MODE=mock：所有业务数据均为演示数据（dataMode=mock）');

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((err: unknown) => {
  console.error('启动失败', err instanceof Error ? err.message : err);
  process.exit(1);
});
