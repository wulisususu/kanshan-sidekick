/**
 * 契约 DTO 类型：全部来自 contracts/openapi.yaml 生成的 openapi.generated.ts（npm run api:types）。
 * 不要在业务代码里手写同名接口；契约变更先改 openapi.yaml，再重新生成。
 */
import type { components } from '../contracts/openapi.generated.js';

type S = components['schemas'];

export type DataMode = S['DataMode'];
export type SuccessMeta = S['SuccessMeta'];
export type ApiMeta = S['ApiMeta'];
export type SessionRequest = S['SessionRequest'];
export type SessionData = S['SessionData'];
export type FeatureFlags = S['FeatureFlags'];
export type HealthData = S['HealthData'];
export type UsageData = S['UsageData'];
export type UsageResource = S['UsageResource'];
export type HotTopic = S['HotTopic'];
export type BriefData = S['BriefData'];
export type GameOption = S['GameOption'];
export type GameQuestion = S['GameQuestion'];
export type GamePack = S['GamePack'];
export type AskRequest = S['AskRequest'];
export type AskTaskCreated = S['AskTaskCreated'];
export type DecisionTaskCreated = S['DecisionTaskCreated'];
export type DecisionSourceContext = S['DecisionSourceContext'];
export type SourceRef = S['SourceRef'];
export type PlanRequest = S['PlanRequest'];
export type SearchAngle = S['SearchAngle'];
export type DecisionPlan = S['DecisionPlan'];
export type DecisionDepth = S['DecisionDepth'];
export type DecisionRequest = S['DecisionRequest'];
export type DeepenRequest = S['DeepenRequest'];
export type ZhihuEvidence = S['ZhihuEvidence'];
export type FeaturedComment = S['FeaturedComment'];
export type Claim = S['Claim'];
export type DecisionReport = S['DecisionReport'];
export type SourceCard = S['SourceCard'];
export type AnswerProvider = S['AnswerProvider'];
export type AnswerStatus = S['AnswerStatus'];
export type SourceStatus = S['SourceStatus'];
export type TaskStatus = S['TaskStatus'];
export type TaskKind = S['TaskKind'];
export type TaskError = S['TaskError'];
export type TaskSnapshot = S['TaskSnapshot'];
export type CancelResult = S['CancelResult'];
export type TaskEventType = S['TaskEventType'];
export type QilvLineKind = S['QilvLineKind'];
export type QilvEventTheme = S['QilvEventTheme'];
export type QilvNarrationState = S['QilvNarrationState'];
export type QilvLine = S['QilvLine'];
export type QilvEventData = S['QilvEventData'];
export type QilvNarrateRequest = S['QilvNarrateRequest'];
export type QilvJourneyPlanRequest = S['QilvJourneyPlanRequest'];
export type QilvJourneyEventRequest = S['QilvJourneyEventRequest'];
export type QilvJourneyReplyRequest = S['QilvJourneyReplyRequest'];
export type QilvJourneyArriveRequest = S['QilvJourneyArriveRequest'];
export type QilvTaskCreated = S['QilvTaskCreated'];
export type QilvWaypoint = S['QilvWaypoint'];
export type QilvTransport = S['QilvTransport'];
export type QilvJourneyPlanData = S['QilvJourneyPlanData'];
export type QilvReplyData = S['QilvReplyData'];
export type QilvJourneyArriveData = S['QilvJourneyArriveData'];

/** SSE 事件类型 → data 结构（与 OpenAPI TaskEventEnvelope.oneOf 一一对应）。 */
export interface TaskEventPayloads {
  'task.status': S['TaskStatusEvent'];
  'decision.plan': S['DecisionPlanEvent'];
  'search.progress': S['SearchProgressEvent'];
  'decision.evidence': S['DecisionEvidenceEvent'];
  'analysis.stage': S['AnalysisStageEvent'];
  'decision.report': S['DecisionReportEvent'];
  'ask.answer.delta': S['AskAnswerDeltaEvent'];
  'ask.sources': S['AskSourcesEvent'];
  'ask.meta': S['AskMetaEvent'];
  'qilv.line': S['QilvLineEvent'];
  'qilv.sources': S['QilvSourcesEvent'];
  'qilv.event': S['QilvEventOccurredEvent'];
  'task.done': S['TaskDoneEvent'];
  'task.error': S['TaskErrorEvent'];
}

export interface TaskEventEnvelope<T extends TaskEventType = TaskEventType> {
  eventId: string;
  taskId: string;
  type: T;
  occurredAt: string;
  data: TaskEventPayloads[T];
}
