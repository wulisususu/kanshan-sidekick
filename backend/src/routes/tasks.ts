/** API-10/11/12 通用任务：快照、SSE、取消（队长）。随手问与决策台共用。 */
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { sendOk } from '../core/http.js';
import { sessionOf } from '../core/session.js';
import { resolveCursor, streamTask } from '../core/tasks/sse.js';

type TaskParams = { Params: { taskId: string } };

const params = {
  type: 'object',
  required: ['taskId'],
  properties: { taskId: { type: 'string', minLength: 1, maxLength: 128 } },
} as const;

/** Mock 断线演示：直接断开底层连接，客户端只能得到网络错误（不返回任何 HTTP 响应）。 */
function dropConnection(reply: FastifyReply): FastifyReply {
  reply.hijack();
  reply.raw.socket?.destroy();
  return reply;
}

export const taskRoutes: FastifyPluginAsync = async (app) => {
  app.get<TaskParams>('/tasks/:taskId', { schema: { params } }, async (req, reply) => {
    const { snapshot, dataMode } = app.tasks.snapshot(req.params.taskId, sessionOf(req).ownerKey);
    if (dataMode === 'mock' && app.mockTransport.refuseSnapshot(req.params.taskId)) return dropConnection(reply);
    return sendOk(req, reply, snapshot, dataMode);
  });

  app.get<TaskParams>('/tasks/:taskId/events', { schema: { params } }, async (req, reply) => {
    const meta = app.tasks.meta(req.params.taskId, sessionOf(req).ownerKey);
    const raw = req.headers['last-event-id'];
    const afterSeq = resolveCursor(meta, Array.isArray(raw) ? raw[0] : raw);
    let dropAfterFrames: number | undefined;
    if (meta.dataMode === 'mock') {
      const t = app.mockTransport.onStream(meta.taskId);
      if (t === 'refuse') return dropConnection(reply);
      dropAfterFrames = t.dropAfterFrames;
    }
    streamTask(req, reply, app.tasks, meta, afterSeq, { keepAliveMs: app.config.sseKeepAliveMs, dropAfterFrames });
    return reply;
  });

  // 取消天然幂等：重复调用返回当前状态，已结束的任务不会被改成 cancelled。请求体可为空或 {}，内容被忽略。
  app.post<TaskParams>('/tasks/:taskId/cancel', { schema: { params } }, async (req, reply) => {
    const ownerKey = sessionOf(req).ownerKey;
    const result = app.tasks.cancel(req.params.taskId, ownerKey);
    const { dataMode } = app.tasks.snapshot(req.params.taskId, ownerKey);
    return sendOk(req, reply, result, dataMode);
  });
};
