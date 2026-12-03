/**
 * 从桌宠主动气泡「聊聊这个」进来时，输入区上方的「看山刚想和你聊的」参考条：
 * 来源收藏 + 找到的延伸回答链接，一眼看到推荐依据；可关闭，也能一键转给「帮我拿主意」。
 */
import type { CompanionNudge } from '../../../../../shared/companion/types';
import { clip } from '../../../../../shared/companion/favorites';
import { isZhihuUrl } from '../../../../../shared/zhihu/url';
import { IconClose } from '../../../design-system/icons';
import { openUrl } from '../../store';

export function NudgeBar({ nudge, onClose, onDecide }: { nudge: CompanionNudge; onClose: () => void; onDecide: () => void }) {
  return (
    <div className="nudge-bar" role="note" aria-label="看山刚想和你聊的" data-testid="nudge-bar">
      <div className="nudge-bar__head">
        <span className="nudge-bar__title">看山刚想和你聊的</span>
        <button type="button" className="link-btn" onClick={onDecide}>
          转给帮我拿主意
        </button>
        <button type="button" className="icon-mini" aria-label="关闭参考条" onClick={onClose}>
          <IconClose width={12} height={12} />
        </button>
      </div>
      <p className="nudge-bar__seed">
        收藏：
        {isZhihuUrl(nudge.seed.url) ? (
          <button type="button" className="link-btn" onClick={() => openUrl(nudge.seed.url)}>
            《{clip(nudge.seed.title, 30)}》
          </button>
        ) : (
          <span>《{clip(nudge.seed.title, 30)}》</span>
        )}
        {nudge.delta && nudge.delta.comments >= 3 ? <span className="t-meta"> · 多了 {nudge.delta.comments} 条评论（具体评论要去原帖看）</span> : null}
      </p>
      {nudge.items.length > 0 && (
        <ul className="nudge-bar__items">
          {nudge.items.map((it) => (
            <li key={it.url}>
              <button type="button" className="link-btn" onClick={() => openUrl(it.url)} title={it.excerpt ?? undefined}>
                {clip(it.title, 34)}
              </button>
              <span className="t-meta">{it.authorName?.trim() ? ` · ${it.authorName}` : ''}{it.voteUpCount !== null ? ` · 赞同 ${it.voteUpCount}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {nudge.reason && <p className="t-meta">{nudge.reason}</p>}
    </div>
  );
}
