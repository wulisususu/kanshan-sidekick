/**
 * 组装 Fastify 应用（测试直接调用 buildApp，生产入口见 index.ts）。
 * 路由全部挂在 /api/v1；除 POST /sessions 与 GET /health 外都需要匿名应用会话。
 */
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import type { AppConfig } from './core/config.js';
import { loadContract } from './core/contract.js';
import { coreMigrations, openDatabase, runMigrations, type Migration } from './core/db.js';
import { AppError, toAppError } from './core/errors.js';
import { errorPayload, requestIdFrom, systemClock, type Clock } from './core/http.js';
import { IdempotencyStore } from './core/idempotency.js';
import { newRequestId } from './core/ids.js';
import { safeError } from './core/log.js';
import { loadMockData } from './core/mock.js';
import { MockTransport } from './core/mock-transport.js';
import { modelConfigured, UnconfiguredModel, type ModelPort } from './core/model/port.js';
import { QuotaManager } from './core/quota.js';
import { SessionStore, accessRequired, bearerToken, dataModeOf } from './core/session.js';
import { SnapshotStore } from './core/cache.js';
import type { AppServices, LiveEngines } from './core/services.js';
import { TaskRuntime } from './core/tasks/runtime.js';
import type { ZhihuPort } from './core/zhihu/port.js';
import type { FetchLike } from './core/upstream.js';
import { oauthReady } from './core/config.js';
import { HttpZhihuAdapter } from './core/zhihu/http.js';
import { CachedZhihuSearch } from './core/zhihu/search.js';
import { UnconfiguredZhihuAdapter, zhihuConfigured } from './core/zhihu/unconfigured.js';
import { DeepSeekModel } from './core/model/deepseek.js';
import { LiveQuickAskEngine } from './core/ask/engine.js';
import { LiveDecisionEngine } from './core/decision/engine.js';
import { sessionRoutes } from './routes/sessions.js';
import { systemRoutes } from './routes/system.js';
import { taskRoutes } from './routes/tasks.js';
import { createLiveBriefService, dailyBriefRoutes } from './features/daily-brief/index.js';
import { buildQuestionPack, highVoteRoutes, highVoteMigrations, PackStore } from './features/high-vote-game/index.js';
import { quickAskMigrations, quickAskRoutes } from './features/quick-ask/index.js';
import { decisionRoutes } from './features/decision/index.js';
import { qilvRoutes } from './features/qilv/routes.js';
import { createQilvNarrationEngine } from './features/qilv/narration.js';
import { createQilvCatalog, type QilvCatalogData } from './features/qilv/catalog.js';
import { QILV_CATALOG_DATA } from './features/qilv/catalog.generated.js';
import { qilvMigrations, releaseStaleGeneratingEvents } from './features/qilv/journey-store.js';
import { ZhihuAccountService, zhihuAccountMigrations, zhihuAccountRoutes } from './features/zhihu-account/index.js';
import { PackRefreshJob } from './jobs/pack-refresh.js';
import { QuotaCalibrationJob } from './jobs/quota-calibration.js';

export const MOCK_SCENARIO_HEADER = 'x-kanshan-mock-scenario';

/** 日志里的请求地址：知乎授权相关路径去掉 query（授权码、一次性入口凭据）。 */
export function scrubUrl(url: string): string {
  const i = url.indexOf('?');
  if (i < 0 || !url.slice(0, i).includes('/zhihu/oauth/')) return url;
  return `${url.slice(0, i)}?[redacted]`;
}

/** V1.2 §5.3：决策证据集按查询缓存 6 小时。 */
const DECISION_SEARCH_TTL_MS = 6 * 3600_000;

export interface BuildOptions {
  config: AppConfig;
  clock?: Clock;
  zhihu?: ZhihuPort;
  model?: ModelPort;
  liveEngines?: LiveEngines;
  /** 额外迁移（测试或后续模块）。 */
  migrations?: Migration[];
  /** 日志输出流（测试用于检查日志脱敏）。 */
  logStream?: NodeJS.WritableStream;
  /** 知乎 OAuth / 用户数据接口的 fetch（测试替身）。 */
  zhihuAccountFetch?: FetchLike;
  /** 奇旅城市目录（测试注入虚拟城市用）；默认取 contracts/qilv/catalog.json 生成的注册表。 */
  qilvCatalog?: QilvCatalogData;
}

/** live 模式且配置了 Access Secret 时接入真实知乎；mock 模式绝不构造真实适配器（避免演示数据混入真实调用）。 */
export function defaultZhihu(config: AppConfig): ZhihuPort {
  if (config.mode !== 'live' || !config.zhihu.accessSecret) return new UnconfiguredZhihuAdapter();
  return new HttpZhihuAdapter({ baseUrl: config.zhihu.baseUrl, accessSecret: config.zhihu.accessSecret });
}

export function defaultModel(config: AppConfig): ModelPort {
  if (config.mode !== 'live' || !config.deepseek.apiKey) return new UnconfiguredModel();
  return new DeepSeekModel({ baseUrl: config.deepseek.baseUrl, apiKey: config.deepseek.apiKey, model: config.deepseek.model });
}

export async function buildApp(opts: BuildOptions): Promise<FastifyInstance> {
  const { config } = opts;
  const clock = opts.clock ?? systemClock;
  const contract = loadContract(config.contractsDir);
  const mock = loadMockData(config.contractsDir);
  mock.profile(config.mockScenario); // 启动时校验默认场景名

  const db = openDatabase(config.databasePath);
  runMigrations(db, [...coreMigrations, ...highVoteMigrations, ...quickAskMigrations, ...zhihuAccountMigrations, ...qilvMigrations, ...(opts.migrations ?? [])]);

  const app = Fastify({
    logger: {
      level: config.logLevel,
      ...(opts.logStream ? { stream: opts.logStream } : {}),
      redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'headers.authorization'], censor: '[redacted]' },
      // 知乎授权回调的 query 里有授权码、浏览器入口里有一次性 k：这两类地址的 query 一律不进日志。
      serializers: {
        req: (req: { method: string; url: string; hostname?: string; ip?: string }) => ({ method: req.method, url: scrubUrl(req.url), hostname: req.hostname, remoteAddress: req.ip }),
      },
    },
    genReqId: (req) => requestIdFrom(req.headers['x-request-id'], newRequestId),
    requestIdHeader: false,
    trustProxy: config.trustedProxies.length ? config.trustedProxies : false,
    bodyLimit: 64 * 1024,
    routerOptions: { ignoreTrailingSlash: true },
  });

  const zhihu = opts.zhihu ?? defaultZhihu(config);
  const model = opts.model ?? defaultModel(config);
  const quota = new QuotaManager(db, clock, config.quota);
  // 真实随手问引擎依赖知乎（直答 + 来源搜索）；DeepSeek 只是降级路径，未配置时没有降级。
  const qilvCatalog = createQilvCatalog(opts.qilvCatalog ?? QILV_CATALOG_DATA);
  const liveEngines: LiveEngines = {
    ask:
      opts.liveEngines?.ask ??
      (zhihuConfigured(zhihu) ? new LiveQuickAskEngine({ zhihu, model, quota, clock, search: new CachedZhihuSearch({ zhihu, quota, clock }) }) : undefined),
    // 真实决策引擎同时依赖知乎搜索（证据）和通用模型（结构化分析）；缺一个就关闭，不用演示数据顶替。
    decision:
      opts.liveEngines?.decision ??
      (zhihuConfigured(zhihu) && modelConfigured(model)
        ? new LiveDecisionEngine({
            model,
            quota,
            clock,
            search: new CachedZhihuSearch({ zhihu, quota, clock }, DECISION_SEARCH_TTL_MS),
            log: app.log.child({ module: 'decision' }),
            verifyTimeoutMs: config.decision.verifyTimeoutMs,
          })
        : undefined),
    // 奇旅讲解引擎（B2）：知乎检索 + 模型改写，缺一即关闭（features.qilv 随之 false）。
    qilvNarration:
      opts.liveEngines?.qilvNarration ??
      (zhihuConfigured(zhihu) && modelConfigured(model)
        ? createQilvNarrationEngine({ search: new CachedZhihuSearch({ zhihu, quota, clock }), model, quota, clock, catalog: qilvCatalog })
        : undefined),
  };
  const tasks = new TaskRuntime({
    db,
    clock,
    eventRetentionMs: config.taskEventRetentionMinutes * 60_000,
    taskRetentionMs: config.taskRetentionHours * 3600_000,
    validateEvent:
      config.env === 'production'
        ? undefined
        : (env) => {
            const r = contract.validate('TaskEventEnvelope', env);
            return r.ok ? null : JSON.stringify(r.errors);
          },
    // 只记录脱敏字段：异常消息可能包含上游请求内容、用户问题或密钥。
    onEngineError: (taskId, err) => {
      // 预期内的降级（AppError，例如直答与搜索都不可用）只记 warn；未知异常记 error。都只记录脱敏字段。
      if (err instanceof AppError) app.log.warn({ taskId, code: err.code }, 'task degraded');
      else app.log.error({ taskId, err: safeError(err) }, 'task engine failed');
    },
  });

  const services: AppServices = {
    config,
    clock,
    db,
    contract,
    sessions: new SessionStore(db, clock, config.sessionTtlMinutes * 60_000, config.sessionRenewGraceHours * 3600_000),
    quota,
    idempotency: new IdempotencyStore(db, clock),
    tasks,
    snapshots: new SnapshotStore(db),
    mock,
    mockTransport: new MockTransport(mock.transport.disconnectAfterEvents),
    zhihu,
    model,
    liveEngines,
    features: (mode) =>
      mode === 'mock'
        ? { dailyBrief: true, highVote: true, quickAsk: true, decision: true, oauth: true, qilv: true }
        : {
            dailyBrief: true,
            highVote: true,
            quickAsk: Boolean(liveEngines.ask),
            decision: Boolean(liveEngines.decision),
            oauth: oauthReady(config),
            // 奇旅（V1.3）：讲解与事件都要知乎检索 + 模型，两者可用才开放
            qilv: Boolean(liveEngines.qilvNarration),
          },
  };
  for (const [k, v] of Object.entries(services)) app.decorate(k, v);
  app.decorateRequest('appSession', null);
  app.decorateRequest('mockProfile', null);

  app.setValidatorCompiler(contract.validatorCompiler);

  app.setErrorHandler((err: FastifyError | AppError, req, reply) => {
    let e: AppError;
    if (err instanceof AppError) e = err;
    else if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
      // Fastify 自身的 4xx：JSON 解析失败、Content-Type 不支持、请求体过大等。
      e = new AppError('VALIDATION_ERROR', { message: err.statusCode === 413 ? '请求体过大' : '请求格式不正确' });
    } else e = toAppError(err);
    // 预期内的降级（503 等 AppError）只记 warn，不打堆栈；未知异常记 error（仅服务端日志，响应已脱敏）。
    if (!(err instanceof AppError) && e.status >= 500) req.log.error({ err: safeError(err) }, 'request failed');
    else if (e.status >= 500) req.log.warn({ code: e.code }, 'request degraded');
    if (e.retryAfterSec !== undefined) reply.header('Retry-After', String(e.retryAfterSec));
    return reply.code(e.status).send(errorPayload(req, e, clock));
  });

  app.setNotFoundHandler((req, reply) => {
    const e = new AppError('VALIDATION_ERROR', { message: '接口不存在', details: [{ field: 'path', reason: 'not_found' }] });
    return reply.code(404).send(errorPayload(req, e, clock));
  });

  await app.register(rateLimit, {
    max: config.rateLimitPerMinute,
    timeWindow: 60_000,
    errorResponseBuilder: (_req, ctx) => new AppError('RATE_LIMITED', { retryAfterSec: Math.max(1, Math.ceil(ctx.ttl / 1000)) }),
  });

  // 匿名会话鉴权 + Mock 场景解析（在 Schema 校验之前，未登录先 401）。
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/v1/')) return;
    if (!req.routeOptions.config?.public) {
      const token = bearerToken(req);
      const session = token ? services.sessions.verify(token) : null;
      if (!session) throw new AppError('AUTH_REQUIRED');
      // 体验码停用后立即生效：用它领取的会话不能再访问任何需授权接口
      if (config.access.required && !(session.accessLabel && config.access.codes.some((c) => c.label === session.accessLabel))) throw accessRequired();
      req.appSession = session;
    }
    if (dataModeOf(req) === 'mock') {
      // 场景请求头只供开发和测试：生产环境（例如 live 服务器上开放的演示会话）一律忽略，只用配置的默认场景。
      const raw = config.env === 'production' ? undefined : req.headers[MOCK_SCENARIO_HEADER];
      const name = (Array.isArray(raw) ? raw[0] : raw) ?? config.mockScenario;
      try {
        req.mockProfile = mock.profile(name);
      } catch {
        throw new AppError('VALIDATION_ERROR', { message: `未知 Mock 场景：${name}`, details: [{ field: MOCK_SCENARIO_HEADER, reason: 'invalid_value' }] });
      }
    }
  });

  const zhihuAccount = new ZhihuAccountService(config, db, () => clock.now(), opts.zhihuAccountFetch);

  // 看山报的真实服务只建一份：路由与题包调度共用同一份热榜缓存（题包选题不额外刷热榜）。
  const liveBrief = createLiveBriefService(services);

  await app.register(
    async (api) => {
      await api.register(sessionRoutes);
      await api.register(systemRoutes);
      await api.register(taskRoutes);
      await api.register(dailyBriefRoutes, { live: liveBrief });
      await api.register(highVoteRoutes);
      await api.register(quickAskRoutes);
      await api.register(decisionRoutes);
      await api.register(qilvRoutes, { catalog: qilvCatalog });
      await api.register(zhihuAccountRoutes, { service: zhihuAccount });
    },
    { prefix: '/api/v1' },
  );

  const recovered = tasks.recoverInterrupted();
  if (recovered) app.log.warn({ recovered }, 'marked interrupted tasks as failed');
  // 中断任务对应的奇旅事件不可能再生成：释放 generating 占用的路段主题（否则重启后一直 409）。
  const releasedQilvEvents = releaseStaleGeneratingEvents(db);
  if (releasedQilvEvents) app.log.warn({ released: releasedQilvEvents }, 'released interrupted qilv events');

  const maintenance = setInterval(() => {
    try {
      tasks.prune();
      services.sessions.purgeExpired();
      services.idempotency.purge();
      zhihuAccount.live?.store.purge();
    } catch (err) {
      app.log.error({ err }, 'maintenance failed');
    }
  }, 5 * 60_000);
  maintenance.unref();

  // 后台任务：只在 live 模式、接入了真实知乎、且未关闭时运行（测试环境默认关闭）。
  const jobs: { stop(): unknown }[] = [];
  if (config.mode === 'live' && config.jobs.enabled && zhihuConfigured(zhihu)) {
    if (config.jobs.packRefreshHours > 0) {
      const packJob = new PackRefreshJob({
        store: new PackStore(db, clock),
        clock,
        intervalMs: config.jobs.packRefreshHours * 3600_000,
        log: app.log,
        build: () =>
          buildQuestionPack(
            {
              zhihu,
              quota,
              now: () => clock.now(),
              hotTopics: async () => (await liveBrief.getBrief(30)).data.items.map((t) => ({ title: t.title, questionId: t.questionId })),
            },
            { maxQuestions: config.jobs.packMaxQuestions, onReport: (report) => app.log.info({ report }, 'high-vote pack report') },
          ),
      });
      packJob.start();
      jobs.push(packJob);
    }
    if (config.jobs.quotaCalibrationMinutes > 0) {
      const calibration = new QuotaCalibrationJob(zhihu, quota, config.jobs.quotaCalibrationMinutes * 60_000, app.log);
      calibration.start();
      jobs.push(calibration);
    }
  }

  app.addHook('onClose', async () => {
    await Promise.all(jobs.map((j) => j.stop()));
    clearInterval(maintenance);
    tasks.shutdown();
    db.close();
  });

  return app;
}
