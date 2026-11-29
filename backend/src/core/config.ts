/**
 * 配置管理：只从环境变量读取（可选加载 backend/.env）。
 * 密钥用 Secret 包装，toString / JSON 序列化都不会泄露原值；日志、响应、错误信息中只能出现 "[configured]"。
 */
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertUpstreamBase } from './upstream.js';

export type DataMode = 'live' | 'cache' | 'mock';
export type ServerMode = 'mock' | 'live';

export class Secret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  /** 只在调用上游时取值，取出的值不得写入日志或响应。 */
  reveal(): string {
    return this.#value;
  }
  toString(): string {
    return '[secret]';
  }
  toJSON(): string {
    return '[secret]';
  }
  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return '[secret]';
  }
}

export interface QuotaLimits {
  zhihuSearch: number;
  hotList: number;
  questionDiscovery: number;
  zhihuDirect: number;
  zhihuDirectDevice: number;
  generalModel: number;
  /**
   * 匿名公开模式的防刷配额（按会话的计数主体：有体验码按体验码，否则按 deviceId；只在真实数据时扣）。
   * 全局硬封顶仍是上面的上游资源（generalModel / zhihuSearch / zhihuDirect）。
   */
  askDevice: number;
  planDevice: number;
  decisionDevice: number;
  /** 同一出口 IP 每天能创建的 AI 任务总数（防止换 deviceId 绕过单设备额度；按 NAT / 场馆网络留足余量）。 */
  aiTasksPerIp: number;
}

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  version: string;
  host: string;
  port: number;
  logLevel: string;
  /** mock：所有业务数据来自 contracts/mock（dataMode=mock）；live：走真实适配器（尚未接入的能力返回明确错误）。 */
  mode: ServerMode;
  /** live 模式下是否允许会话以 demoMode=true 申请演示数据（规范 2.3：默认关闭）。 */
  allowDemoSessions: boolean;
  mockScenario: string;
  /** Mock 事件脚本时间轴倍率；1 为原速，测试可设 0.01。 */
  mockTimeScale: number;
  databasePath: string;
  contractsDir: string;
  sessionTtlMinutes: number;
  /** 会话过期后仍可凭旧 token 续期（继承任务归属）的时长。 */
  sessionRenewGraceHours: number;
  rateLimitPerMinute: number;
  /** POST /sessions 单独的每 IP 每分钟上限（体验码不能被反复猜）。 */
  sessionRateLimitPerMinute: number;
  /** 创建 AI 任务的接口（随手问、拿主意的计划 / 分析 / 深入）每 IP 每分钟上限。 */
  taskRateLimitPerMinute: number;
  /**
   * 体验码访问控制。默认关闭（公开免码：下载即用，靠单设备 / 单 IP / 全局三层配额防刷）；
   * 需要时在服务器上设 REQUIRE_ACCESS_CODE=true 应急收紧。codes 只含摘要（ACCESS_CODES="标签:sha256,…"）。
   */
  access: {
    required: boolean;
    codes: { label: string; hash: string }[];
  };
  /** 明确可信的反向代理 IP 或 CIDR；空数组表示忽略所有代理转发头。 */
  trustedProxies: string[];
  sseKeepAliveMs: number;
  /** 任务结束后事件日志保留时长；超过后 Last-Event-ID 续传返回 409 EVENT_CURSOR_EXPIRED。 */
  taskEventRetentionMinutes: number;
  /** 任务快照保留时长；超过后 GET 返回 404 TASK_NOT_FOUND。 */
  taskRetentionHours: number;
  quota: {
    timeZone: string;
    reserveRatio: number;
    reserveMin: number;
    limits: QuotaLimits;
  };
  zhihu: {
    baseUrl: string;
    accessSecret: Secret | null;
  };
  deepseek: {
    baseUrl: string;
    model: string;
    apiKey: Secret | null;
  };
  /**
   * 知乎账号绑定（OAuth）。默认关闭：官方回调实测不返 state、没有撤销 / 刷新接口，需要显式开启。
   * 开启后还要求 App ID / App Key / 已登记的 HTTPS 回调 / token 加密密钥 / Access Secret 齐全才对外开放。
   */
  zhihuOAuth: {
    enabled: boolean;
    appId: string | null;
    appKey: Secret | null;
    /** 赛事页面登记的回调地址；路径必须以 /api/v1/zhihu/oauth/callback 结尾（可以带反向代理前缀）。 */
    redirectUri: string | null;
    /** 授权页、token 交换、用户基础信息所在域（默认 https://openapi.zhihu.com）。 */
    baseUrl: string;
    /** 用户 OAuth token 落库加密用的 32 字节密钥（base64）。 */
    tokenKey: Secret | null;
    /**
     * 回调不带 state 时是否接受（默认 false = 拒绝）。只有官方确认不支持 state、且负责人书面接受
     * “回调路径 Cookie + 用户确认账号”的剩余风险后才能打开；打开时启动会给出警告。
     */
    allowMissingState: boolean;
  };
  /** 帮我拿主意：语义核对单次调用的超时（毫秒）。 */
  decision: {
    verifyTimeoutMs: number;
  };
  /** 后台任务（只在 live 模式且已配置知乎时运行；测试环境默认关闭）。 */
  jobs: {
    enabled: boolean;
    /** 高赞题包刷新间隔（小时），0 表示不自动刷新。 */
    packRefreshHours: number;
    /** 每次生成题包最多搜索多少个问题（V1.2：每日 30–50 个）。 */
    packMaxQuestions: number;
    /** 官方 quota 校准间隔（分钟），0 表示不校准。 */
    quotaCalibrationMinutes: number;
  };
}

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {}

/**
 * 后端要求的最低 Node.js 版本（node:sqlite 无需实验参数即可使用）。
 * 必须与 package.json 的 engines.node（>=22.13.0）和 README 保持一致，config.test.ts 会校验三处。
 */
export const MIN_NODE_VERSION = '22.13.0';

/** 启动时的环境检查：Node.js 版本低于 MIN_NODE_VERSION 时抛 ConfigError。 */
export function assertNodeVersion(version: string = process.versions.node): void {
  const parse = (v: string) => v.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [have, need] = [parse(version), parse(MIN_NODE_VERSION)];
  for (let i = 0; i < 3; i++) {
    const a = have[i] ?? 0;
    const b = need[i] ?? 0;
    if (a !== b) {
      if (a > b) return;
      throw new ConfigError(`需要 Node.js ${MIN_NODE_VERSION} 或更高版本，当前是 ${version}`);
    }
  }
}

function str(env: Env, key: string, fallback: string): string {
  const v = env[key]?.trim();
  return v ? v : fallback;
}

function int(env: Env, key: string, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`${key} 必须是 ${min}–${max} 的整数`);
  return n;
}

function num(env: Env, key: string, fallback: number, min: number, max: number): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) throw new ConfigError(`${key} 必须是 ${min}–${max} 的数字`);
  return n;
}

function bool(env: Env, key: string, fallback: boolean): boolean {
  const raw = env[key]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new ConfigError(`${key} 必须是 true 或 false`);
}

function secret(env: Env, key: string): Secret | null {
  const v = env[key]?.trim();
  return v ? new Secret(v) : null;
}

function path(env: Env, key: string, fallback: string): string {
  const v = str(env, key, fallback);
  if (v === ':memory:') return v;
  return isAbsolute(v) ? v : resolve(packageRoot, v);
}

function upstreamBase(env: Env, key: string, fallback: string): string {
  const v = str(env, key, fallback);
  try {
    return assertUpstreamBase(v, key);
  } catch (err) {
    throw new ConfigError(err instanceof Error ? err.message : `${key} 不合法`);
  }
}

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function trustedProxies(env: Env): string[] {
  const value = env.TRUSTED_PROXIES?.trim();
  if (!value) return [];
  return value.split(',').map((item) => {
    const entry = item.trim();
    const parts = entry.split('/');
    const family = isIP(parts[0] ?? '');
    const prefix = parts[1];
    const maxPrefix = family === 4 ? 32 : 128;
    if (
      !family ||
      parts.length > 2 ||
      (prefix !== undefined && (!/^[1-9]\d*$/.test(prefix) || Number(prefix) > maxPrefix))
    ) {
      throw new ConfigError('TRUSTED_PROXIES 必须是逗号分隔的可信代理 IP 或 CIDR，不能使用全网');
    }
    return entry;
  });
}

/** 回调路径固定挂在本服务的 /api/v1/zhihu/oauth/callback；反向代理可以加前缀，但必须原样转发这一段。 */
export const OAUTH_CALLBACK_SUFFIX = '/api/v1/zhihu/oauth/callback';

function oauthAppId(env: Env): string | null {
  const v = env.ZHIHU_OAUTH_APP_ID?.trim();
  if (!v) return null;
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(v)) throw new ConfigError('ZHIHU_OAUTH_APP_ID 格式不正确');
  return v;
}

function redirectUri(env: Env, nodeEnv: string): string | null {
  const v = env.ZHIHU_OAUTH_REDIRECT_URI?.trim();
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw new ConfigError('ZHIHU_OAUTH_REDIRECT_URI 不是合法的 URL');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && nodeEnv !== 'production')) {
    throw new ConfigError('ZHIHU_OAUTH_REDIRECT_URI 必须是 https（仅开发 / 测试的本机回环地址允许 http）');
  }
  if (url.username || url.password || url.hash) throw new ConfigError('ZHIHU_OAUTH_REDIRECT_URI 不能包含账号信息或 #片段');
  if (!url.pathname.endsWith(OAUTH_CALLBACK_SUFFIX)) throw new ConfigError(`ZHIHU_OAUTH_REDIRECT_URI 的路径必须以 ${OAUTH_CALLBACK_SUFFIX} 结尾`);
  // 原样保存：构造授权地址和交换 token 必须用与登记值完全相同的字符串（含尾部斜杠、固定 query）。
  return v;
}

function tokenKey(env: Env): Secret | null {
  const v = env.ZHIHU_OAUTH_TOKEN_KEY?.trim();
  if (!v) return null;
  const buf = Buffer.from(v, 'base64');
  if (buf.length !== 32) throw new ConfigError('ZHIHU_OAUTH_TOKEN_KEY 必须是 32 字节随机数的 base64（例如 openssl rand -base64 32）');
  return new Secret(v);
}

/** ACCESS_CODES="judge-1:<sha256 hex>,judge-2:<sha256 hex>"：只放摘要，不放体验码原文。 */
function accessCodes(env: Env): { label: string; hash: string }[] {
  const raw = env.ACCESS_CODES?.trim();
  if (!raw) return [];
  const out: { label: string; hash: string }[] = [];
  const labels = new Set<string>();
  for (const item of raw.split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([A-Za-z0-9_-]{1,32}):([0-9a-f]{64})$/.exec(item);
    if (!m) throw new ConfigError('ACCESS_CODES 格式应为 标签:sha256摘要（64 位小写十六进制），多个用逗号分隔');
    if (labels.has(m[1]!)) throw new ConfigError(`ACCESS_CODES 里标签重复：${m[1]}`);
    labels.add(m[1]!);
    out.push({ label: m[1]!, hash: m[2]! });
  }
  return out;
}

/** 账号绑定还缺哪些配置（只返回变量名，不含值）。 */
export function oauthMissing(c: AppConfig): string[] {
  const o = c.zhihuOAuth;
  const out: string[] = [];
  if (!o.enabled) out.push('ZHIHU_OAUTH_ENABLED');
  if (!o.appId) out.push('ZHIHU_OAUTH_APP_ID');
  if (!o.appKey) out.push('ZHIHU_OAUTH_APP_KEY');
  if (!o.redirectUri) out.push('ZHIHU_OAUTH_REDIRECT_URI');
  if (!o.tokenKey) out.push('ZHIHU_OAUTH_TOKEN_KEY');
  if (!c.zhihu.accessSecret) out.push('ZHIHU_ACCESS_SECRET');
  return out;
}

/** live 模式下账号绑定是否对外开放。 */
export const oauthReady = (c: AppConfig): boolean => c.mode === 'live' && oauthMissing(c).length === 0;

export function loadConfig(env: Env = process.env): AppConfig {
  const nodeEnv = str(env, 'NODE_ENV', 'development');
  if (!['development', 'test', 'production'].includes(nodeEnv)) throw new ConfigError('NODE_ENV 必须是 development、test 或 production');
  const mode = str(env, 'KANSHAN_MODE', 'mock');
  if (mode !== 'mock' && mode !== 'live') throw new ConfigError('KANSHAN_MODE 必须是 mock 或 live');
  const timeZone = str(env, 'QUOTA_TIME_ZONE', 'Asia/Shanghai');
  if (!validTimeZone(timeZone)) throw new ConfigError('QUOTA_TIME_ZONE 不是有效的 IANA 时区');

  const config: AppConfig = {
    env: nodeEnv as AppConfig['env'],
    version: str(env, 'KANSHAN_VERSION', '0.1.0'),
    host: str(env, 'HOST', '127.0.0.1'),
    port: int(env, 'PORT', 8787, 0, 65535),
    logLevel: str(env, 'LOG_LEVEL', nodeEnv === 'test' ? 'silent' : 'info'),
    mode,
    allowDemoSessions: bool(env, 'ALLOW_DEMO_SESSIONS', false),
    mockScenario: str(env, 'KANSHAN_MOCK_SCENARIO', 'default'),
    mockTimeScale: num(env, 'KANSHAN_MOCK_TIME_SCALE', 1, 0, 10),
    databasePath: path(env, 'DATABASE_PATH', 'data/kanshan.db'),
    contractsDir: path(env, 'KANSHAN_CONTRACTS_DIR', '../contracts'),
    sessionTtlMinutes: int(env, 'SESSION_TTL_MINUTES', 120, 5, 24 * 60),
    sessionRenewGraceHours: int(env, 'SESSION_RENEW_GRACE_HOURS', 24, 1, 24 * 30),
    rateLimitPerMinute: int(env, 'RATE_LIMIT_PER_MINUTE', 120, 1),
    sessionRateLimitPerMinute: int(env, 'SESSION_RATE_LIMIT_PER_MINUTE', 20, 1),
    taskRateLimitPerMinute: int(env, 'TASK_RATE_LIMIT_PER_MINUTE', 30, 1),
    access: {
      required: bool(env, 'REQUIRE_ACCESS_CODE', false),
      codes: accessCodes(env),
    },
    trustedProxies: trustedProxies(env),
    sseKeepAliveMs: int(env, 'SSE_KEEPALIVE_MS', 15_000, 10),
    taskEventRetentionMinutes: int(env, 'TASK_EVENT_RETENTION_MINUTES', 30, 1),
    taskRetentionHours: int(env, 'TASK_RETENTION_HOURS', 24, 1),
    quota: {
      timeZone,
      reserveRatio: num(env, 'QUOTA_RESERVE_RATIO', 0.2, 0, 1),
      reserveMin: int(env, 'QUOTA_RESERVE_MIN', 5, 0),
      limits: {
        zhihuSearch: int(env, 'QUOTA_ZHIHU_SEARCH', 5000),
        hotList: int(env, 'QUOTA_HOT_LIST', 100),
        questionDiscovery: int(env, 'QUOTA_QUESTION_DISCOVERY', 100),
        zhihuDirect: int(env, 'QUOTA_ZHIHU_DIRECT', 100),
        zhihuDirectDevice: int(env, 'QUOTA_ZHIHU_DIRECT_PER_DEVICE', 5),
        generalModel: int(env, 'QUOTA_GENERAL_MODEL', 500),
        askDevice: int(env, 'QUOTA_ASK_PER_DEVICE', 40),
        planDevice: int(env, 'QUOTA_PLAN_PER_DEVICE', 30),
        decisionDevice: int(env, 'QUOTA_DECISION_PER_DEVICE', 12),
        aiTasksPerIp: int(env, 'QUOTA_AI_TASKS_PER_IP', 600),
      },
    },
    zhihu: {
      baseUrl: upstreamBase(env, 'ZHIHU_API_BASE', OFFICIAL_ZHIHU_BASE),
      accessSecret: secret(env, 'ZHIHU_ACCESS_SECRET'),
    },
    deepseek: {
      baseUrl: upstreamBase(env, 'DEEPSEEK_API_BASE', OFFICIAL_DEEPSEEK_BASE),
      model: str(env, 'DEEPSEEK_MODEL', 'deepseek-flash'),
      apiKey: secret(env, 'DEEPSEEK_API_KEY'),
    },
    zhihuOAuth: {
      enabled: bool(env, 'ZHIHU_OAUTH_ENABLED', false),
      appId: oauthAppId(env),
      appKey: secret(env, 'ZHIHU_OAUTH_APP_KEY'),
      redirectUri: redirectUri(env, nodeEnv),
      baseUrl: upstreamBase(env, 'ZHIHU_OAUTH_BASE', OFFICIAL_ZHIHU_OAUTH_BASE),
      tokenKey: tokenKey(env),
      allowMissingState: bool(env, 'ZHIHU_OAUTH_ALLOW_MISSING_STATE', false),
    },
    decision: {
      verifyTimeoutMs: int(env, 'DECISION_VERIFY_TIMEOUT_MS', 45_000, 1_000, 120_000),
    },
    jobs: {
      enabled: bool(env, 'BACKGROUND_JOBS', nodeEnv !== 'test'),
      packRefreshHours: int(env, 'HIGH_VOTE_REFRESH_HOURS', 24, 0, 24 * 7),
      packMaxQuestions: int(env, 'HIGH_VOTE_MAX_QUESTIONS', 40, 1, 50),
      quotaCalibrationMinutes: int(env, 'QUOTA_CALIBRATION_MINUTES', 30, 0, 24 * 60),
    },
  };

  if (config.env === 'production' && config.mode === 'mock') {
    throw new ConfigError('生产环境不能以 KANSHAN_MODE=mock 启动：演示数据不能伪装成真实服务');
  }
  if (config.env === 'production') {
    // 本机 http 只给测试替身用；替身数据一旦进了生产库，就会以 live / cache 的名义返回给用户。
    for (const [key, base] of [['ZHIHU_API_BASE', config.zhihu.baseUrl], ['DEEPSEEK_API_BASE', config.deepseek.baseUrl], ['ZHIHU_OAUTH_BASE', config.zhihuOAuth.baseUrl]] as const) {
      if (!base.startsWith('https://')) throw new ConfigError(`生产环境的 ${key} 必须使用 https：本机 http 地址只用于开发和测试替身`);
    }
  }
  return config;
}

export const OFFICIAL_ZHIHU_BASE = 'https://developer.zhihu.com';
export const OFFICIAL_DEEPSEEK_BASE = 'https://api.deepseek.com';
export const OFFICIAL_ZHIHU_OAUTH_BASE = 'https://openapi.zhihu.com';

/**
 * live 模式下能力不完整时的启动提示（只说缺什么、影响什么，不含密钥值）。mock 模式返回空数组。
 */
export function liveWarnings(c: AppConfig): string[] {
  if (c.mode !== 'live') return [];
  const out: string[] = [];
  if (!c.zhihu.accessSecret) {
    out.push('未配置 ZHIHU_ACCESS_SECRET：今日看山报只能返回 24 小时内的旧缓存，高赞题包不会刷新，随手问和帮我拿主意关闭（FEATURE_DISABLED）');
  }
  if (!c.deepseek.apiKey) {
    out.push('未配置 DEEPSEEK_API_KEY：帮我拿主意（含 30 秒看懂）关闭（FEATURE_DISABLED）；随手问在知乎直答不可用时没有降级回答（只展示来源卡）');
  }
  if (c.zhihu.baseUrl !== OFFICIAL_ZHIHU_BASE) out.push('ZHIHU_API_BASE 不是知乎开放平台官方地址：返回的数据只能用于开发联调');
  if (c.deepseek.baseUrl !== OFFICIAL_DEEPSEEK_BASE) out.push('DEEPSEEK_API_BASE 不是 DeepSeek 官方地址：只能用于开发联调');
  if (c.access.required && c.access.codes.length === 0) out.push('已开启体验码访问控制但 ACCESS_CODES 为空：所有会话申请都会被拒绝（用 deploy/access/codes.sh add <标签> 生成）');
  const q = c.quota.limits;
  if (!c.access.required && (q.askDevice === 0 || q.decisionDevice === 0)) {
    out.push('公开免码模式下单设备额度被设成了 0（QUOTA_ASK_PER_DEVICE / QUOTA_DECISION_PER_DEVICE）：对应功能对所有人都会直接提示额度用完');
  }
  if (!c.jobs.enabled) out.push('BACKGROUND_JOBS 已关闭：高赞题包不会自动刷新，额度不会与官方校准');
  if (c.zhihuOAuth.enabled && !oauthReady(c)) out.push(`知乎账号绑定已开启但缺少配置（${oauthMissing(c).join('、')}），绑定入口保持关闭`);
  if (c.zhihuOAuth.baseUrl !== OFFICIAL_ZHIHU_OAUTH_BASE) out.push('ZHIHU_OAUTH_BASE 不是知乎官方地址：只能用于开发联调');
  if (oauthReady(c) && c.zhihuOAuth.allowMissingState) out.push('ZHIHU_OAUTH_ALLOW_MISSING_STATE=true：回调不带 state 时只靠回调路径 Cookie 与用户确认账号关联请求，无法证明授权码属于本次授权（已知风险，需负责人接受）');
  if (oauthReady(c) && !c.zhihuOAuth.allowMissingState) out.push('知乎账号绑定要求回调带回 state：若知乎不回传 state，所有授权都会被拒绝（这是预期的安全行为）');
  return out;
}

/** 启动时加载 backend/.env（存在才加载，已有环境变量优先）。 */
export function loadDotEnv(file = resolve(packageRoot, '.env')): void {
  if (existsSync(file)) process.loadEnvFile(file);
}

/** 可安全打印的配置摘要：不含密钥值与本机路径。 */
export function describeConfig(c: AppConfig): Record<string, unknown> {
  return {
    env: c.env,
    version: c.version,
    mode: c.mode,
    mockScenario: c.mode === 'mock' ? c.mockScenario : undefined,
    allowDemoSessions: c.allowDemoSessions,
    zhihu: c.zhihu.accessSecret ? 'configured' : 'missing',
    deepseek: c.deepseek.apiKey ? 'configured' : 'missing',
    zhihuOAuth: oauthReady(c) ? 'ready' : c.zhihuOAuth.enabled ? 'incomplete' : 'off',
    accessCodes: c.access.required ? `required (${c.access.codes.length})` : `open (${c.access.codes.length} optional)`,
    perDevice: { ask: c.quota.limits.askDevice, plan: c.quota.limits.planDevice, decision: c.quota.limits.decisionDevice },
    perIp: { aiTasksPerDay: c.quota.limits.aiTasksPerIp, tasksPerMinute: c.taskRateLimitPerMinute },
    quotaTimeZone: c.quota.timeZone,
    backgroundJobs: c.jobs.enabled,
  };
}
