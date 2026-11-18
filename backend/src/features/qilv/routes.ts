/**
 * 奇旅路由（B2 起步）：POST /qilv/narrate —— 景点讲解任务。
 * 后续 B3–B5 在本文件继续挂 /qilv/journey/*。
 */
import type { FastifyPluginAsync } from 'fastify';
import { ref } from '../../core/contract.js';
import { AppError } from '../../core/errors.js';
import { sendOk, successMeta } from '../../core/http.js';
import { withIdempotency } from '../../core/idempotency.js';
import { dataModeOf, requireFeature, sessionOf } from '../../core/session.js';
import type { QilvJourneyPlanData, QilvJourneyPlanRequest, QilvJourneyEventRequest, QilvNarrateRequest, QilvTaskCreated } from '../../core/types.js';
import type { QilvJourneyEventEnginePort, QilvJourneyEventInput, QilvNarrationEnginePort, QilvNarrationInput } from '../../core/engines.js';
import { scriptEngine } from '../../core/tasks/script-engine.js';
import { CachedZhihuSearch } from '../../core/zhihu/search.js';
import { newId } from '../../core/ids.js';
import { AppError as RouteAppError } from '../../core/errors.js';
import type { QilvCatalog } from './catalog.js';
import { JourneyStore } from './journey-store.js';
import { mockPlan, planJourney } from './journey-plan.js';
import { THEMES, createQilvJourneyEventEngine } from './journey-event.js';
import { replyToEvent } from './journey-reply.js';
import type { QilvEventData, QilvJourneyArriveData, QilvJourneyReplyRequest, QilvReplyData } from '../../core/types.js';

/** 所有城市共用这一组路由；城市 / 景点差异全部来自 catalog（统一目录），不写城市专属分支。 */
export const qilvRoutes: FastifyPluginAsync<{ catalog: QilvCatalog }> = async (app, { catalog }) => {
  const journeys = new JourneyStore(app.db, (prefix) => newId(prefix), app.clock.now);
  const model = app.model;
  const quota = app.quota;
  const liveEventEngine = createQilvJourneyEventEngine({
    search: new CachedZhihuSearch({ zhihu: app.zhihu, quota, clock: app.clock }),
    model,
    quota,
    clock: app.clock,
    journeys,
  });
  app.post<{ Body: QilvNarrateRequest }>('/qilv/narrate', { schema: { body: ref('QilvNarrateRequest') } }, async (req, reply) => {
    requireFeature(req, 'qilv');
    const session = sessionOf(req);
    const mode = dataModeOf(req);

    const scene = catalog.sceneOf(req.body.sceneId);
    if (!scene) throw new AppError('VALIDATION_ERROR', { message: '未知的景点场景', details: [{ field: 'sceneId', reason: 'unknown_scene' }] });
    // 目录里显式声明不支持实时讲解的场景：直接拒绝，不调用上游
    if (!scene.liveNarration) {
      throw new AppError('VALIDATION_ERROR', { message: '这个景点暂不支持实时讲解', details: [{ field: 'sceneId', reason: 'live_narration_unsupported' }] });
    }

    return withIdempotency(req, reply, 'qilv.narrate', () => {
      const input: QilvNarrationInput = { sceneId: req.body.sceneId };
      const engine: QilvNarrationEnginePort =
        mode === 'mock'
          ? { run: (ctx) => scriptEngine<QilvNarrationInput>(app.mock.qilvScript(req.mockProfile!, 'narration'), app.config.mockTimeScale)(ctx) }
          : (() => {
              const live = app.liveEngines.qilvNarration;
              if (!live) throw new AppError('FEATURE_DISABLED');
              return live;
            })();
      const snap = app.tasks.create<QilvNarrationInput>({
        kind: 'qilv',
        ownerKey: session.ownerKey,
        deviceId: session.quotaKey,
        dataMode: mode,
        input,
        engine: (ctx) => engine.run(ctx),
      });
      if (mode === 'mock') app.mockTransport.register(snap.taskId, req.mockProfile!.stream);
      const data: QilvTaskCreated = { taskId: snap.taskId, status: 'submitting', kind: 'qilv', createdAt: snap.createdAt, journeyId: null };
      return { status: 202, body: { data, meta: successMeta(req, mode, app.clock) } };
    });
  });

  // B3 旅程规划（同步）：创建旅程并返回 journeyId；城市未知 404，不建旅程
  app.post<{ Body: QilvJourneyPlanRequest }>(
    '/qilv/journey/plan',
    { schema: { body: ref('QilvJourneyPlanRequest') } },
    async (req, reply) => {
      requireFeature(req, 'qilv');
      const session = sessionOf(req);
      const mode = dataModeOf(req);
      return withIdempotency(req, reply, 'qilv.plan', async () => {
        const partial = mode === 'mock' ? mockPlan(app.clock, req.body, catalog) : await planJourney({ model, quota, clock: app.clock, catalog }, req.body);
        const journeyId = journeys.create(session.ownerKey, partial);
        const data: QilvJourneyPlanData = { ...partial, journeyId };
        return { status: 200, body: { data, meta: successMeta(req, mode, app.clock) } };
      });
    },
  );

  // B4 路上事件：归属 → 旅程未到达 → 主题轮换（同路段去重）→ 建行占主题 → 异步生成
  app.post<{ Body: QilvJourneyEventRequest }>(
    '/qilv/journey/event',
    { schema: { body: ref('QilvJourneyEventRequest') } },
    async (req, reply) => {
      requireFeature(req, 'qilv');
      const session = sessionOf(req);
      const mode = dataModeOf(req);

      const journey = journeys.get(req.body.journeyId, session.ownerKey);
      if (!journey) throw new RouteAppError('QILV_JOURNEY_NOT_FOUND');
      if (journey.status !== 'active') throw new RouteAppError('QILV_JOURNEY_ARRIVED');

      return withIdempotency(req, reply, `qilv.event:${req.body.journeyId}:${req.body.legIndex}`, () => {
        // 主题轮换：跳过该路段已占用的主题；五类用尽说明这段路的 3–5 个事件都发生过了
        const used = new Set(journeys.themesUsed(req.body.journeyId, req.body.legIndex));
        const theme = THEMES.find((t) => !used.has(t.key));
        if (!theme) throw new RouteAppError('QILV_EVENT_ANSWERED', { message: '这一段路的事件都发生过了，继续前进吧' });

        const eventRowId = newId('evt');
        if (!journeys.insertGenerating(eventRowId, req.body.journeyId, req.body.legIndex, theme.key)) {
          // 并发同主题：唯一索引兜底，只成功一个
          throw new RouteAppError('QILV_EVENT_ANSWERED', { message: '这一段的事件正在发生，稍等它讲完' });
        }

        // 检索提示按路段取途经城市（leg 0 → 第一站…）：不同路段不同查询，也让空结果缓存不会误伤下一段路
        // 途经点名称归一到目录城市名（去掉［示意］前缀；模型给出的目录外城市保留原名）
        const wps = journey.plan.waypoints.map((w) => catalog.resolveCity(w.name)?.name ?? w.name.replace('［示意］', ''));
        const regionHint = wps.length > 2 ? wps[Math.min(req.body.legIndex + 1, wps.length - 1)]! : wps.join(' ');
        const input: QilvJourneyEventInput = {
          journeyId: req.body.journeyId,
          legIndex: req.body.legIndex,
          eventRowId,
          theme: theme.key,
          excludeEventIds: req.body.excludeEventIds ?? [],
          transportRaw: journey.plan.transport.raw,
          regionHint,
        };

        let engine: QilvJourneyEventEnginePort;
        if (mode === 'mock') {
          // 回放共享脚本。与 live 引擎严格同序：先 markPending 落库，成功后才向外 emit；
          // 事件已被快进到达收口（skipped/answered）或不存在时不再投递。
          const script = app.mock.qilvScript(req.mockProfile!, 'journeyEvent');
          engine = {
            run: async (ctx) => {
              let landed = false;
              const emit = (type: unknown, data: unknown) => {
                // 脚本里的示意 eventId 改写为真实事件行 ID：对外（回应）与库内是同一个 ID
                if (type === 'qilv.event' && data && typeof data === 'object') {
                  const rewritten = { ...(data as object), eventId: eventRowId } as QilvEventData;
                  if (!journeys.markPending(eventRowId, rewritten.narrative, rewritten.options, rewritten.sources)) return;
                  landed = true;
                  ctx.emit('qilv.event', rewritten);
                  return;
                }
                ctx.emit(type as never, data as never);
              };
              try {
                await scriptEngine<QilvJourneyEventInput>(script, app.config.mockTimeScale)({ ...ctx, emit } as never);
                // 脚本没产出事件（或已被到达收口）：清理仍占着主题的 generating 行
                if (!landed) journeys.removeEvent(eventRowId);
              } catch (err) {
                journeys.removeEvent(eventRowId);
                throw err;
              }
            },
          };
        } else {
          engine = liveEventEngine;
        }

        const snap = app.tasks.create<QilvJourneyEventInput>({
          kind: 'qilv',
          ownerKey: session.ownerKey,
          deviceId: session.quotaKey,
          dataMode: mode,
          input,
          engine: (ctx) => engine.run(ctx),
        });
        if (mode === 'mock') app.mockTransport.register(snap.taskId, req.mockProfile!.stream);
        const data: QilvTaskCreated = { taskId: snap.taskId, status: 'submitting', kind: 'qilv', createdAt: snap.createdAt, journeyId: req.body.journeyId };
        return { status: 202, body: { data, meta: successMeta(req, mode, app.clock) } };
      });
    },
  );

  // B5 回应：事件只允许一次有效回应（store 原子更新兜底并发）；choiceId 归属校验；跨会话 404
  app.post<{ Body: QilvJourneyReplyRequest }>(
    '/qilv/journey/reply',
    { schema: { body: ref('QilvJourneyReplyRequest') } },
    async (req, reply) => {
      requireFeature(req, 'qilv');
      const session = sessionOf(req);
      const mode = dataModeOf(req);
      // V1.3.1：同一 Idempotency-Key 重试回放第一次的回应（响应丢失后客户端安全重试，不会得到 409）
      return withIdempotency(req, reply, `qilv.reply:${req.body.eventId}`, async () => {
        const data: QilvReplyData = await replyToEvent({ model, journeys }, session.ownerKey, req.body, mode === 'mock');
        return { status: 200, body: { data, meta: successMeta(req, mode, app.clock) } };
      });
    },
  );

  // B5 快进到达：未回应事件批量 skipped、旅程收尾；幂等
  app.post<{ Body: { journeyId: string } }>(
    '/qilv/journey/arrive',
    { schema: { body: ref('QilvJourneyArriveRequest') } },
    async (req, reply) => {
      requireFeature(req, 'qilv');
      const session = sessionOf(req);
      const mode = dataModeOf(req);
      if (!journeys.get(req.body.journeyId, session.ownerKey)) throw new RouteAppError('QILV_JOURNEY_NOT_FOUND');
      const r = journeys.arrive(req.body.journeyId);
      const data: QilvJourneyArriveData = { arrivedAt: new Date(r.arrivedAt).toISOString(), answeredCount: r.answeredCount, skippedCount: r.skippedCount };
      sendOk(req, reply, data, mode);
    },
  );
};
