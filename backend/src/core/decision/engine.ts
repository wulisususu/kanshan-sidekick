/**
 * 帮我拿主意真实引擎（规范 API-07/08/09，V1.2 §4.2、§5.3、§6）。
 *
 * run（API-08）：
 *   decision.plan（用户确认的角度）→ 各角度并发 zhihu_search（缓存 6 小时）→ 每个角度完成就推 search.progress
 *   和新增的 decision.evidence（不等分析）→ 全部角度都搜索成功才 markEvidenceComplete（只有完整证据集能被深入分析复用）
 *   → analysis.stage → DeepSeek 结构化 JSON → 校验（最多修复一次）→ decision.report。
 * deepen（API-09）：只复用父任务的证据（路由已确认完整、同数据模式、已结束），不调用知乎；用全部证据做深入分析。
 *
 * 结果与失败：
 *   - 所有角度都搜索成功但没有可用回答 → 任务 succeeded、没有证据，不调用模型；问题本身给足了可算的取舍参数（tradeoff.ts）时
 *     发一份只有计算结论的报告（证据与引用为空），否则没有报告（前端显示“没找到相关回答”）；
 *   - 知乎 30001（可能只是并发触发的频率限制）→ 该角度等 1.2 秒重试一次；
 *   - 部分角度失败 → 用已有证据继续分析，局限里如实说明（不提示去点深入分析）；证据集不算完整，不能深入分析；
 *   - 全部角度失败 → task.error（都是额度原因时 QUOTA_EXHAUSTED，否则 UPSTREAM_UNAVAILABLE）；
 *   - 分析额度不足 / 模型异常 / 两次输出都不合格 → task.error，已推送的证据保留在快照里；
 *   - 用户取消 → 立即停止，后续不再发起任何上游调用（运行时丢弃取消后的事件）。
 * 断线重连、关闭面板、进程重启后的恢复由 TaskRuntime 负责（事件持久化 + Last-Event-ID + 快照）。
 *
 * 分岔剧场的取舍计算（tradeoff.ts）：只读 ctx.input.question，在核对之后由 report() 拼进摘要开头
 * （“按你的输入：…”在前，“知乎经验：…”在后）。计算句不交给分析 / 核对模型，核对模型只核对知乎经验和引用；
 * 精简与深入用同一个完整问题，得到相同的计算门槛。不增加模型调用。
 *
 * 跟进动作（V1.3 DecisionReport.followUp，每个报告最多一个）：
 *   1. 取舍计算缺参（tradeoff needsInput）→ clarify(source=tradeoff)：摘要只列待补条件，不拼模型的站队句；
 *   2. 否则用现有分析调用里可选的 follow_up 候选（摘录须是用户原文），在现有核对调用里让核对模型确认：
 *      clarify（用户没给且会改变结论；取舍参数齐全时不问）或 search（本轮采用的全部证据都没覆盖这个子问题）；
 *      候选格式不对、核对未完成 / 超时、没给判定或判 rejected 都不出动作，报告照常。
 *   服务端从不自动补查：动作只是让桌面端带用户回到问题 / 检索计划确认后再走 POST /decision。
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { AppError, UpstreamError } from '../errors.js';
import { iso, type Clock } from '../http.js';
import type { ModelMessage, ModelPort } from '../model/port.js';
import type { QuotaManager } from '../quota.js';
import type { TaskContext } from '../tasks/types.js';
import type { DecisionDepth, DecisionReport, SearchAngle, ZhihuEvidence } from '../types.js';

type DecisionFollowUp = NonNullable<DecisionReport['followUp']>;
import type { DecisionEnginePort, DecisionTaskInput } from '../engines.js';
import { CachedZhihuSearch } from '../zhihu/search.js';
import { EvidenceSet, groupKeyOf, reusableEvidence, similarGroups, type EvidenceEntry } from './evidence.js';
import { DecisionPlanner, type PlanInput } from './planner.js';
import { analysisMessages, parseReport, repairMessages, selectForAnalysis, SUMMARY_MAX, type FollowUpCandidate, type ReportBody } from './report.js';
import { analyzeCommuteTradeoff, tradeoffLead, tradeoffNote, type TradeoffResult } from './tradeoff.js';
import { truncate } from '../text.js';
import { applyVerdicts, claimTexts, collectClaims, parseFollowUpVerdict, parseSummaryVerdict, parseVerdicts, settleSummary, verifyMessages } from './verify.js';

/** 每个角度搜索的条数（zhihu_search 单次最多 10 条）。 */
const SEARCH_COUNT = 10;
/** 知乎搜索返回 30001 后等多久重试一次。 */
const RATE_LIMIT_RETRY_MS = 1200;
/** 少于这个数量时在局限里提示样本有限。 */
const SMALL_SAMPLE = 5;

export const STAGE_COMPARE = '正在比较观点';
export const STAGE_RISK = '正在整理风险与适用条件';
export const STAGE_VERIFY = '正在逐条核对引用';
/** 语义核对单次调用的最长等待（毫秒）；超时按“未完成核对”处理，报告照常返回。 */
const VERIFY_TIMEOUT_MS = 45_000;

type Logger = { warn(obj: object, msg: string): void };

export interface LiveDecisionOptions {
  model: ModelPort;
  quota: QuotaManager;
  clock: Clock;
  /** 决策专用的搜索缓存（V1.2 §5.3：证据集按查询缓存 6 小时）。 */
  search: CachedZhihuSearch;
  planner?: DecisionPlanner;
  log?: Logger;
  /** 搜索遇到 30001 后的重试等待（毫秒，测试可调小）。 */
  rateLimitRetryMs?: number;
  /** 语义核对超时（毫秒，测试可调小）。 */
  verifyTimeoutMs?: number;
}

type Verification = NonNullable<DecisionReport['verification']>;
interface Verified {
  body: ReportBody;
  verification: Verification;
  /** 核对没完成时的原因（写进局限，不含上游正文）。 */
  failReason?: string;
  /** 核对模型确认过的跟进候选（没有候选、核对未完成、未确认都是 null）。 */
  followUp: FollowUpCandidate | null;
}

interface AnalysisContext {
  /** 实际有多少个角度搜索失败（深入分析为 0）。 */
  failedAngles: number;
  totalAngles: number;
}

const isAbort = (err: unknown, signal: AbortSignal) => signal.aborted || (err instanceof Error && err.name === 'AbortError');
const isQuota = (err: unknown) => (err instanceof AppError && err.code === 'QUOTA_EXHAUSTED') || (err instanceof UpstreamError && err.kind === 'rate_limit');

export class LiveDecisionEngine implements DecisionEnginePort {
  private readonly planner: DecisionPlanner;

  constructor(private readonly o: LiveDecisionOptions) {
    this.planner = o.planner ?? new DecisionPlanner({ model: o.model, quota: o.quota, clock: o.clock, log: o.log });
  }

  plan(input: PlanInput, signal?: AbortSignal): Promise<SearchAngle[]> {
    return this.planner.plan(input, signal);
  }

  async run(ctx: TaskContext<DecisionTaskInput>): Promise<void> {
    const { angles } = ctx.input;
    ctx.emit('task.status', { status: 'running', stage: 'searching' });
    ctx.emit('decision.plan', { angles });

    const set = new EvidenceSet();
    let completed = 0;
    let failed = 0;
    let quotaFailed = 0;
    await Promise.all(
      angles.map(async (angle, i) => {
        let added: ZhihuEvidence[] = [];
        try {
          const r = await this.searchAngle(angle.query, ctx.signal);
          if (ctx.signal.aborted) return;
          added = set.add(r.items, i, iso(r.storedAt));
        } catch (err) {
          if (isAbort(err, ctx.signal)) return;
          failed++;
          if (isQuota(err)) quotaFailed++;
          this.o.log?.warn({ taskId: ctx.taskId, angle: angle.angleId, reason: err instanceof UpstreamError ? err.kind : err instanceof AppError ? err.code : 'error' }, 'decision search failed');
        }
        completed++;
        ctx.emit('search.progress', { completed, total: angles.length });
        if (added.length) ctx.emit('decision.evidence', { items: added });
      }),
    );
    if (ctx.signal.aborted) return;
    // 只有每个角度都真正搜索过（空结果也算），证据集才完整，才允许深入分析复用。
    if (failed === 0) ctx.markEvidenceComplete();

    if (set.size === 0) {
      // 没找到相关回答：如实结束，不调用模型、不编观点；用户自己给足了取舍参数时只发计算结论
      if (failed === 0) return this.emitCalculationOnly(ctx);
      if (failed === angles.length && quotaFailed === failed) throw new AppError('QUOTA_EXHAUSTED', { message: '今天的知乎搜索额度已用完，请稍后再试' });
      throw new AppError('UPSTREAM_UNAVAILABLE', { message: failed === angles.length ? '知乎搜索暂时不可用，请稍后再试' : '部分角度搜索失败，其余角度没有找到相关回答', retryable: true });
    }
    await this.analyze(ctx, set.entries, { failedAngles: failed, totalAngles: angles.length });
  }

  /**
   * 搜索一个角度。知乎 30001 既可能是当日额度耗尽，也可能只是频率限制（第五轮真实联调中 3 个角度并发搜索时，
   * 额度还剩 99% 也出现过一次）：等一会儿重试一次，仍失败才算这个角度失败。本地额度不足（AppError）不重试。
   * 重试同样先扣额度；取消时立即停止等待。
   */
  private async searchAngle(query: string, signal: AbortSignal) {
    try {
      return await this.o.search.search(query, SEARCH_COUNT, signal);
    } catch (err) {
      if (signal.aborted || !(err instanceof UpstreamError && err.kind === 'rate_limit')) throw err;
      this.o.log?.warn({ reason: 'rate_limit' }, 'decision search rate limited, retrying once');
      await sleep(this.o.rateLimitRetryMs ?? RATE_LIMIT_RETRY_MS, undefined, { signal });
      return this.o.search.search(query, SEARCH_COUNT, signal);
    }
  }

  async deepen(ctx: TaskContext<DecisionTaskInput>, parent: { evidence: unknown[] }): Promise<void> {
    const evidence = reusableEvidence(parent.evidence);
    if (!evidence.length) throw new AppError('EVIDENCE_UNAVAILABLE', { message: '原任务没有可复用的证据，需要重新搜索' });
    ctx.emit('task.status', { status: 'running', stage: 'analyzing' });
    // 新任务的快照也要带上证据：报告引用的 ID 必须能在本任务里找到对应的证据卡。
    ctx.emit('decision.evidence', { items: evidence });
    await this.analyze(ctx, evidence.map((e) => ({ evidence: e, angle: 0 })), { failedAngles: 0, totalAngles: 0 });
  }

  // ---- 分析 ----

  private async analyze(ctx: TaskContext<DecisionTaskInput>, entries: EvidenceEntry[], meta: AnalysisContext): Promise<void> {
    const { question, depth } = ctx.input;
    const chosen = selectForAnalysis(entries, depth);
    const allowed = new Set(chosen.map((e) => e.evidenceId));
    // 内容几乎相同的证据（转载 / 搬运）只算一条来源：告诉模型，并在校验与核对时按来源计数。
    const groups = similarGroups(chosen);
    const groupKey = groupKeyOf(groups);
    ctx.emit('analysis.stage', { stage: STAGE_COMPARE });

    const messages = analysisMessages(question, depth, chosen, groupKey);
    let raw = await this.callModel(ctx, messages);
    if (raw === null) return;
    ctx.emit('analysis.stage', { stage: STAGE_RISK });
    let result = parseReport(raw, allowed, depth, groupKey, question);
    if (!result.body) {
      this.o.log?.warn({ taskId: ctx.taskId, problems: result.problems.length }, 'decision report failed validation, repairing once');
      raw = await this.callModel(ctx, repairMessages(messages, raw, result.problems));
      if (raw === null) return;
      result = parseReport(raw, allowed, depth, groupKey, question);
    }
    if (!result.body) {
      this.o.log?.warn({ taskId: ctx.taskId, problems: result.problems.length }, 'decision report rejected after repair');
      throw new AppError('UPSTREAM_UNAVAILABLE', { message: '分析结果没有通过引用核对，已找到的回答保留着，可以稍后重新分析', retryable: true });
    }
    if (ctx.signal.aborted) return;
    // 取舍缺参优先（确定性、影响主结论）：这时不再拿模型候选去问核对模型；参数齐全时计算句已说明未知量，不再追问缺参。
    const tradeoff = analyzeCommuteTradeoff(question);
    let candidate = result.followUp ?? null;
    if (tradeoff.status === 'needsInput' || (tradeoff.status === 'calculated' && candidate?.kind === 'clarify')) candidate = null;
    const verified = await this.verify(ctx, question, depth, result.body, chosen, groupKey, candidate);
    if (!verified) return; // 核对中被取消
    ctx.emit('decision.report', { report: { ...this.report(question, depth, verified, chosen, entries.length, meta), ...(groups.length ? { evidenceGroups: groups } : {}) } });
  }

  /**
   * 语义核对（verify.ts）：再调一次模型逐条对照观点与引用的回答。任何失败都不让任务失败，
   * 只把报告标为“未完成核对”（status=unavailable），观点保持结构校验后的样子。取消时返回 null。
   */
  private async verify(
    ctx: TaskContext<DecisionTaskInput>,
    question: string,
    depth: DecisionDepth,
    body: ReportBody,
    evidence: ZhihuEvidence[],
    groupKey: (id: string) => string,
    candidate: FollowUpCandidate | null,
  ): Promise<Verified | null> {
    const refs = collectClaims(body);
    // 没有观点就没有核对调用，候选也就没人确认：不出动作
    if (!refs.length) return { body, verification: { status: 'checked', removed: 0, uncertain: 0, summary: 'unchecked' }, followUp: null };
    const unavailable = (reason: string): Verified => {
      this.o.log?.warn({ taskId: ctx.taskId, reason }, 'decision verification unavailable');
      return { body, verification: { status: 'unavailable', removed: 0, uncertain: 0 }, failReason: reason, followUp: null };
    };
    ctx.emit('analysis.stage', { stage: STAGE_VERIFY });
    try {
      this.o.quota.consume({ resource: 'generalModel' });
    } catch (err) {
      if (isQuota(err)) return unavailable('分析额度不足');
      throw err;
    }
    const timeout = AbortSignal.timeout(this.o.verifyTimeoutMs ?? VERIFY_TIMEOUT_MS);
    let raw: string;
    try {
      raw = await this.o.model.chatJson({ messages: verifyMessages(question, refs, evidence, depth, body.summary, candidate) }, AbortSignal.any([ctx.signal, timeout]));
    } catch (err) {
      if (ctx.signal.aborted) return null;
      if (timeout.aborted) return unavailable('核对超时');
      if (isQuota(err)) return unavailable('分析服务额度不足');
      return unavailable('核对服务暂时不可用');
    }
    const verdicts = parseVerdicts(raw, refs);
    if (!verdicts) return unavailable('核对结果格式不对');
    const applied = applyVerdicts(body, refs, verdicts, groupKey);
    // 摘要跟着核对结果走：不能保留已被否定的观点（verify.ts settleSummary）。
    const settled = settleSummary(body.summary, parseSummaryVerdict(raw), applied.removedTexts, claimTexts(applied.body));
    return {
      body: { ...applied.body, summary: settled.summary },
      verification: { status: 'checked', removed: applied.removed, uncertain: applied.uncertain, summary: settled.state },
      followUp: candidate && parseFollowUpVerdict(raw) === 'confirmed' ? candidate : null,
    };
  }

  /** 调一次模型（每次扣 1 次 generalModel 额度）。取消时返回 null。 */
  private async callModel(ctx: TaskContext<DecisionTaskInput>, messages: ModelMessage[]): Promise<string | null> {
    try {
      this.o.quota.consume({ resource: 'generalModel' });
    } catch (err) {
      if (isQuota(err)) throw new AppError('QUOTA_EXHAUSTED', { message: '今天的分析额度已用完，已找到的回答保留着' });
      throw err;
    }
    try {
      return await this.o.model.chatJson({ messages }, ctx.signal);
    } catch (err) {
      if (isAbort(err, ctx.signal)) return null;
      if (isQuota(err)) throw new AppError('QUOTA_EXHAUSTED', { message: '分析服务额度不足，已找到的回答保留着' });
      if (err instanceof UpstreamError) {
        this.o.log?.warn({ taskId: ctx.taskId, reason: err.kind }, 'decision analysis failed');
        throw new AppError('UPSTREAM_UNAVAILABLE', { message: '分析服务暂时不可用，已找到的回答保留着', retryable: err.kind !== 'auth' && err.kind !== 'not_configured' });
      }
      throw err;
    }
  }

  /**
   * 检索成功但零条回答：问题本身可算时只发计算结论；确定性识别到取舍缺参时只发待补条件（没有观点、证据和引用）。
   * 其他问题照旧不发报告。
   */
  private emitCalculationOnly(ctx: TaskContext<DecisionTaskInput>): void {
    const { question, depth } = ctx.input;
    const tradeoff = analyzeCommuteTradeoff(question);
    if (tradeoff.status === 'notApplicable') return;
    const followUp = followUpOf(tradeoff, null);
    const report: DecisionReport = {
      query: question,
      summary: composeSummary(tradeoff, NO_EVIDENCE_SUMMARY),
      consensus: [],
      disagreements: [],
      minorityViews: [],
      risks: [],
      applicability: [],
      limitations: [
        tradeoffNote(tradeoff)!,
        tradeoff.status === 'calculated' ? '这次没有找到可引用的知乎回答，上面只有按你的输入算出的结果，没有过来人的经验可以对照。' : '这次没有找到可引用的知乎回答，补齐条件后可以换个说法再搜一次。',
      ],
      depth,
      evidenceRefs: [],
      createdAt: iso(this.o.clock.now()),
      // 与“没有可核对的观点”时一致：没有观点被删，摘要不是模型写的、未经核对模型判断
      verification: { status: 'checked', removed: 0, uncertain: 0, summary: 'unchecked' },
      ...(followUp ? { followUp } : {}),
    };
    ctx.emit('decision.report', { report });
  }

  private report(question: string, depth: DecisionDepth, verified: Verified, chosen: ZhihuEvidence[], total: number, meta: AnalysisContext): DecisionReport {
    const { body, verification } = verified;
    const tradeoff = analyzeCommuteTradeoff(question);
    // 系统补充的局限只陈述事实（核对结果、样本量、取样范围、失败的角度、取舍计算的依据），放在模型写的局限之前。
    // 核对没完成 / 删了观点的说明保持在首条（桌面端与 README 的约定），计算依据排在系统说明的最后。
    const notes: string[] = [];
    if (verification.status === 'unavailable') notes.push(`这次没能完成逐条核对（${verified.failReason ?? '核对未完成'}），观点只检查了引用格式，请对照来源自行判断。`);
    else if (verification.removed > 0) notes.push(`逐条核对时删掉了 ${verification.removed} 条没有得到所引用回答支持的观点。`);
    if (meta.failedAngles > 0) notes.push(`有 ${meta.failedAngles} 个检索角度搜索失败（共 ${meta.totalAngles} 个），结果可能不全。`);
    if (total < SMALL_SAMPLE) notes.push(`只找到 ${total} 条相关回答，样本有限。`);
    // 只有证据集完整（没有角度失败）才能深入分析：证据不完整时深入分析接口返回 409，不能提示用户去点。
    if (chosen.length < total) {
      notes.push(
        meta.failedAngles > 0
          ? `精简分析只用了其中 ${chosen.length} 条回答（共 ${total} 条）。因为有角度搜索失败，这次不能深入分析，重新搜索后才可以。`
          : `精简分析只用了其中 ${chosen.length} 条回答（共 ${total} 条），可以点“深入分析”看全部。`,
      );
    }
    const calcNote = tradeoffNote(tradeoff);
    if (calcNote) notes.push(calcNote);
    const followUp = followUpOf(tradeoff, verified.followUp);
    return {
      query: question,
      ...body,
      // 摘要在核对之后才拼：核对模型删掉的结论已经不在 body.summary 里，计算句也不会被核对改写
      summary: composeSummary(tradeoff, body.summary),
      limitations: [...notes, ...body.limitations],
      depth,
      evidenceRefs: chosen.map((e) => e.evidenceId),
      createdAt: iso(this.o.clock.now()),
      verification,
      ...(followUp ? { followUp } : {}),
    };
  }
}

/** 报告的唯一跟进动作：取舍缺参优先，其次是核对确认过的模型候选。 */
function followUpOf(tradeoff: TradeoffResult, confirmed: FollowUpCandidate | null): DecisionFollowUp | null {
  if (tradeoff.status === 'needsInput') return { kind: 'clarify', questions: tradeoff.missing.slice(0, FOLLOW_UP_QUESTIONS), source: 'tradeoff' };
  if (!confirmed) return null;
  if (confirmed.kind === 'clarify') return { kind: 'clarify', questions: [confirmed.question], source: 'analysis' };
  return { kind: 'search', subQuestion: confirmed.quote };
}

const FOLLOW_UP_QUESTIONS = 3;

const NO_EVIDENCE_SUMMARY = '这次没有找到可引用的知乎回答。';
const EXPERIENCE_LABEL = '知乎经验：';

/**
 * 看山总结：可算时“按你的输入：…”在前、“知乎经验：…”在后，各自署明依据；缺参时只列待补条件（不拼模型的经验摘要，
 * 避免在条件不全时替用户站队；零证据时补一句没有可引用的回答）；不适用时原样返回经验摘要。
 * 超过摘要上限时先截经验部分，优先保留计算门槛。
 */
export function composeSummary(tradeoff: TradeoffResult, experience: string): string {
  const lead = tradeoffLead(tradeoff);
  if (!lead) return experience;
  if (tradeoff.status === 'needsInput') return truncate(experience === NO_EVIDENCE_SUMMARY ? `${lead}这次也没有找到可引用的知乎回答。` : lead, SUMMARY_MAX);
  const room = SUMMARY_MAX - Array.from(lead).length - 1 - EXPERIENCE_LABEL.length;
  if (room < 12) return truncate(lead, SUMMARY_MAX);
  return `${lead} ${EXPERIENCE_LABEL}${truncate(experience, room)}`;
}
