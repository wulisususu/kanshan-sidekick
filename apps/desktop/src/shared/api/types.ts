/**
 * 前后端契约类型。
 * 依据：docs/api/刘看山_统一接口规范_V1.0.md（KANS-API-001）。
 * 规范中未给出完整字段的对象（DecisionReport、SourceCard）按 V1.2 第 6.2、9 章暂定，
 * 标注了「暂定」；openapi.yaml 到位后以其为准，不在组件内做临时字段兼容。
 */

export type DataMode = 'live' | 'cache' | 'mock';

export interface ApiMeta {
  requestId: string;
  dataMode?: DataMode;
  servedAt: string;
}

export interface ApiSuccess<T> {
  data: T;
  meta: ApiMeta & { dataMode: DataMode };
}

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'AUTH_REQUIRED'
  | 'FEATURE_DISABLED'
  | 'TASK_NOT_FOUND'
  | 'EVIDENCE_UNAVAILABLE'
  | 'EVENT_CURSOR_EXPIRED'
  | 'QUOTA_EXHAUSTED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'BRIEF_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  /** 未绑定知乎账号 / 尚未确认（契约 V1.2）。 */
  | 'ZHIHU_NOT_BOUND'
  /** 知乎授权已过期或被拒，需要重新授权（契约 V1.2）。 */
  | 'ZHIHU_AUTH_EXPIRED'
  /** 需要有效体验码（缺失、错误或已停用；契约 V1.2）。 */
  | 'ACCESS_CODE_REQUIRED'
  /** 仅客户端：请求未到达服务器（离线、DNS、连接被拒）。 */
  | 'NETWORK_ERROR';

export interface ApiErrorBody {
  code: ApiErrorCode;
  message: string;
  retryable: boolean;
  details?: { field: string; reason: string }[];
  /** 仅客户端：429 时解析自 Retry-After，单位秒。 */
  retryAfterSec?: number | null;
}

/** 统一的调用结果，避免在 IPC 边界上传递异常对象。 */
export type ApiResult<T> =
  | { ok: true; data: T; meta: ApiSuccess<T>['meta'] }
  | { ok: false; error: ApiErrorBody; status: number | null };

// ---------- API-01 / 02 / 03 ----------

export type Platform = 'windows' | 'macos' | 'linux';

export interface SessionRequest {
  deviceId: string;
  appVersion: string;
  platform: Platform;
  demoMode: boolean;
  /** 体验码（服务端开启访问控制时必填）。 */
  accessCode?: string;
}

export interface FeatureFlags {
  dailyBrief: boolean;
  highVote: boolean;
  quickAsk: boolean;
  decision: boolean;
  oauth: boolean;
}

export interface SessionData {
  sessionToken: string;
  expiresAt: string;
  features: FeatureFlags;
}

export interface HealthData {
  status: 'ok' | 'degraded';
  version: string;
  now: string;
}

export interface UsageResource {
  key: string;
  limit: number | null;
  used: number | null;
  remaining: number | null;
  scope: 'global' | 'device';
}

export interface UsageData {
  day: string;
  timeZone: string;
  resources: UsageResource[];
  degraded: boolean;
}

// ---------- API-04 今日看山报 ----------

export interface HotTopic {
  rank: number;
  questionId: string | null;
  title: string;
  url: string;
  thumbnailUrl: string | null;
  summary: string | null;
  fetchedAt: string;
}

export interface BriefData {
  items: HotTopic[];
  total: number;
  stale: boolean;
  fetchedAt: string | null;
}

// ---------- API-05 高赞猜猜猜 ----------

export type OptionId = 'A' | 'B';

export interface GameOption {
  optionId: OptionId;
  answerId: string;
  authorName: string | null;
  authorHeadline: string | null;
  excerpt: string;
  sourceUrl: string;
  voteUpCount: number;
  createTime: string | null;
}

export interface GameQuestion {
  id: string;
  gameType: 'high-vote';
  questionId: string;
  stem: string;
  options: [GameOption, GameOption];
  correctOptionId: OptionId;
  sourceRefs: string[];
  qualityStatus: 'valid' | string;
  capturedAt: string;
}

export interface GamePack {
  packId: string | null;
  generatedAt: string | null;
  capturedAt: string | null;
  questions: GameQuestion[];
}

// ---------- API-06 随手问 ----------

export interface AskRequest {
  question: string;
  conversationId: string | null;
  sourceContext: 'pet' | 'panel' | 'handoff';
}

export interface TaskCreated {
  taskId: string;
  conversationId?: string;
  status: 'submitting';
  kind?: TaskKind;
  createdAt: string;
}

// ---------- API-07 / 08 / 09 决策台 ----------

export type DecisionSourceContext = 'panel' | 'pet' | 'hot-topic' | 'high-vote';

export interface SourceRef {
  questionId?: string | null;
  url?: string | null;
}

export interface PlanRequest {
  question: string;
  sourceContext: DecisionSourceContext;
  sourceRef: SourceRef | null;
}

export interface SearchAngle {
  angleId: string;
  query: string;
}

export interface DecisionPlan {
  planId: string;
  question: string;
  angles: SearchAngle[];
  expiresAt: string;
}

export type DecisionDepth = 'compact' | 'full';

export interface DecisionRequest {
  question: string;
  planId: string;
  angles: SearchAngle[];
  depth: DecisionDepth;
  sourceContext: DecisionSourceContext;
  sourceRef: SourceRef | null;
  parentTaskId: string | null;
}

export interface FeaturedComment {
  authorName: string | null;
  content: string;
  likeCount: number | null;
}

export interface ZhihuEvidence {
  evidenceId: string;
  sourceType: 'answer' | 'article' | string;
  questionId: string | null;
  answerId: string | null;
  questionTitle: string | null;
  url: string;
  excerpt: string;
  authorName: string | null;
  authorHeadline: string | null;
  authorBadgeText: string | null;
  voteUpCount: number | null;
  commentCount: number | null;
  featuredComments: FeaturedComment[];
  authorityLevel: string | null;
  createTime: string | null;
  editTime: string | null;
  capturedAt: string;
}

/** 暂定（V1.2 §6.2）：每条观点绑定 evidenceIds。 */
export interface Claim {
  text: string;
  evidenceIds: string[];
  confidence: 'high' | 'medium' | 'low' | null;
  /** V1.1 语义核对：supported = 引用的回答确认支持；uncertain = 无法确认。缺失 = 未核对。 */
  verification?: 'supported' | 'uncertain';
}

/** V1.1 报告级核对状态；缺失 = 未核对的旧报告。 */
export interface ReportVerification {
  status: 'checked' | 'unavailable';
  removed: number;
  uncertain: number;
  /** 摘要与核对后观点的一致性（只在 status=checked 时出现）。 */
  summary?: 'checked' | 'revised' | 'withheld' | 'unchecked';
}

/** 暂定（V1.2 §6.2 disagreements: topic + sides[]）。 */
export interface Disagreement {
  topic: string;
  sides: { label: string; claim: Claim }[];
}

/** 暂定（V1.2 §9 DecisionReport）。 */
export interface DecisionReport {
  query: string;
  summary: string;
  consensus: Claim[];
  disagreements: Disagreement[];
  minorityViews: Claim[];
  risks: Claim[];
  applicability: Claim[];
  limitations: string[];
  depth: DecisionDepth;
  evidenceRefs: string[];
  createdAt: string;
  verification?: ReportVerification;
  /** V1.1 内容几乎相同的证据组（转载 / 搬运），组内只算一条来源。 */
  evidenceGroups?: string[][];
  /** V1.3 唯一优先跟进动作；缺失 = 照常展示（旧快照 / 旧服务）。 */
  followUp?: DecisionFollowUp;
}

/** V1.3 报告跟进动作：clarify 问 1–3 个具体条件；search 补查原问题里没被覆盖的子问题。都要用户确认检索计划后才发起新任务。 */
export type DecisionFollowUp = { kind: 'clarify'; questions: string[]; source?: 'tradeoff' | 'analysis' } | { kind: 'search'; subQuestion: string };

/** 暂定：随手问来源卡，字段只来自知乎搜索结果。 */
export interface SourceCard {
  title: string;
  url: string;
  authorName: string | null;
  voteUpCount: number | null;
  excerpt: string | null;
  capturedAt: string | null;
}

// ---------- API-10 / 11 / 12 任务 ----------

export type TaskKind = 'ask' | 'decision';
export type TaskStatus = 'submitting' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type AnswerProvider = 'zhihu-direct' | 'general-model' | null;
export type AnswerStatus = 'running' | 'completed' | 'failed' | 'cancelled' | null;
export type SourceStatus = 'pending' | 'available' | 'empty' | 'failed' | null;

export interface TaskError {
  code: ApiErrorCode | string;
  message: string;
  retryable: boolean;
}

export interface TaskSnapshot {
  taskId: string;
  kind: TaskKind;
  status: TaskStatus;
  stage: string | null;
  createdAt: string;
  updatedAt: string;
  evidence: ZhihuEvidence[];
  report: DecisionReport | null;
  answer: string | null;
  sources: SourceCard[];
  answerProvider: AnswerProvider;
  answerStatus: AnswerStatus;
  sourceStatus: SourceStatus;
  error: TaskError | null;
  /** V1.1 决策任务：证据集是否完整；缺失 = 未知（不能当 true）。 */
  evidenceComplete?: boolean;
  /** V1.1 快照已包含到哪个事件（taskId:seq）；用它续订 SSE 不会重复。缺失 = 旧服务。 */
  lastEventId?: string | null;
}

export type TaskEventType =
  | 'task.status'
  | 'decision.plan'
  | 'search.progress'
  | 'decision.evidence'
  | 'analysis.stage'
  | 'decision.report'
  | 'ask.answer.delta'
  | 'ask.sources'
  | 'ask.meta'
  | 'task.done'
  | 'task.error';

export interface TaskEventEnvelope<T = unknown> {
  eventId: string;
  taskId: string;
  type: TaskEventType;
  occurredAt: string;
  data: T;
}

export interface CancelResult {
  taskId: string;
  status: TaskStatus;
  updatedAt: string;
}

export const TERMINAL_STATUSES: readonly TaskStatus[] = ['succeeded', 'failed', 'cancelled'];
export const isTerminal = (s: TaskStatus): boolean => TERMINAL_STATUSES.includes(s);

// ---------- 知乎账号绑定与收藏夹（契约 V1.2） ----------

export type ZhihuAccountStatus = 'unbound' | 'pending' | 'awaiting_confirm' | 'bound' | 'expired';
export type ZhihuBindFailure = 'denied' | 'mismatch' | 'expired' | 'exchange_failed' | 'profile_failed';

export interface ZhihuAccount {
  name: string;
  headline: string | null;
  avatarUrl: string | null;
}

export interface ZhihuAccountData {
  status: ZhihuAccountStatus;
  account: ZhihuAccount | null;
  boundAt: string | null;
  tokenExpiresAt: string | null;
  attempt: { attemptId: string; expiresAt: string } | null;
  lastFailure: { reason: ZhihuBindFailure; at: string } | null;
  /** 知乎是否提供远端撤销授权；当前恒为 false。 */
  remoteRevoke: boolean;
}

export interface ZhihuBindStart {
  attemptId: string;
  /** 用系统浏览器打开的服务端入口；Mock 模式为 null。 */
  openUrl: string;
  expiresAt: string;
}

export interface ZhihuFavlist {
  favlistId: string;
  title: string;
  description: string | null;
  isPublic: boolean;
  url: string;
}

export interface ZhihuFavlistsData {
  items: ZhihuFavlist[];
  capturedAt: string;
}

export type ZhihuContentType = 'answer' | 'article' | 'zvideo' | 'pin' | 'question' | 'unknown';

export interface ZhihuFavItem {
  title: string;
  url: string;
  contentType: ZhihuContentType;
  summary: string | null;
  createdAt: string | null;
  favTime: string | null;
  likeCount: number | null;
  commentCount: number | null;
  favoriteCount: number | null;
  author: { name: string; url: string | null } | null;
  favlists: { favlistId: string | null; title: string }[];
}

export interface ZhihuFavItemsData {
  items: ZhihuFavItem[];
  isEnd: boolean;
  nextOffset: string | null;
  total: number | null;
  capturedAt: string;
}

// ---------- 主动陪伴：收藏相似发现（契约 V1.4） ----------

export interface FavoritesDiscoverSeed {
  title: string;
  summary?: string;
  url: string;
  favlistTitle?: string;
  deltaComments?: number;
}

export interface FavoritesDiscoverRequest {
  seeds: FavoritesDiscoverSeed[];
  focusKeywords?: string[];
  excludeUrls?: string[];
  mode: 'proactive' | 'chat-recall';
}

export interface FavoritesDiscoverItem {
  title: string;
  url: string;
  authorName: string | null;
  voteUpCount: number | null;
  excerpt: string | null;
  capturedAt: string;
}

export interface FavoritesDiscoverData {
  opener: string;
  reason: string;
  suggestedPrompt: string;
  items: FavoritesDiscoverItem[];
  queries: string[];
  generatedBy: 'model' | 'template';
}
