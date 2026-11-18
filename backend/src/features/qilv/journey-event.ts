/**
 * 路上事件引擎（B4）：一次知乎检索 → 刘看山叙事 + 2–3 个选项，句句可溯源。
 * 主题五类（V1.3 §3.2）：风景/人情/美食/状态/突发。检索无结果或模型不可用 → 任务失败可重试，
 * 事件行由路由层删除（主题释放）。授权演示缓存 = CachedZhihuSearch 内建 TTL 缓存：
 * 同查询命中缓存不重复扣额度，SourceCard.capturedAt 如实标注真实抓取时间，不冒充实时。
 */
import type { ModelMessage, ModelPort } from '../../core/model/port.js';
import type { QuotaManager } from '../../core/quota.js';
import type { CachedZhihuSearch } from '../../core/zhihu/search.js';
import { sanitizeZhihuUrl, stripZhihuTitleSuffix } from '../../core/zhihu/url.js';
import { AppError } from '../../core/errors.js';
import type { QilvEventData, QilvEventTheme, SourceCard } from '../../core/types.js';
import type { QilvJourneyEventInput } from '../../core/engines.js';
import type { TaskContext } from '../../core/tasks/types.js';
import type { Clock } from '../../core/http.js';
import type { JourneyStore } from './journey-store.js';

export const THEMES: { key: QilvEventTheme; label: string; query: string }[] = [
  { key: 'scenery', label: '风景', query: '路上 风景 大桥' },
  { key: 'people', label: '人情', query: '路上 遇到 热心' },
  { key: 'food', label: '美食', query: '路边 小吃' },
  { key: 'condition', label: '状态', query: '长途 累 怎么办' },
  { key: 'incident', label: '突发', query: '路上 爆胎 暴雨' },
];

const SYSTEM_PROMPT = [
  '你是刘看山（知乎吉祥物），正在和用户骑行/旅行路上。根据给定的知乎来源片段，写一段路上发生的事：',
  '1–3 句叙事（短句、有画面感）+ 2–3 个用户可选的应对选项（optionId 用 a/b/c）。',
  '有来源的内容 kind 用 fact/story 并在 sourceIds 填来源 url；没有来源的演绎必须 kind=staged 且不填 sourceIds，不许把编的当成网友经历。',
  '只输出 JSON：{"narrative":[{"text":"...","kind":"story","sourceIds":["url"]}],"options":[{"optionId":"a","label":"..."}]}',
].join('\n');

const REPAIR_PROMPT = '上一次输出不合法（引用未提供的来源 / fact 或 story 没有来源 / 选项数量不对）。请修正后重新输出同样格式的 JSON。';

const MODEL_TIMEOUT_MS = 45_000;

export interface JourneyEventDeps {
  search: CachedZhihuSearch;
  model: ModelPort;
  quota: QuotaManager;
  clock: Clock;
  journeys: JourneyStore;
}

interface RawItem {
  text?: unknown;
  kind?: unknown;
  sourceIds?: unknown;
}
interface RawEvent {
  narrative?: unknown;
  options?: unknown;
}

function validNarrativeItem(raw: RawItem, allowed: Set<string>): { text: string; kind: 'fact' | 'story' | 'link' | 'staged'; sourceIds: string[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  const kind = raw.kind;
  const ids = Array.isArray(raw.sourceIds) ? raw.sourceIds.filter((x): x is string => typeof x === 'string' && allowed.has(x)) : [];
  if (!text || text.length > 200) return null;
  if (kind === 'fact' || kind === 'story') return ids.length >= 1 ? { text, kind, sourceIds: ids } : null;
  if (kind === 'link' || kind === 'staged') return { text, kind, sourceIds: [] };
  return null;
}

function validOptions(raw: unknown): { optionId: string; label: string }[] | null {
  if (!Array.isArray(raw)) return null;
  const opts = raw
    .filter((o): o is { optionId?: unknown; label?: unknown } => !!o && typeof o === 'object')
    .map((o) => ({ optionId: String(o.optionId ?? '').slice(0, 40), label: String(o.label ?? '').slice(0, 40) }))
    .filter((o) => o.optionId && o.label);
  const ids = new Set(opts.map((o) => o.optionId));
  return opts.length >= 2 && opts.length <= 3 && ids.size === opts.length ? opts : null;
}

function parseEventJson(raw: string, allowed: Set<string>): { narrative: QilvEventData['narrative']; options: QilvEventData['options'] } | null {
  let parsed: RawEvent;
  try {
    parsed = JSON.parse(raw) as RawEvent;
  } catch {
    return null;
  }
  const narrative = Array.isArray(parsed.narrative)
    ? (parsed.narrative as RawItem[]).map((r) => validNarrativeItem(r, allowed)).filter((x): x is NonNullable<ReturnType<typeof validNarrativeItem>> => x !== null).slice(0, 3)
    : [];
  const options = validOptions(parsed.options);
  if (narrative.length < 1 || !options) return null;
  return { narrative, options };
}

export function createQilvJourneyEventEngine(deps: JourneyEventDeps) {
  return {
    async run(ctx: TaskContext<QilvJourneyEventInput>): Promise<void> {
      const input = ctx.input;
      const theme = THEMES.find((t) => t.key === input.theme)!;
      try {
        ctx.emit('task.status', { status: 'running', stage: 'searching' });
        const excludeUrls = deps.journeys.eventSourceUrls(input.excludeEventIds);
        const query = `${input.transportRaw} ${input.regionHint} ${theme.query}`;
        const searched = await deps.search.search(query, 4, ctx.signal);
        const capturedAt = new Date(deps.clock.now()).toISOString();
        const cards: SourceCard[] = [];
        for (const it of searched.items) {
          const url = sanitizeZhihuUrl(it.url);
          if (!url || excludeUrls.has(url)) continue; // 不可信链接丢弃；已用过的来源避开（去重）
          cards.push({
            title: stripZhihuTitleSuffix(it.title).slice(0, 120),
            url,
            authorName: it.authorName ?? null,
            voteUpCount: it.voteUpCount ?? null,
            excerpt: (it.contentText ?? '').slice(0, 160) || null,
            capturedAt,
          });
        }
        if (cards.length === 0) throw new AppError('UPSTREAM_UNAVAILABLE', { message: '这一段路上暂时没遇到什么（没有检索到可用内容），稍后再试' });

        deps.quota.consume({ resource: 'generalModel', deviceId: ctx.deviceId });
        const allowed = new Set(cards.map((c) => c.url));
        const excerpts = cards.map((c, i) => `[${i + 1}] ${c.title}\n作者：${c.authorName ?? '匿名'}；赞同：${c.voteUpCount ?? '未知'}\n摘录：${c.excerpt ?? '（无）'}\nurl：${c.url}`).join('\n\n');
        const userMsg = `交通方式：${input.transportRaw}；途经：${input.regionHint}；主题：${theme.label}\n知乎来源片段：\n${excerpts}`;
        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]);
        const chatJson = (messages: ModelMessage[]): Promise<string> =>
          deps.model.chatJson({ messages }, signal).catch((err: unknown) => {
            if (err instanceof AppError) throw err;
            throw new AppError('UPSTREAM_UNAVAILABLE', { message: '路上故事的模型暂时不可用，稍后再试', cause: err });
          });

        let parsed = parseEventJson(
          await chatJson([
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userMsg },
          ]),
          allowed,
        );
        if (!parsed) {
          parsed = parseEventJson(
            await chatJson([
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: userMsg },
              { role: 'assistant', content: '（上次输出不合法）' },
              { role: 'user', content: REPAIR_PROMPT },
            ]),
            allowed,
          );
        }
        if (!parsed) throw new AppError('UPSTREAM_UNAVAILABLE', { message: '这段路的故事没能整理好，稍后再试' });

        const used = new Set(parsed.narrative.flatMap((n) => n.sourceIds));
        const sources = cards.filter((c) => used.has(c.url));
        // 事件 ID = 路由层先建好的事件行 ID：对外（qilv.event/回应）与库内是同一个 ID
        const data: QilvEventData = { eventId: input.eventRowId, theme: theme.key, narrative: parsed.narrative, options: parsed.options, sources };
        // 先落库再 emit：生成期间用户已快进到达时事件已被收口（skipped），不能翻回 pending，
        // 也不再对外发出一个无法回应的事件。
        if (!deps.journeys.markPending(input.eventRowId, data.narrative, data.options, sources)) return;
        ctx.emit('qilv.event', data);
      } catch (err) {
        // 生成失败：删除仍在 generating 的行，主题释放供重试（已到达收口的行保持 skipped）
        deps.journeys.removeEvent(input.eventRowId);
        throw err;
      }
    },
  };
}
