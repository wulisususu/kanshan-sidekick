import {QilvApiClient} from './QilvApiClient';
import {createHttpTransport} from './httpTransport';
import {SessionManager} from './session';
import {JourneyController, webJourneyStorage} from '../journey/controller';
import {LiveNarrationStore, webTaskIndex} from '../stage/liveNarration';
import type {QilvEventData} from './types';

/**
 * 组装真实调用链：SessionManager → HTTP 传输 → QilvApiClient → JourneyController。
 *
 * API 源：
 * - 本地开发 / 同源部署：VITE_QILV_API_BASE 留空，请求走相对路径 /api/v1（开发时由 Vite 代理到后端）；
 * - 前后端分域部署：VITE_QILV_API_BASE 填后端的公开地址。它是公开地址，不是密钥；
 *   前端不读取、也不打包任何服务端 API Key / 知乎 Access Secret。
 */
export function createQilvServices(opts: {offlineEvents?: QilvEventData[]} = {}) {
  const baseUrl = (import.meta.env.VITE_QILV_API_BASE as string | undefined)?.replace(/\/$/, '') ?? '';
  const session = new SessionManager({baseUrl});
  const client = new QilvApiClient(createHttpTransport({baseUrl, session}));
  const journey = new JourneyController({client, offlineEvents: opts.offlineEvents, storage: webJourneyStorage()});
  const narration = new LiveNarrationStore({client, index: webTaskIndex()});
  return {session, client, journey, narration};
}

export type QilvServices = ReturnType<typeof createQilvServices>;
