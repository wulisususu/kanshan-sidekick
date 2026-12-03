import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { _electron, type ElectronApplication } from '@playwright/test';
import type { ApiResult, AskRequest, DecisionDepth, DecisionRequest, PlanRequest, ZhihuEvidence } from '../../src/shared/api/types';
import { MOOD_QUERY } from '../../../xieyao-stage/src/heart/logic';
import { MockApiClient } from '../fixtures/mock-client';

const excerpts = [
  '我在外地工作了很久，做这个决定之前每天都在想，回到家到底要做些什么。更新：回来三年了，我在离家很近的地方工作。',
  '搬家那个月，我每天吃过饭就沿着街道走一圈，把不知道能和谁说的话留在路上。',
  '我以前一直觉得必须把每一件事做对，那阵子我才慢慢学会允许自己犹豫一阵子。',
];
const evidence: ZhihuEvidence[] = excerpts.map((excerpt, i) => ({
  evidenceId: `fixture-answer-${i}`, sourceType: 'answer', questionId: '10101', answerId: `1010${i}`,
  questionTitle: '做了难下的决定后，你过得怎么样？', url: `https://www.zhihu.com/question/10101/answer/1010${i}`,
  authorName: i === 1 ? null : `读者 ${i + 1}`, authorHeadline: null, authorBadgeText: null, voteUpCount: 100 - i,
  excerpt, featuredComments: [{ authorName: null, content: '谢谢你写下这段经历。', likeCount: 3 }],
  commentCount: 1, authorityLevel: null, createTime: null, editTime: null, capturedAt: '2026-11-29T12:00:00Z',
}));

const neutralText = (_key: string, value: unknown) => typeof value === 'string'
  ? value.replace(/^\s*(?:\[示意\]|［示意］)/u, '').replace(/^示例答主/, '答主').replace(/^演示账号$/, '本地校验账号')
  : value;

/** Playwright 在启动应用前提供本机 HTTP 服务，桌面应用照常走会话、HTTP 与 SSE。 */
async function startFixtureServer(scenario: string) {
  const fixture = new MockApiClient({ scenario: () => scenario });
  const heartTasks = new Set<string>();
  const send = <T,>(res: ServerResponse, result: ApiResult<T>, mode = 'live') => {
    res.setHeader('content-type', 'application/json');
    res.statusCode = result.ok ? 200 : result.status || 503;
    res.end(JSON.stringify(result.ok ? { data: result.data, meta: { ...result.meta, dataMode: mode } } : { error: result.error }, neutralText));
  };
  const stream = async (req: IncomingMessage, res: ServerResponse, id: string) => {
    const control = new AbortController();
    res.on('close', () => control.abort());
    const cursor = req.headers['last-event-id'];
    await fixture.streamEvents(id, typeof cursor === 'string' ? cursor : null, control.signal, {
      onOpen: () => res.writeHead(200, { 'content-type': 'text/event-stream' }).flushHeaders(),
      onActivity: () => {},
      onEvent: (env) => { res.write(`id: ${env.eventId}\nevent: ${env.type}\ndata: ${JSON.stringify(env, neutralText)}\n\n`); },
    });
    res.end();
  };
  const route = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '', 'http://127.0.0.1');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const [group, id, action] = path.slice(1).split('/').map(decodeURIComponent);
    if (group === 'tasks' && action === 'events') return stream(req, res, id);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
    switch (path) {
      case '/health': res.end('{}'); return;
      case '/sessions': return send(res, await fixture.ensureSession());
      case '/usage': return send(res, await fixture.usage());
      case '/brief': {
        const result = await fixture.brief(Number(url.searchParams.get('limit')));
        return send(res, result, result.ok && result.data.stale ? 'cache' : 'live');
      }
      case '/game/high-vote/pack': {
        const result = await fixture.pack(Number(url.searchParams.get('limit')));
        if (result.ok && result.data.packId) result.data.packId = 'pack_fixture_test';
        return send(res, result, 'cache');
      }
      case '/ask': {
        const result = await fixture.ask(body as AskRequest);
        if (result.ok && !body.conversationId) result.data.conversationId = `conv_test_${result.data.taskId}`;
        return send(res, result);
      }
      case '/decision/plan': return send(res, await fixture.plan(body as PlanRequest));
      case '/decision': {
        const result = await fixture.decide(body as DecisionRequest);
        if (result.ok && Object.values(MOOD_QUERY).some((query) => body.question.startsWith(query))) heartTasks.add(result.data.taskId);
        return send(res, result);
      }
      case '/zhihu/account': return send(res, await (req.method === 'DELETE' ? fixture.zhihuUnbind() : fixture.zhihuAccount()));
      case '/zhihu/account/bind': return send(res, await fixture.zhihuBind());
      case '/zhihu/account/confirm': return send(res, await fixture.zhihuConfirm(body.attemptId, body.accept));
      case '/zhihu/favlists': return send(res, await fixture.zhihuFavlists());
      case '/zhihu/collections/recent': return send(res, await fixture.zhihuRecent());
      case '/favorites/discover': return send(res, await fixture.favoritesDiscover(body));
    }
    if (group === 'tasks') {
      if (action === 'cancel') return send(res, await fixture.cancel(id));
      const result = await fixture.getTask(id);
      if (result.ok && heartTasks.has(id)) {
        result.data = { ...result.data, status: 'succeeded', stage: 'search', evidence, evidenceComplete: true };
      }
      return send(res, result);
    }
    if (group === 'decision' && action === 'deepen') return send(res, await fixture.deepen(id, body.depth as DecisionDepth));
    if (group === 'zhihu' && id === 'favlists') {
      const favlist = path.split('/')[3];
      return send(res, await fixture.zhihuFavlistItems(decodeURIComponent(favlist), url.searchParams.get('offset')));
    }
    res.writeHead(404).end();
  };
  const server = createServer((req, res) => {
    void route(req, res).catch((error: unknown) => {
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: String(error), retryable: true } }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    setScenario: (next: string) => { scenario = next; },
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

const fixtureForApp = new WeakMap<ElectronApplication, Awaited<ReturnType<typeof startFixtureServer>>>();
export const electron = {
  async launch(options: Parameters<typeof _electron.launch>[0]) {
    const env = { ...(options?.env ?? process.env) };
    const server = await startFixtureServer(env.KANSHAN_E2E_SCENARIO ?? 'default');
    delete env.KANSHAN_E2E_SCENARIO;
    try {
      const app = await _electron.launch({ ...options, env: { ...env, KANSHAN_API_BASE: server.url } });
      fixtureForApp.set(app, server);
      app.once('close', server.close);
      try {
        // 避免绑定、查看原文等测试操作启动系统浏览器。
        await app.evaluate(({ shell }) => { shell.openExternal = async () => {}; });
        return app;
      } catch (error) {
        await app.close();
        throw error;
      }
    } catch (error) {
      server.close();
      throw error;
    }
  },
  setScenario(app: ElectronApplication, scenario: string) {
    const fixture = fixtureForApp.get(app);
    if (!fixture) throw new Error('应用未连接 Playwright 本机服务');
    fixture.setScenario(scenario);
  },
};
