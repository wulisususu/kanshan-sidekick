/**
 * 决策报告顶部摘要的核对标记（契约 V1.1 ReportVerification.summary）。
 * 摘要是最醒目的结论：只有服务端确认它与核对后的观点一致（或已按核对结果改写）才标“已核对”；
 * 其余情况一律明确标出，withheld 时摘要文字是系统说明，界面按说明样式显示。
 */
import type { ReportVerification } from '../api/types';

export interface SummaryBadge {
  label: string;
  tone: 'ok' | 'warn';
  title: string;
  /** 摘要是系统说明而不是看山的归纳。 */
  systemNote: boolean;
}

export function summaryBadge(v: ReportVerification | undefined): SummaryBadge {
  const unchecked: SummaryBadge = { label: '总结未核对', tone: 'warn', title: '这段总结没有和核对后的观点逐一对照，请以下面的观点和来源为准', systemNote: false };
  if (!v || v.status !== 'checked') return unchecked;
  switch (v.summary) {
    case 'checked':
      return { label: '已核对', tone: 'ok', title: '核对确认这段总结只依据得到回答支持的观点', systemNote: false };
    case 'revised':
      return { label: '已按核对结果改写', tone: 'ok', title: '原来的总结用到了没有得到回答支持的内容，已按核对后的观点改写', systemNote: false };
    case 'withheld':
      return { label: '原总结未展示', tone: 'warn', title: '原来的总结可能用到了被删掉的观点，所以不再显示', systemNote: true };
    default:
      return unchecked;
  }
}
