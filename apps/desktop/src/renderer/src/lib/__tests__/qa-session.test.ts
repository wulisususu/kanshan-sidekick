import { describe, expect, it } from 'vitest';
import type { ApiResult, AskRequest } from '../../../../shared/api/types';
import type { TaskView } from '../../../../shared/task/model';
import { askWithRecovery, isExpiredConversation, isStaleConversation } from '../qa-session';

const expired = { ok: false as const, error: { code: 'VALIDATION_ERROR' as const, message: '找不到这个会话，请重新提问', retryable: false, details: [{ field: 'conversationId', reason: 'not_found' }] }, status: 400 };
const okView = (conversationId: string) => ({ ok: true as const, data: { taskId: 't1', conversationId } as TaskView, meta: { requestId: 'r', dataMode: 'live' as const, servedAt: '' } });
const req = (conversationId: string | null): AskRequest => ({ question: '下班后怎么学一门新技能？', conversationId, sourceContext: 'panel' });

describe('随手问：旧会话过期时无痛续接', () => {
  it('识别会话失效：details 精准命中，或旧服务只有文案', () => {
    expect(isExpiredConversation(expired.error)).toBe(true);
    expect(isExpiredConversation({ code: 'VALIDATION_ERROR', message: '找不到这个会话，请重新提问' })).toBe(true);
    expect(isExpiredConversation({ code: 'VALIDATION_ERROR', message: '问题至少 4 个字', details: [{ field: 'question', reason: 'too_short' }] })).toBe(false);
    expect(isExpiredConversation({ code: 'QUOTA_EXHAUSTED', message: '找不到这个会话' })).toBe(false);
    expect(isExpiredConversation(null)).toBe(false);
  });

  it('带着旧会话被拒：自动换新会话、用原问题重发一次', async () => {
    const calls: AskRequest[] = [];
    const ask = async (r: AskRequest): Promise<ApiResult<TaskView>> => {
      calls.push(r);
      return r.conversationId ? expired : okView('conv_new');
    };
    const { result, recovered } = await askWithRecovery(ask, req('conv_old'));
    expect(recovered).toBe(true);
    expect(result.ok && result.data.conversationId).toBe('conv_new');
    expect(calls.map((c) => c.conversationId)).toEqual(['conv_old', null]);
    expect(calls[1].question).toBe(calls[0].question);
  });

  it('只重发这一次：新会话也失败就如实返回错误，不循环', async () => {
    const calls: AskRequest[] = [];
    const ask = async (r: AskRequest): Promise<ApiResult<TaskView>> => {
      calls.push(r);
      return expired;
    };
    const { result, recovered } = await askWithRecovery(ask, req('conv_old'));
    expect(recovered).toBe(true);
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('新会话本来就没有 conversationId、或别的错误：不重发', async () => {
    let n = 0;
    const ask = async (): Promise<ApiResult<TaskView>> => {
      n++;
      return expired;
    };
    expect((await askWithRecovery(ask, req(null))).recovered).toBe(false);
    expect(n).toBe(1);
    const quota = async (): Promise<ApiResult<TaskView>> => ({ ok: false, error: { code: 'QUOTA_EXHAUSTED', message: '次数用完了', retryable: false }, status: 429 });
    expect((await askWithRecovery(quota, req('conv_old'))).recovered).toBe(false);
  });

  it('打开面板时：当前会话最近一轮超过 24 小时算过期；没有轮次不算', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    const t = (conversationId: string, at: string) => ({ conversationId, createdAt: at, updatedAt: at });
    const tasks = [t('a', '2026-12-02T09:00:00Z'), t('a', '2026-12-03T09:30:00Z'), t('b', '2026-12-04T09:00:00Z')];
    expect(isStaleConversation(tasks, 'a', now)).toBe(true);
    expect(isStaleConversation(tasks, 'b', now)).toBe(false);
    expect(isStaleConversation(tasks, 'c', now)).toBe(false);
    expect(isStaleConversation(tasks, null, now)).toBe(false);
  });
});
