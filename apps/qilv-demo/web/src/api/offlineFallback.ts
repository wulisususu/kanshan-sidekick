import contentJson from '../content.json';
import {QilvApiError, type QilvLineKind, type QilvNarrativeItem, type SourceCard} from './types';
import type {NarrationResult} from './QilvApiClient';

/**
 * 离线降级数据源（F5-4）。
 *
 * 把仓库里已有的 content.json 包装成与契约同形的结构，
 * 让 API 不可用（401 / 额度不足 / 断网）时演示仍能跑完整闭环。
 *
 * 纪律：离线数据必须被显式标注，不得冒充实时检索结果。
 */

type LocalLine = {id: string; kind: string; text: string; sources?: string[]};
type LocalScene = {name: string; lines: LocalLine[]; followups: {q: string; a: LocalLine}[]};
type LocalSource = {title: string; publisher: string; date: string; url: string; quote: string};

const content = contentJson as unknown as {
  scenes: Record<string, LocalScene>;
  sources: Record<string, LocalSource>;
};

/** 本地 kind → 契约 QilvLineKind。本地没有真实网友经历时不冒充 story。 */
const KIND_MAP: Record<string, QilvLineKind> = {
  official: 'fact',
  media: 'fact',
  poem: 'fact',
  guide: 'story',
  common: 'fact',
  story: 'link',
  // 资料不足：按契约属于无来源支撑的创作内容，必须明示为情境演绎
  unknown: 'staged',
};

export const toQilvKind = (localKind: string): QilvLineKind => KIND_MAP[localKind] ?? 'staged';

// 离线来源是人工核对过的官网 / 媒体资料，不是知乎回答：发布方写进标题，作者与赞同数一律 null，不伪造
const toSourceCard = (s: LocalSource): SourceCard => ({
  title: s.publisher ? `${s.title}（${s.publisher}）` : s.title,
  url: s.url,
  authorName: null,
  voteUpCount: null,
  excerpt: s.quote ?? null,
  capturedAt: null,
});

/** 本地来源 id → url；sourceIds 统一用 url，与在线结果同构 */
const urlOf = (sid: string): string | null => content.sources[sid]?.url ?? null;

/** 离线标识：界面必须显示它，说明这不是实时检索结果 */
export const OFFLINE_NOTICE = '离线演示脚本（来源已人工核对，非实时检索）';

/** 取某个场景的讲解，结构与 collectNarration 的返回一致 */
export function offlineNarration(sceneId: string): NarrationResult & {offline: true; notice: string} {
  const scene = content.scenes[sceneId];
  const sources: Record<string, SourceCard> = {};

  const lines = (scene?.lines ?? []).map((l, index) => {
    const kind = toQilvKind(l.kind);
    const ids: string[] = [];
    // staged（情境演绎）按契约不带来源
    if (kind !== 'staged') {
      for (const sid of l.sources ?? []) {
        const card = content.sources[sid];
        if (!card) continue;
        sources[card.url] = toSourceCard(card);
        ids.push(card.url);
      }
    }
    return {index, text: l.text, kind, sourceIds: ids};
  });

  return {lines, sources, status: 'succeeded', error: null, fromSnapshot: false, offline: true, notice: OFFLINE_NOTICE};
}

/** 把某条本地追问答复转成契约的叙事项，供事件卡复用 */
export function offlineNarrativeItem(line: LocalLine): QilvNarrativeItem {
  const kind = toQilvKind(line.kind);
  return {
    text: line.text,
    kind,
    sourceIds: kind === 'staged' ? [] : (line.sources ?? []).map(urlOf).filter((u): u is string => u !== null),
  };
}

/**
 * 是否“连不上后端”——只有这种情况才自动切离线脚本（并在界面显式标注）。
 *
 * - fetch 本身失败（NETWORK_ERROR / 普通 Error）；
 * - 拿到的不是后端的契约错误体（代理错误页 502/504、静态服务器 404 —— fromServer=false）；
 * - 后端在线但没有奇旅路由（404 VALIDATION_ERROR「接口不存在」），等同未部署。
 *
 * 后端给出的业务错误（额度、功能关闭、模型不可用、鉴权、内部错误）一律不自动切：
 * 那是真实失败，必须如实展示，不能变成一段“成功的离线旅程”。
 */
export function shouldFallbackOffline(err: unknown): boolean {
  if (!(err instanceof QilvApiError)) {
    const code = (err as {code?: string})?.code;
    return !code; // 普通 Error / TypeError：网络层异常
  }
  if (err.code === 'NETWORK_ERROR' || err.status === 0) return true;
  if (!err.fromServer) return err.status === 404 || err.status >= 500;
  return err.status === 404 && err.code === 'VALIDATION_ERROR';
}

/** 真实失败但可以“提供”离线演示让用户自己选（界面上是一个明确的按钮，不自动切换） */
const OFFER_OFFLINE = new Set(['QUOTA_EXHAUSTED', 'RATE_LIMITED', 'FEATURE_DISABLED', 'UPSTREAM_UNAVAILABLE', 'ACCESS_CODE_REQUIRED', 'AUTH_REQUIRED', 'INTERNAL_ERROR', 'INVALID_SESSION']);

export function offerOfflineFor(err: unknown): boolean {
  if (shouldFallbackOffline(err)) return true;
  return err instanceof QilvApiError && OFFER_OFFLINE.has(err.code);
}
