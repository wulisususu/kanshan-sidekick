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
  /** Mock 断线演示：记录每个任务的 SSE 连接次数（只在内存中）。 */
  const connections = new Map<string, number>();

  app.get<TaskParams>('/tasks/:taskId', { schema: { params } }, async (req, reply) => {
    const { snapshot, dataMode } = app.tasks.snapshot(req.params.taskId, sessionOf(req).deviceId);
    return sendOk(req, reply, snapshot, dataMode);
  });

  app.get<TaskParams>('/tasks/:taskId/events', { schema: { params } }, async (req, reply) => {
    const meta = app.tasks.meta(req.params.taskId, sessionOf(req).deviceId);
    const raw = req.headers['last-event-id'];
    const afterSeq = resolveCursor(meta, Array.isArray(raw) ? raw[0] : raw);
    let dropAfterFrames: number | undefined;
    if (meta.dataMode === 'mock' && req.mockProfile?.stream === 'reconnecting') {
      const n = (connections.get(meta.taskId) ?? 0) + 1;
      connections.set(meta.taskId, n);
      if (n === 1) dropAfterFrames = app.mock.transport.disconnectAfterEvents;
      if (connections.size > 1000) connections.clear();
    }
    streamTask(req, reply, app.tasks, meta, afterSeq, { keepAliveMs: app.config.sseKeepAliveMs, dropAfterFrames });
    return reply;
  });

  // 取消天然幂等：重复调用返回当前状态，已结束的任务不会被改成 cancelled。请求体可为空或 {}，内容被忽略。
  app.post<TaskParams>('/tasks/:taskId/cancel', { schema: { params } }, async (req, reply) => {
    const deviceId = sessionOf(req).deviceId;
    const result = app.tasks.cancel(req.params.taskId, deviceId);
    const { dataMode } = app.tasks.snapshot(req.params.taskId, deviceId);
    return sendOk(req, reply, result, dataMode);
  });
};
