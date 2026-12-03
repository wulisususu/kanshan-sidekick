/**
 * 找来的知乎延伸回答（真实搜索结果）：作者、赞同数、摘录、原文链接，以及「一起聊」「收藏」两个轻动作。
 */
import type { DiscoverItem } from '../../../../../shared/companion/types';
import { count } from '../../../lib/format';
import { ExternalLink } from '../../../design-system';
import { openUrl } from '../../store';
import { FavToggle } from './FavToggle';

export function DiscoverList({ items, onChat, testId }: { items: DiscoverItem[]; onChat?: (item: DiscoverItem) => void; testId?: string }) {
  return (
    <ul className="disc-list" data-testid={testId}>
      {items.map((it) => (
        <li key={it.url} className="disc-item">
          <p className="disc-item__title clamp-2">{it.title}</p>
          {it.excerpt && <p className="t-meta clamp-2">{it.excerpt}</p>}
          <div className="disc-item__meta t-meta">
            <span>{it.authorName?.trim() || '匿名用户'}</span>
            {it.voteUpCount !== null && <span className="num">赞同 {count(it.voteUpCount)}</span>}
            <span className="disc-item__acts">
              {onChat && (
                <button type="button" className="link-btn" onClick={() => onChat(it)}>
                  一起聊
                </button>
              )}
              <FavToggle draft={{ title: it.title, url: it.url, summary: it.excerpt, authorName: it.authorName, likeCount: it.voteUpCount }} />
              <ExternalLink url={it.url} onOpen={openUrl}>原文</ExternalLink>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
