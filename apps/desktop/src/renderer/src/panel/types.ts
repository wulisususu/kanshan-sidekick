import type { PanelOpenRequest } from '../../../shared/ipc';
import type { MemoryDraft } from '../../../shared/memory';
import type { PanelRoute } from '../../../shared/pet/animation';

/** 面板内导航意图：外部打开请求 + 面板内部跳转时携带的数据。 */
export interface PageIntent extends Omit<PanelOpenRequest, 'route'> {
  nonce: number;
  draft?: Partial<MemoryDraft>;
  /** 带入随手问的追问上下文。 */
  followUp?: string;
  /** 从报告页「继续追问」带入：输入区上方显示「接续自 ·《…》」小条，发送时把问题接在这个话题后面（可点 × 清除）。 */
  askContext?: { title: string };
  /** 打开设置时直接进入的子页面。 */
  section?: 'account' | 'companion';
}

export interface PageProps {
  intent: PageIntent;
  navigate: (route: PanelRoute, intent?: Omit<PageIntent, 'nonce'>) => void;
  close: () => void;
  toast: (text: string, action?: { label: string; run: () => void }) => void;
}
