/**
 * 用户回应与旅程状态（B5）：事件只允许一次有效回应（原子 UPDATE），回应由刘看山口吻生成；
 * 模型不可用时降级为固定模板，回应永远可用。快进到达见 JourneyStore.arrive。
 */
import type { ModelPort } from '../../core/model/port.js';
import { AppError } from '../../core/errors.js';
import type { QilvJourneyReplyRequest, QilvReplyData } from '../../core/types.js';
import type { JourneyStore } from './journey-store.js';

const SYSTEM_PROMPT = '你是刘看山（知乎吉祥物，北极狐），正在和用户旅行路上。根据发生的事件与用户的选择/回答，用刘看山的口吻回应一句（≤120 字，短句、有画面感、可以俏皮）。只输出 JSON：{"reply":"..."}';

const FALLBACK_BY_KIND = (optionLabel: string | null, text: string | null): string =>
  optionLabel ? `好，就按你说的——${optionLabel}。我们接着走。` : `收到：「${(text ?? '').slice(0, 30)}」。看山记下了，我们接着走。`;

export interface ReplyDeps {
  model: ModelPort;
  journeys: JourneyStore;
}

export async function replyToEvent(deps: ReplyDeps, ownerKey: string, req: QilvJourneyReplyRequest, mockMode: boolean): Promise<QilvReplyData> {
  const journey = deps.journeys.get(req.journeyId, ownerKey);
  if (!journey) throw new AppError('QILV_JOURNEY_NOT_FOUND');
  const event = deps.journeys.getEvent(req.eventId);
  if (!event || event.journeyId !== req.journeyId) throw new AppError('QILV_JOURNEY_NOT_FOUND');
  // 只有 pending 的事件可回应：已回应 / 到达后收口（skipped）/ 仍在生成的事件一律 409
  if (event.status !== 'pending') throw new AppError('QILV_EVENT_ANSWERED');

  const hasChoice = typeof req.choiceId === 'string';
  const hasText = typeof req.text === 'string';
  if (hasChoice === hasText) throw new AppError('VALIDATION_ERROR', { message: 'choiceId 与 text 必须二选一' });
  if (hasChoice && !event.options.some((o) => o.optionId === req.choiceId)) {
    throw new AppError('VALIDATION_ERROR', { message: '选项不属于这个事件' });
  }

  const kind = hasChoice ? 'choice' : 'text';
  const answerText = hasChoice ? req.choiceId! : req.text!.slice(0, 500);
  if (!deps.journeys.answerEvent(req.eventId, kind, answerText)) {
    throw new AppError('QILV_EVENT_ANSWERED');
  }

  let reply: string;
  if (mockMode) {
    reply = '［示意］好，就按你说的办，我们接着往前走。';
  } else {
    const optionLabel = hasChoice ? event.options.find((o) => o.optionId === req.choiceId)?.label ?? null : null;
    try {
      const raw = await deps.model.chatJson(
        {
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            {
              role: 'user',
              content: `事件：${event.narrative.map((n) => n.text).join(' ')}\n选项：${event.options.map((o) => `${o.optionId}=${o.label}`).join('；')}\n用户回应：${hasChoice ? `选择了「${optionLabel}」` : req.text}`,
            },
          ],
        },
        AbortSignal.timeout(12_000),
      );
      const parsed = JSON.parse(raw) as { reply?: unknown };
      reply = typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim().slice(0, 300) : FALLBACK_BY_KIND(optionLabel, hasText ? req.text! : null);
    } catch {
      reply = FALLBACK_BY_KIND(optionLabel, hasText ? req.text! : null);
    }
  }
  deps.journeys.setReply(req.eventId, reply);
  return { reply, nextLegIndex: event.legIndex + 1, finished: journey.status === 'arrived' };
}
