import contentJson from '../content.json';
import type {QilvLineKind, QilvNarrativeItem, SourceCard} from './types';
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

const toSourceCard = (s: LocalSource): SourceCard => ({
  title: s.title,
  url: s.url,
  authorName: s.publisher ?? null,
  voteUpCount: null,
  excerpt: s.quote ?? null,
  capturedAt: null,
});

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
        sources[sid] = toSourceCard(card);
        ids.push(sid);
      }
    }
    return {index, text: l.text, kind, sourceIds: ids};
  });

  return {lines, sources, status: 'succeeded', fromSnapshot: false, offline: true, notice: OFFLINE_NOTICE};
}

/** 把某条本地追问答复转成契约的叙事项，供事件卡复用 */
export function offlineNarrativeItem(line: LocalLine): QilvNarrativeItem {
  const kind = toQilvKind(line.kind);
  return {
    text: line.text,
    kind,
    sourceIds: kind === 'staged' ? [] : (line.sources ?? []).filter((s) => content.sources[s]),
  };
}

/**
 * 判断某个错误是否应当切到离线脚本。
 *
 * 判据要同时看错误码和 HTTP 状态：后端未部署时拿到的是 404，
 * 只认白名单错误码会把演示卡在规划页（真实环境里踩过这个坑）。
 */
export function shouldFallbackOffline(err: unknown): boolean {
  const code = (err as {code?: string})?.code;
  const status = (err as {status?: number})?.status;

  // 网络层异常（fetch reject，没有响应）：直接降级，别把演示卡住
  if (!code && status === undefined) return true;

  // 这些是正常业务状态，各自有专门处理，不该降级
  if (code === 'EVENT_CURSOR_EXPIRED') return false; // 应改查任务快照
  if (code === 'QILV_JOURNEY_ARRIVED') return false; // 旅程已到达
  if (code === 'QILV_UNKNOWN_CITY') return false; // 用户输错城市，要提示而不是假装成功

  if (['UNAUTHORIZED', 'QUOTA_EXHAUSTED', 'FEATURE_DISABLED', 'UPSTREAM_UNAVAILABLE'].includes(code ?? '')) return true;

  // 服务端不可用 / 接口不存在（后端未部署）→ 降级
  if (status !== undefined && (status >= 500 || status === 404 || status === 0)) return true;

  // 其余 4xx 多半是调用方参数问题，应当暴露出来而不是悄悄降级
  return false;
}
