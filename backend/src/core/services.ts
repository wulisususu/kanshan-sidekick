/**
 * 服务容器：app.ts 组装一次，挂到 Fastify 实例上，路由通过 req.server.* 取用。
 * 测试可以替换任意一项（例如注入假的 ZhihuPort、固定时钟）。
 */
import type { AppConfig } from './config.js';
import type { Contract } from './contract.js';
import type { Db } from './db.js';
import type { DecisionEnginePort, QilvJourneyEventEnginePort, QilvNarrationEnginePort, QuickAskEnginePort } from './engines.js';
import type { Clock } from './http.js';
import type { IdempotencyStore } from './idempotency.js';
import type { MockData, MockProfile } from './mock.js';
import type { MockTransport } from './mock-transport.js';
import type { ModelPort } from './model/port.js';
import type { QuotaManager } from './quota.js';
import type { AppSession, SessionStore } from './session.js';
import type { SnapshotStore } from './cache.js';
import type { TaskRuntime } from './tasks/runtime.js';
import type { DataMode, FeatureFlags } from './types.js';
import type { ZhihuPort } from './zhihu/port.js';

export interface LiveEngines {
  /** 真实随手问引擎（需要知乎）。未提供时 live 模式下 quickAsk 功能关闭。 */
  ask?: QuickAskEnginePort;
  /** 真实决策引擎（需要知乎 + DeepSeek）。未提供时 live 模式下 decision 功能关闭。 */
  decision?: DecisionEnginePort;
  /** 奇旅景点讲解引擎（需要知乎 + DeepSeek）。未提供时 live 模式下 qilv 功能关闭。 */
  qilvNarration?: QilvNarrationEnginePort;
  /** 奇旅路上事件引擎（B4）。 */
  qilvJourneyEvent?: QilvJourneyEventEnginePort;
}

export interface AppServices {
  config: AppConfig;
  clock: Clock;
  db: Db;
  contract: Contract;
  sessions: SessionStore;
  quota: QuotaManager;
  idempotency: IdempotencyStore;
  tasks: TaskRuntime;
  snapshots: SnapshotStore;
  mock: MockData;
  mockTransport: MockTransport;
  zhihu: ZhihuPort;
  model: ModelPort;
  liveEngines: LiveEngines;
  /** 当前数据模式下各功能是否开放（API-01 features）。 */
  features(mode: Extract<DataMode, 'live' | 'mock'>): FeatureFlags;
}

declare module 'fastify' {
  interface FastifyInstance extends AppServices {}
  interface FastifyRequest {
    appSession: AppSession | null;
    /** Mock 模式下本次请求使用的场景 profile（X-Kanshan-Mock-Scenario 或配置默认值）。 */
    mockProfile: MockProfile | null;
  }
  interface FastifyContextConfig {
    /** 无需匿名会话的公开路由（仅 /sessions、/health）。 */
    public?: boolean;
  }
}
