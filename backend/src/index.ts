/** 生产 / 开发入口：检查 Node 版本 → 读取配置 → 组装应用 → 监听端口；收到 SIGINT/SIGTERM 时优雅关闭。 */
import { assertNodeVersion, ConfigError, describeConfig, liveWarnings, loadConfig, loadDotEnv } from './core/config.js';

async function main(): Promise<void> {
  let config;
  try {
    // 先于加载应用检查版本：app.js 会静态导入 node:sqlite，旧版本 Node 在导入阶段就会报出难懂的错误。
    assertNodeVersion();
    loadDotEnv();
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`配置错误：${err.message}`);
      process.exit(1);
    }
    throw err;
  }
  const { buildApp } = await import('./app.js');
  const app = await buildApp({ config });
  app.log.info(describeConfig(config), 'config loaded');
  if (config.mode === 'mock') app.log.warn('KANSHAN_MODE=mock：所有业务数据均为演示数据（dataMode=mock）');
  for (const warning of liveWarnings(config)) app.log.warn(warning);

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
