/**
 * 奇旅（qilv）任务契约（B1）：端点请求/事件信封/快照字段/归并规则在 openapi.yaml 冻结后必须全部可校验。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadContract } from '../../src/core/contract.js';
import { applyEvent, initialSnapshot } from '../../src/core/tasks/snapshot.js';
import type { TaskSnapshot } from '../../src/core/types.js';
import { CONTRACTS_DIR } from '../helpers.js';

const contract = loadContract(CONTRACTS_DIR);
const envelopeOf = (type: string, data: unknown) => ({ eventId: 'tsk_qilv_1:1', taskId: 'tsk_qilv_1', type, occurredAt: '2026-11-18T00:00:00.000Z', data });

describe('奇旅契约（B1）', () => {
  it('旅程规划请求：合法通过；交通方式超 20 字、缺失目的地被拒', () => {
    const ok = { origin: 'nanjing', destination: 'hangzhou', transport: '骑行' };
    expect(contract.validate('QilvJourneyPlanRequest', ok).ok).toBe(true);
    expect(contract.validate('QilvJourneyPlanRequest', { ...ok, transport: '骑'.repeat(21) }).ok).toBe(false);
    expect(contract.validate('QilvJourneyPlanRequest', { origin: 'nanjing', transport: '骑行' }).ok).toBe(false);
  });

  it('讲解与事件请求 schema 存在且校验', () => {
    expect(contract.validate('QilvNarrateRequest', { sceneId: 'monkey' }).ok).toBe(true);
    expect(contract.validate('QilvNarrateRequest', { sceneId: '' }).ok).toBe(false);
    expect(contract.validate('QilvJourneyEventRequest', { journeyId: 'jny_1', legIndex: 0 }).ok).toBe(true);
    expect(contract.validate('QilvJourneyEventRequest', { journeyId: 'jny_1', legIndex: -1 }).ok).toBe(false);
    expect(contract.validate('QilvJourneyReplyRequest', { journeyId: 'jny_1', eventId: 'evt_1', choiceId: 'a' }).ok).toBe(true);
    expect(contract.validate('QilvJourneyReplyRequest', { journeyId: 'jny_1', eventId: 'evt_1', text: '' }).ok).toBe(false);
    expect(contract.validate('QilvJourneyArriveRequest', { journeyId: 'jny_1' }).ok).toBe(true);
  });

  it('qilv.line / qilv.sources / qilv.event 三种事件过 TaskEventEnvelope；sourceIds 只要求字符串数组（真实性由引擎校验）', () => {
    const line = envelopeOf('qilv.line', { index: 0, text: '［示意］红山的猴山是招牌', kind: 'story', sourceIds: ['ev_1'] });
    expect(contract.validate('TaskEventEnvelope', line).ok).toBe(true);
    expect(contract.validate('TaskEventEnvelope', envelopeOf('qilv.line', { index: 0, text: 'x', kind: 'nope', sourceIds: [] })).ok).toBe(false);

    const sources = envelopeOf('qilv.sources', {
      sources: [{ title: '［示意］来源', url: 'https://www.zhihu.com/question/1/answer/1', excerpt: '［示意］摘录', authorName: '示意作者', voteUpCount: 12, capturedAt: '2026-11-18T00:00:00.000Z' }],
    });
    expect(contract.validate('TaskEventEnvelope', sources).ok).toBe(true);

    const eventData = {
      eventId: 'evt_1',
      theme: 'scenery',
      narrative: ['［示意］路过一座大桥'],
      options: [
        { optionId: 'a', label: '停下来拍照' },
        { optionId: 'b', label: '继续赶路' },
      ],
      sources: [{ title: '［示意］来源', url: 'https://zhuanlan.zhihu.com/p/1', excerpt: '［示意］摘录', authorName: null, voteUpCount: null, capturedAt: '2026-11-18T00:00:00.000Z' }],
    };
    const event = envelopeOf('qilv.event', eventData);
    expect(contract.validate('TaskEventEnvelope', event).ok).toBe(true);
    // 选项数量 2–3
    expect(contract.validate('TaskEventEnvelope', envelopeOf('qilv.event', { ...eventData, options: [{ optionId: 'a', label: 'x' }] })).ok).toBe(false);
  });

  it('TaskSnapshot 带可选 qilvNarration / qilvEvent 字段', () => {
    const snap: TaskSnapshot = {
      ...initialSnapshot('tsk_qilv_1', 'qilv', '2026-11-18T00:00:00.000Z'),
      qilvNarration: { lines: [{ index: 0, text: '［示意］句子', kind: 'fact', sourceIds: [] }] },
      qilvEvent: null,
    };
    expect(contract.validate('TaskSnapshot', snap).ok).toBe(true);
    expect(initialSnapshot('tsk_qilv_1', 'qilv', '2026-11-18T00:00:00.000Z').qilvNarration).toBeNull();
  });

  it('mock 流 qilv-narrate-success / qilv-event-success 每帧都能过信封', () => {
    for (const file of ['qilv-narrate-success.json', 'qilv-event-success.json']) {
      const frames = JSON.parse(readFileSync(join(CONTRACTS_DIR, 'mock/streams', file), 'utf8')) as { at: number; type: string; data: unknown }[];
      expect(frames.length).toBeGreaterThan(2);
      for (const f of frames) {
        const r = contract.validate('TaskEventEnvelope', envelopeOf(f.type, f.data));
        expect(r.ok).toBe(true);
      }
    }
  });

  it('归并：qilv.line 追加去重、qilv.sources 写 sources、qilv.event 写 qilvEvent', () => {
    let s: TaskSnapshot = initialSnapshot('tsk_qilv_1', 'qilv', '2026-11-18T00:00:00.000Z');
    const at = '2026-11-18T00:00:01.000Z';
    s = applyEvent(s, { seq: 1, type: 'qilv.line', occurredAt: at, data: { index: 0, text: '第一句', kind: 'story', sourceIds: ['ev_1'] } });
    s = applyEvent(s, { seq: 2, type: 'qilv.line', occurredAt: at, data: { index: 0, text: '第一句（重复帧）', kind: 'story', sourceIds: ['ev_1'] } });
    s = applyEvent(s, { seq: 3, type: 'qilv.line', occurredAt: at, data: { index: 1, text: '第二句', kind: 'fact', sourceIds: [] } });
    expect(s.qilvNarration?.lines.map((l) => l.index)).toEqual([0, 1]);

    s = applyEvent(s, {
      seq: 4,
      type: 'qilv.sources',
      occurredAt: at,
      data: { sources: [{ title: '来源', url: 'https://www.zhihu.com/question/1/answer/1', excerpt: '摘录', authorName: null, voteUpCount: null, capturedAt: at }] },
    });
    expect(s.sources).toHaveLength(1);

    const evt = { eventId: 'evt_9', theme: 'food' as const, narrative: ['路过小吃摊'], options: [{ optionId: 'a', label: '尝一口' }, { optionId: 'b', label: '赶路' }], sources: [] };
    s = applyEvent(s, { seq: 5, type: 'qilv.event', occurredAt: at, data: evt });
    expect(s.qilvEvent?.eventId).toBe('evt_9');
  });
});
