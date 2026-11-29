import { describe, expect, it } from 'vitest';
import type { Claim, DecisionReport } from '../api/types';
import { deltaText, riskTotal } from '../decision/delta';

const c = (text: string): Claim => ({ text, evidenceIds: ['E1'] }) as Claim;
const rep = (n: { cons: number; dis: number; risks: number; minority?: number; app?: number }): DecisionReport =>
  ({
    summary: '总结',
    consensus: Array.from({ length: n.cons }, (_, i) => c(`共识${i}`)),
    disagreements: Array.from({ length: n.dis }, (_, i) => ({ topic: `分歧${i}`, sides: [] })),
    risks: Array.from({ length: n.risks }, (_, i) => c(`风险${i}`)),
    minorityViews: Array.from({ length: n.minority ?? 0 }, (_, i) => c(`少数${i}`)),
    applicability: Array.from({ length: n.app ?? 0 }, (_, i) => c(`适用${i}`)),
    limitations: ['局限不计数'],
  }) as unknown as DecisionReport;

describe('deltaText', () => {
  it('多读了几条 + 多出的部分', () => {
    expect(deltaText(rep({ cons: 3, dis: 1, risks: 2, minority: 1, app: 2 }), rep({ cons: 5, dis: 2, risks: 4, minority: 2, app: 3 }), 30)).toBe(
      '比精简版多读了 15 条回答：多出 1 处分歧、4 条风险与适用条件、2 条共识。可以切回精简版对照。',
    );
  });

  it('回答不到 15 条时不说多读了几条；有减少也如实说', () => {
    expect(deltaText(rep({ cons: 2, dis: 2, risks: 1 }), rep({ cons: 2, dis: 1, risks: 2 }), 9)).toBe(
      '每条回答都读得更完整：多出 1 条风险与适用条件，合并或删掉了 1 处分歧。可以切回精简版对照。',
    );
  });

  it('条数完全一样', () => {
    expect(deltaText(rep({ cons: 2, dis: 1, risks: 1 }), rep({ cons: 2, dis: 1, risks: 1 }), 20)).toBe('比精简版多读了 5 条回答，各部分条数和精简版一样。可以切回精简版对照。');
  });

  it('riskTotal 不计局限', () => {
    expect(riskTotal(rep({ cons: 0, dis: 0, risks: 2, minority: 1, app: 1 }))).toBe(4);
  });
});
