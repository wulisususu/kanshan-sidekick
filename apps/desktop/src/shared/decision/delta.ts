/**
 * 深入分析（排版稿 ④）：深入版比精简版多了什么。
 * 只按两版各部分的条数对比，不逐句比对——两次模型输出措辞不同，逐句匹配不可靠。有增有减都如实说。
 */
import type { DecisionReport } from '../api/types';

/** 精简 / 深入两档读多少条回答（与 backend/src/core/decision/report.ts 的 DEPTH_LIMITS 一致），只用于说明文字。 */
export const COMPACT_EVIDENCE = 15;
export const FULL_EVIDENCE = 30;

/** 「风险与局限」模块里的观点条数（风险 + 少数派 + 适用条件；局限是纯文字，不计）。 */
export const riskTotal = (r: DecisionReport): number => r.risks.length + r.minorityViews.length + r.applicability.length;

export function deltaText(compact: DecisionReport, full: DecisionReport, evidenceCount: number): string {
  const read = evidenceCount > COMPACT_EVIDENCE ? `比精简版多读了 ${Math.min(evidenceCount, FULL_EVIDENCE) - COMPACT_EVIDENCE} 条回答` : '每条回答都读得更完整';
  const changes: [number, string][] = [
    [full.disagreements.length - compact.disagreements.length, '处分歧'],
    [riskTotal(full) - riskTotal(compact), '条风险与适用条件'],
    [full.consensus.length - compact.consensus.length, '条共识'],
  ];
  const more = changes.filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}`);
  const less = changes.filter(([n]) => n < 0).map(([n, unit]) => `${-n} ${unit}`);
  const parts = [...(more.length ? [`多出 ${more.join('、')}`] : []), ...(less.length ? [`合并或删掉了 ${less.join('、')}`] : [])];
  return parts.length ? `${read}：${parts.join('，')}。可以切回精简版对照。` : `${read}，各部分条数和精简版一样。可以切回精简版对照。`;
}
