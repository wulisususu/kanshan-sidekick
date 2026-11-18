/**
 * 奇旅景点讲解引擎（B2）：知乎检索 → 模型挑选改写为刘看山台词 → 逐句 emit，句句可溯源。
 *
 * 溯源规则（B1 验收要求）：
 * - sourceIds 引用来源卡的 url（卡内唯一，前端按 url 映射）；
 * - fact（官方口径事实）与 story（网友经历）必须有至少一个合法来源，否则该句剔除——绝不生成无来源的景点事实；
 * - link（串场）/ staged（情境演绎）不带来源；
 * - 模型引用了 allowed 之外的 url → 带错误反馈修复一次，修复后仍不合法的句子丢弃，保留合法句；
 * - 检索不到：只发一句 kind=link 的“暂无可验证资料”提示，来源为空，任务照常成功。
 */
import type { ModelMessage, ModelPort } from '../../core/model/port.js';
import type { QuotaManager } from '../../core/quota.js';
import type { CachedZhihuSearch } from '../../core/zhihu/search.js';
import { sanitizeZhihuUrl, stripZhihuTitleSuffix } from '../../core/zhihu/url.js';
import { AppError } from '../../core/errors.js';
import type { QilvLine, SourceCard } from '../../core/types.js';
import type { QilvNarrationInput } from '../../core/engines.js';
import type { TaskContext } from '../../core/tasks/types.js';
import type { Clock } from '../../core/http.js';
import type { QilvCatalog } from './catalog.js';

const SYSTEM_PROMPT = [
  '你是刘看山（知乎吉祥物，一只北极狐），正在带游客游览景点。',
  '根据给出的知乎来源片段，挑选有趣的细节，改写成刘看山的口吻：短句、有画面感、每次不超过 6 句。',
  '规则：事实与网友经历必须引用给定来源（sourceIds 填来源的 url 原文）；你的串场话（过渡、感慨）kind 用 link 且不填 sourceIds；',
  '没有来源支撑的演绎内容 kind 用 staged 且不填 sourceIds；检索不到可靠信息就明说，不编造网友、引文或赞同数。',
  '只输出 JSON：{"lines":[{"text":"...","kind":"fact|story|link|staged","sourceIds":["来源url"]}]}',
].join('\n');

const REPAIR_PROMPT = '上一次输出里有不合法的句子：引用了未提供的来源、或 fact/story 没有来源。请只保留/重写合法句子，重新输出同样格式的 JSON。';

const NO_RESULT_LINE = '这一站看山还没找到可验证的资料（暂无可验证资料），咱们先看看画面，稍后再试试。';
const MODEL_TIMEOUT_MS = 45_000;
const MAX_LINES = 6;

export interface NarrationDeps {
  search: CachedZhihuSearch;
  model: ModelPort;
  quota: QuotaManager;
  clock: Clock;
  /** 场景与城市来自统一目录（不写死任何城市） */
  catalog: QilvCatalog;
}

interface RawLine {
  text?: unknown;
  kind?: unknown;
  sourceIds?: unknown;
}

function toCards(items: { title: string; url: string; contentText: string; authorName: string | null; voteUpCount: number | null; createTime?: string }[], capturedAt: string): SourceCard[] {
  const cards: SourceCard[] = [];
  for (const it of items) {
    const url = sanitizeZhihuUrl(it.url);
    if (!url) continue; // 不可信/带追踪参数的链接整条丢弃
    cards.push({
      title: stripZhihuTitleSuffix(it.title).slice(0, 120),
      url,
      authorName: it.authorName ?? null,
      voteUpCount: it.voteUpCount ?? null,
      excerpt: it.contentText?.slice(0, 160) ?? null,
      capturedAt,
    });
  }
  return cards;
}

/** 校验模型输出的一句：合法返回归一化的 QilvLine，不合法返回 null（不抛错——丢弃由调用方决定）。 */
function validLine(raw: RawLine, allowed: Set<string>, index: number): QilvLine | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  const kind = raw.kind;
  const ids = Array.isArray(raw.sourceIds) ? raw.sourceIds.filter((x): x is string => typeof x === 'string' && allowed.has(x)) : [];
  if (!text || text.length > 200) return null;
  if (kind === 'fact' || kind === 'story') return ids.length >= 1 ? { index, text, kind, sourceIds: ids } : null;
  if (kind === 'link' || kind === 'staged') return { index, text, kind, sourceIds: [] };
  return null;
}

function parseRawLines(json: string): RawLine[] {
  try {
    const parsed = JSON.parse(json) as { lines?: unknown };
    return Array.isArray(parsed?.lines) ? (parsed.lines as RawLine[]) : [];
  } catch {
    return [];
  }
}

export function createQilvNarrationEngine(deps: NarrationDeps) {
  return {
    async run(ctx: TaskContext<QilvNarrationInput>): Promise<void> {
      const input = ctx.input;
      const scene = deps.catalog.sceneOf(input.sceneId);
      const keyword = scene?.searchKeywords[0];
      if (!scene || !scene.liveNarration || !keyword) throw new AppError('VALIDATION_ERROR', { message: '这个景点暂不支持实时讲解' });
      const cityName = deps.catalog.cityOfScene(scene.id)?.name ?? '';

      ctx.emit('task.status', { status: 'running', stage: 'searching' });
      const searched = await deps.search.search(keyword, 3, ctx.signal);
      const capturedAt = new Date(deps.clock.now()).toISOString();
      const cards = toCards(
        searched.items.map((i) => ({ title: i.title, url: i.url, contentText: i.contentText ?? '', authorName: i.authorName, voteUpCount: i.voteUpCount })),
        capturedAt,
      );

      const emitDone = (lines: QilvLine[], sources: SourceCard[]): void => {
        for (const l of lines) ctx.emit('qilv.line', l);
        ctx.emit('qilv.sources', { sources });
      };

      if (cards.length === 0) {
        // 检索不到：如实说明，不编造
        emitDone([{ index: 0, text: NO_RESULT_LINE, kind: 'link', sourceIds: [] }], []);
        return;
      }

      deps.quota.consume({ resource: 'generalModel', deviceId: ctx.deviceId });
      const allowed = new Set(cards.map((c) => c.url));
      const excerpts = cards.map((c, i) => `[${i + 1}] ${c.title}\n作者：${c.authorName ?? '匿名'}；赞同：${c.voteUpCount ?? '未知'}\n摘录：${c.excerpt ?? '（无）'}\nurl：${c.url}`).join('\n\n');
      const userMsg = `景点：${scene.name}${cityName ? `（${cityName}）` : ''}\n知乎来源片段：\n${excerpts}`;
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]);
      // 模型不可用/超时一律按可重试的上游失败收口（任务 task.error retryable=true），不产出无来源内容
      const chatJson = (messages: ModelMessage[]): Promise<string> =>
        deps.model.chatJson({ messages }, signal).catch((err: unknown) => {
          if (err instanceof AppError) throw err;
          throw new AppError('UPSTREAM_UNAVAILABLE', { message: '讲解模型暂时不可用，稍后再试', cause: err });
        });

      let lines = parseRawLines(await chatJson([{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: userMsg }]))
        .map((r, i) => validLine(r, allowed, i))
        .filter((l): l is QilvLine => l !== null)
        .slice(0, MAX_LINES);
      if (lines.length === 0) {
        // 修复一次：把校验失败反馈给模型
        lines = parseRawLines(
          await chatJson([
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userMsg },
            { role: 'assistant', content: '（上次输出不合法）' },
            { role: 'user', content: REPAIR_PROMPT },
          ]),
        )
          .map((r, i) => validLine(r, allowed, i))
          .filter((l): l is QilvLine => l !== null)
          .slice(0, MAX_LINES);
      }
      lines = lines.map((l, i) => ({ ...l, index: i }));
      if (lines.length === 0) {
        emitDone([{ index: 0, text: '这一站的资料看山没能整理出可靠的讲解（暂无可验证资料），先看看画面吧。', kind: 'link', sourceIds: [] }], cards);
        return;
      }
      // 只保留被引用的来源卡，前端抽屉更干净
      const used = new Set(lines.flatMap((l) => l.sourceIds));
      emitDone(lines, cards.filter((c) => used.has(c.url)));
    },
  };
}
