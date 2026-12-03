/** API-10/11/12 通用任务：快照、SSE、取消（队长）。随手问与决策台共用。 */
import type { FastifyPluginAsync } from 'fastify';
import { sendOk } from '../core/http.js';
import { sessionOf } from '../core/session.js';
import { resolveCursor, streamTask } from '../core/tasks/sse.js';

type TaskParams = { Params: { taskId: string } };

const params = {
  type: 'object',
  required: ['taskId'],
  properties: { taskId: { type: 'string', minLength: 1, maxLength: 128 } },
} as const;

export const taskRoutes: FastifyPluginAsync = async (app) => {
  app.get<TaskParams>('/tasks/:taskId', { schema: { params } }, async (req, reply) => {
    const { snapshot } = app.tasks.snapshot(req.params.taskId, sessionOf(req).ownerKey);
    return sendOk(req, reply, snapshot, 'live');
  });

  app.get<TaskParams>('/tasks/:taskId/events', { schema: { params } }, async (req, reply) => {
    const meta = app.tasks.meta(req.params.taskId, sessionOf(req).ownerKey);
    const raw = req.headers['last-event-id'];
    const afterSeq = resolveCursor(meta, Array.isArray(raw) ? raw[0] : raw);
    streamTask(req, reply, app.tasks, meta, afterSeq, { keepAliveMs: app.config.sseKeepAliveMs });
    return reply;
  });

  // 取消天然幂等：重复调用返回当前状态，已结束的任务不会被改成 cancelled。请求体可为空或 {}，内容被忽略。
  app.post<TaskParams>('/tasks/:taskId/cancel', { schema: { params } }, async (req, reply) => {
    const ownerKey = sessionOf(req).ownerKey;
    const result = app.tasks.cancel(req.params.taskId, ownerKey);
    return sendOk(req, reply, result, 'live');
  });
};
