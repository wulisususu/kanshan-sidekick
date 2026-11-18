/**
 * 引擎接口（业务模块调用）。
 *
 * 随手问（规范 API-06）：features/quick-ask 负责请求校验、会话归属、来源卡业务映射；
 * core 负责模型流、SSE、配额降级、任务状态。两者在这里交汇：
 *   quick-ask 路由 → runtime.create({ engine: ctx => askEngine.run(ctx, hooks) })
 * 其中 hooks.selectSources 负责 ZhihuSearchItem → SourceCard（随手问业务模块），引擎只负责调用并推送 ask.sources。
 *
 * 决策台（API-07/08/09）：features/decision 负责请求校验与深入分析的前置检查，core/decision 是真实引擎。
 */
import type { MockData, MockProfile } from './mock.js';
import { scriptEngine } from './tasks/script-engine.js';
import type { TaskContext } from './tasks/types.js';
import type { DecisionDepth, SearchAngle, SourceCard, SourceRef, DecisionSourceContext } from './types.js';
import type { ZhihuSearchItem } from './zhihu/port.js';

export interface AskTaskInput {
  question: string;
  conversationId: string;
  sourceContext: 'pet' | 'panel' | 'handoff';
}

/** 追问上下文中的一轮问答（只保存在服务端，按会话归属隔离）。 */
export interface AskTurn {
  question: string;
  answer: string;
}

/** 一张来源卡及生成它的那一条原始搜索结果（降级回答只能用这条的内容）。 */
export interface SourcePick {
  card: SourceCard;
  item: ZhihuSearchItem;
}

export interface QuickAskHooks {
  /**
   * 把 zhihu_search 结果整理成来源卡（去重、可信 URL、匿名、截断），不得补造字段；
   * 同时带回每张卡对应的原始条目。capturedAt 为这批搜索结果真实的抓取时间（命中缓存时是缓存写入时间，不是“现在”）。
   */
  selectSources(items: ZhihuSearchItem[], question: string, capturedAt: string): SourcePick[];
  /** 可选：同一会话此前已完成的问答，供追问传递上下文；按时间顺序、已截断。 */
  history?(conversationId: string): AskTurn[];
  /** 可选：回答完成后记录本轮问答。只在回答 completed 时调用。 */
  recordTurn?(turn: { conversationId: string; taskId: string; question: string; answer: string; provider: 'zhihu-direct' | 'general-model' }): void;
}

export interface QuickAskEnginePort {
  run(ctx: TaskContext<AskTaskInput>, hooks: QuickAskHooks): Promise<void>;
}

/** 奇旅 V1.3：景点讲解任务输入（B2 实现；知乎检索 → 润色 → qilv.line/qilv.sources）。 */
export interface QilvNarrationInput {
  sceneId: string;
}

export interface QilvNarrationEnginePort {
  run(ctx: TaskContext<QilvNarrationInput>): Promise<void>;
}

/** 奇旅 V1.3：路上事件任务输入（B4）。eventRowId 是路由层先建好的事件行（占住主题），引擎回写数据。 */
export interface QilvJourneyEventInput {
  journeyId: string;
  legIndex: number;
  eventRowId: string;
  theme: 'scenery' | 'people' | 'food' | 'condition' | 'incident';
  excludeEventIds: string[];
  transportRaw: string;
  regionHint: string;
}

export interface QilvJourneyEventEnginePort {
  run(ctx: TaskContext<QilvJourneyEventInput>): Promise<void>;
}

export interface DecisionTaskInput {
  question: string;
  planId: string | null;
  angles: SearchAngle[];
  depth: DecisionDepth;
  sourceContext: DecisionSourceContext;
  sourceRef: SourceRef | null;
}

export interface DecisionEnginePort {
  /** API-07：生成 2–3 个可编辑检索角度（不发起深度分析）。 */
  plan(input: { question: string; sourceContext: DecisionSourceContext; sourceRef: SourceRef | null }, signal?: AbortSignal): Promise<SearchAngle[]>;
  /** API-08：检索 → 先推证据 → 分析 → 校验 → 报告。推完最后一批 decision.evidence 后必须调用 ctx.markEvidenceComplete()。 */
  run(ctx: TaskContext<DecisionTaskInput>): Promise<void>;
  /** API-09：复用父任务证据做深入分析，不新增知乎调用。 */
  deepen(ctx: TaskContext<DecisionTaskInput>, parent: { evidence: unknown[] }): Promise<void>;
}

/** Mock 引擎：回放共享事件脚本。场景在创建任务时确定，之后不受全局切换影响。 */
export function mockAskEngine(mock: MockData, profile: MockProfile, timeScale: number): QuickAskEnginePort {
  return { run: (ctx) => scriptEngine<AskTaskInput>(mock.askScript(profile), timeScale)(ctx) };
}

export function mockDecisionEngine(mock: MockData, profile: MockProfile, timeScale: number): DecisionEnginePort {
  return {
    plan: async ({ question }) => mock.angles(question),
    run: (ctx) => {
      const script = mock.decisionScript(ctx.input.question, ctx.input.depth, profile, false);
      // 脚本中最后一批证据写入后才算证据集完整（最后一条 search.progress 早于最后一批证据）。
      const lastEvidence = script.map((e) => e.type).lastIndexOf('decision.evidence');
      return scriptEngine<DecisionTaskInput>(script, timeScale, {
        afterEmit: (i, c) => {
          if (i === lastEvidence) c.markEvidenceComplete();
        },
      })(ctx);
    },
    deepen: (ctx) => scriptEngine<DecisionTaskInput>(mock.decisionScript(ctx.input.question, ctx.input.depth, profile, true), timeScale)(ctx),
  };
}
