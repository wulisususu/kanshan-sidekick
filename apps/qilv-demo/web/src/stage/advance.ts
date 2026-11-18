/**
 * 点画面推进台词的命中规则（F2）。
 *
 * 判断"这一下点击算不算点了画面"。交互控件必须吞掉点击，
 * 否则点选项会同时触发跳转和推进一句台词。
 *
 * 用 closest 而非直接比对 target：真实事件的 target 往往是控件内部的
 * 文字节点或图标（比如 .go 里的 <span>），必须沿祖先链回溯。
 */
const BLOCKING_SELECTOR =
  'button, a, input, textarea, select, label, [role="button"], .drawer, .choices, .skip';

export function shouldAdvanceOnClick(target: Element | null): boolean {
  if (!target) return false;
  // 文本节点等非 Element 目标没有 closest，防御一下避免事件处理里抛错
  if (typeof target.closest !== 'function') return false;
  return !target.closest(BLOCKING_SELECTOR);
}
