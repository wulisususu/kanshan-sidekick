/**
 * 手动生成一次高赞题包（运维 / 演示前预热）：npm run pack:build。
 * 需要 KANSHAN_MODE=live 且配置 ZHIHU_ACCESS_SECRET；每题消耗 1 次 zhihu_search。只打印统计，不打印密钥或上游原文。
 */
import { assertNodeVersion, ConfigError, loadConfig, loadDotEnv } from '../core/config.js';

async function main(): Promise<void> {
  assertNodeVersion();
  loadDotEnv();
  const config = loadConfig();
  if (config.mode !== 'live' || !config.zhihu.accessSecret) throw new ConfigError('需要 KANSHAN_MODE=live 并配置 ZHIHU_ACCESS_SECRET 才能生成真实题包');
  const { openDatabase, runMigrations, coreMigrations } = await import('../core/db.js');
  const { systemClock } = await import('../core/http.js');
  const { QuotaManager } = await import('../core/quota.js');
  const { defaultZhihu } = await import('../app.js');
  const { buildQuestionPack, highVoteMigrations, PackStore } = await import('../features/high-vote-game/index.js');
  const { quickAskMigrations } = await import('../features/quick-ask/index.js');
  const { PackRefreshJob } = await import('./pack-refresh.js');

  const db = openDatabase(config.databasePath);
  runMigrations(db, [...coreMigrations, ...highVoteMigrations, ...quickAskMigrations]);
  const quota = new QuotaManager(db, systemClock, config.quota);
  const zhihu = defaultZhihu(config);
  let report: unknown = null;
  const job = new PackRefreshJob({
    store: new PackStore(db, systemClock),
    clock: systemClock,
    intervalMs: Math.max(1, config.jobs.packRefreshHours) * 3600_000,
    build: () =>
      buildQuestionPack(
        // 手动生成不读热榜（避免额外消耗热榜额度），只用经典问题清单；服务进程内的定时任务会复用热榜缓存。
        { zhihu, quota, now: () => Date.now() },
        { maxQuestions: config.jobs.packMaxQuestions, onReport: (r) => (report = r) },
      ),
  });
  const outcome = await job.runOnce(true);
  console.log(JSON.stringify({ outcome, report }, null, 2));
  db.close();
  if (outcome.status === 'failed') process.exit(1);
}

main().catch((err: unknown) => {
  console.error(err instanceof ConfigError ? `配置错误：${err.message}` : `生成失败：${err instanceof Error ? err.name : typeof err}`);
  process.exit(1);
});
