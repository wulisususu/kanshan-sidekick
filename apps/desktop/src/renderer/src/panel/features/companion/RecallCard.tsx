/**
 * 「随手问」空态里的「看山翻了翻你的收藏」：1–2 条收藏引子（有真实评论增长的优先，其次兴趣词，再按收藏时间轮换）。
 * 只读本机快照，不发请求；点「找找类似的」才按需请求一次相似发现。陪伴关闭或没有收藏时整块不显示。
 */
import { useCallback, useEffect, useState } from 'react';
import { SOURCE_LABEL } from '../../../../../shared/companion/favorites';
import type { DiscoverItem, DiscoverResult, RecallCard as Card } from '../../../../../shared/companion/types';
import { bridge } from '../../../lib/bridge';
import { IconChevron, IconClose } from '../../../design-system/icons';
import { DiscoverList } from './DiscoverList';

const COLLAPSE_KEY = 'kanshan.companion.recall.collapsed';
const readCollapsed = () => {
  try {
    return sessionStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
};

export function RecallCard({ onChat, onOpenAll }: { onChat: (prompt: string, contextTitle: string | null) => void; onOpenAll: () => void }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [found, setFound] = useState<Record<string, DiscoverResult | 'loading'>>({});

  const load = useCallback(async (off: number) => {
    try {
      setCards(await bridge.companion.recall(off));
    } catch {
      setCards([]);
    }
  }, []);
  useEffect(() => {
    void load(offset);
  }, [offset, load]);
  useEffect(() => bridge.favorites.onChanged(() => void load(offset)), [offset, load]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      sessionStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
    } catch {
      /* 忽略 */
    }
  };

  const findSimilar = async (c: Card) => {
    if (found[c.key]) return;
    setFound((m) => ({ ...m, [c.key]: 'loading' }));
    const r = await bridge.companion.discover([{ title: c.title, url: c.url, ...(c.summary ? { summary: c.summary } : {}), ...(c.favlistTitle ? { favlistTitle: c.favlistTitle } : {}) }], 'chat-recall').catch(() => null);
    setFound((m) => ({ ...m, [c.key]: r ?? { opener: '', reason: '这次没找到延伸内容，可以直接聊聊这篇。', suggestedPrompt: c.prompt, items: [], via: 'recall' } }));
  };

  if (!cards || cards.length === 0) return null;
  return (
    <section className="recall-card" aria-label="看山翻了翻你的收藏" data-testid="recall-card">
      <div className="recall-card__head">
        <p className="recall-card__title">看山翻了翻你的收藏</p>
        {!collapsed && (
          <button type="button" className="link-btn" onClick={() => setOffset((n) => n + 1)}>
            换一批
          </button>
        )}
        <button type="button" className="link-btn" onClick={onOpenAll}>
          全部收藏
          <IconChevron width={12} height={12} />
        </button>
        <button type="button" className="icon-mini" aria-label={collapsed ? '展开收藏回顾' : '收起收藏回顾'} aria-expanded={!collapsed} onClick={toggleCollapsed}>
          {collapsed ? <IconChevron width={13} height={13} style={{ transform: 'rotate(90deg)' }} /> : <IconClose width={12} height={12} />}
        </button>
      </div>
      {!collapsed &&
        cards.map((c) => {
          const f = found[c.key];
          return (
            <div key={c.key} className="recall-item">
              <p className="recall-item__title clamp-2">{c.title}</p>
              <p className="t-meta">
                {c.delta && c.delta.comments >= 3 ? <b className="recall-item__news">比看山上次记下时多了 {c.delta.comments} 条评论</b> : c.delta ? <b className="recall-item__news">多了 {c.delta.likes} 个赞同</b> : null}
                {c.delta ? ' · ' : ''}
                {c.keyword ? `你关注的「${c.keyword}」 · ` : ''}
                {c.favlistTitle ?? SOURCE_LABEL[c.source]}
              </p>
              <div className="recall-item__acts">
                <button type="button" className="link-btn link-btn--strong" onClick={() => onChat(c.prompt, c.title)}>
                  聊聊这篇
                </button>
                {c.url && (
                  <button type="button" className="link-btn" disabled={f === 'loading'} onClick={() => void findSimilar(c)}>
                    {f === 'loading' ? '正在知乎找…' : '找找类似的'}
                  </button>
                )}
              </div>
              {f && f !== 'loading' && (
                <div className="recall-item__found">
                  <p className="t-meta">{f.items.length ? f.reason : '这次没找到合适的延伸回答，可以直接聊聊这篇。'}</p>
                  {f.items.length > 0 && <DiscoverList items={f.items} testId="recall-found" onChat={(it: DiscoverItem) => onChat(`我收藏过《${c.title}》，又看到这篇《${it.title}》，帮我对照着讲讲它们各自的要点和适用情况。`, c.title)} />}
                </div>
              )}
            </div>
          );
        })}
    </section>
  );
}
