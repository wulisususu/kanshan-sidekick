/**
 * 我的知乎收藏（契约 V1.2）：近期收藏 / 收藏夹（分页），选一篇后由用户主动带去“随手问”生成导读或“看懂大家”。
 * 只显示公开范围内的内容；未绑定、待确认、授权过期都如实提示，不显示任何替代数据。
 */
import { useCallback, useEffect, useState } from 'react';
import type { ApiResult, ZhihuContentType, ZhihuFavItem, ZhihuFavItemsData, ZhihuFavlist, ZhihuFavlistsData } from '../../../../shared/api/types';
import { TEXT_LIMIT } from '../../../../shared/text/limit';
import { bridge } from '../../lib/bridge';
import { count, dateLabel, errorText } from '../../lib/format';
import { Button, DataTag, PanelPage, Segmented, Skeleton, StateView, Tag } from '../../design-system';
import { openUrl } from '../store';
import type { PageProps } from '../types';

type Tab = 'recent' | 'favlists';

const TYPE_LABEL: Record<ZhihuContentType, string> = { answer: '回答', article: '文章', zvideo: '视频', pin: '想法', question: '问题', unknown: '内容' };

const prepared = (text: string) => {
  const chars = Array.from(text);
  return { text: chars.slice(0, TEXT_LIMIT).join(''), originalLength: chars.length, exceedsLimit: chars.length > TEXT_LIMIT };
};

function NotBound({ code, navigate }: { code: string; navigate: PageProps['navigate'] }) {
  if (code === 'ZHIHU_AUTH_EXPIRED') {
    return <StateView action="sleepy" title="知乎授权已过期" text="看山已停止读取你的收藏。到 设置 › 知乎账号 重新授权后再来。" actions={<Button variant="primary" onClick={() => navigate('settings', { section: 'account' })}>去重新授权</Button>} />;
  }
  if (code === 'FEATURE_DISABLED') {
    return <StateView action="idle" title="账号绑定暂未开放" text="服务端还没有配置知乎授权。不绑定也能使用全部其他功能。" />;
  }
  return <StateView action="idle" title="还没有绑定知乎账号" text="绑定后可以在这里浏览你的知乎收藏，挑一篇让看山帮你导读。" actions={<Button variant="primary" onClick={() => navigate('settings', { section: 'account' })}>去绑定</Button>} />;
}

function ItemRow({ item, onOpen }: { item: ZhihuFavItem; onOpen: () => void }) {
  return (
    <button type="button" className="list-item" onClick={onOpen}>
      <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span className="clamp-2" style={{ fontSize: 14, fontWeight: 600 }}>{item.title}</span>
        {item.summary && <span className="clamp-2 t-meta">{item.summary}</span>}
        <span className="t-meta">
          {TYPE_LABEL[item.contentType]}
          {item.author ? ` · ${item.author.name}` : ''}
          {item.favTime ? ` · 收藏于 ${dateLabel(item.favTime)}` : ''}
          {item.likeCount !== null ? ` · ${count(item.likeCount)} 赞同` : ''}
        </span>
      </div>
    </button>
  );
}

const Loading = () => (
  <>
    {[0, 1, 2, 3].map((i) => (
      <div key={i} className="list-item" style={{ cursor: 'default', flexDirection: 'column', gap: 8 }}>
        <Skeleton width="85%" />
        <Skeleton width="50%" />
      </div>
    ))}
  </>
);

export function Favorites({ navigate, close }: PageProps) {
  const [tab, setTab] = useState<Tab>('recent');
  const [recent, setRecent] = useState<ApiResult<ZhihuFavItemsData> | null>(null);
  const [lists, setLists] = useState<ApiResult<ZhihuFavlistsData> | null>(null);
  const [folder, setFolder] = useState<ZhihuFavlist | null>(null);
  const [pages, setPages] = useState<{ res: ApiResult<ZhihuFavItemsData> | null; items: ZhihuFavItem[]; loadingMore: boolean; moreError: string | null }>({ res: null, items: [], loadingMore: false, moreError: null });
  const [detail, setDetail] = useState<ZhihuFavItem | null>(null);

  const loadRecent = useCallback(async () => {
    setRecent(null);
    setRecent(await bridge.api.zhihuRecent());
  }, []);
  const loadLists = useCallback(async () => {
    setLists(null);
    setLists(await bridge.api.zhihuFavlists());
  }, []);

  useEffect(() => {
    if (tab === 'recent' && !recent) void loadRecent();
    if (tab === 'favlists' && !lists) void loadLists();
  }, [tab, recent, lists, loadRecent, loadLists]);

  const openFolder = async (f: ZhihuFavlist) => {
    setFolder(f);
    setPages({ res: null, items: [], loadingMore: false, moreError: null });
    const r = await bridge.api.zhihuFavlistItems(f.favlistId, null);
    setPages({ res: r, items: r.ok ? r.data.items : [], loadingMore: false, moreError: null });
  };

  const more = async () => {
    if (!folder || !pages.res?.ok || pages.res.data.isEnd || !pages.res.data.nextOffset) return;
    setPages((p) => ({ ...p, loadingMore: true, moreError: null }));
    const r = await bridge.api.zhihuFavlistItems(folder.favlistId, pages.res.data.nextOffset);
    // 失败保留已加载内容并就地报错（P1）：不能让“加载更多失败”看起来像“没有更多”
    setPages((p) =>
      r.ok
        ? { res: r, items: [...p.items, ...r.data.items], loadingMore: false, moreError: null }
        : { ...p, loadingMore: false, moreError: errorText(r.error.code, r.error.message) },
    );
  };

  // ---------- 详情 ----------
  if (detail) {
    const title = detail.title.replace(/^［示意］/, '');
    return (
      <PanelPage key="detail" enter="forward" title="收藏详情" onBack={() => setDetail(null)} onClose={close}>
        <p className="t-heading" style={{ margin: '8px 0' }}>{detail.title}</p>
        <p className="t-meta">
          {TYPE_LABEL[detail.contentType]}
          {detail.author ? ` · ${detail.author.name}` : ''}
          {detail.createdAt ? ` · 发布于 ${dateLabel(detail.createdAt)}` : ''}
          {detail.favTime ? ` · 收藏于 ${dateLabel(detail.favTime)}` : ''}
        </p>
        <p className="t-meta">
          {detail.likeCount !== null ? `${count(detail.likeCount)} 赞同` : ''}
          {detail.commentCount !== null ? ` · ${count(detail.commentCount)} 评论` : ''}
          {detail.favoriteCount !== null ? ` · ${count(detail.favoriteCount)} 收藏` : ''}
        </p>
        <p style={{ fontSize: 14, lineHeight: '22px', margin: '12px 0' }}>{detail.summary ?? '知乎没有返回摘要，可以在知乎打开原文阅读。'}</p>
        {detail.favlists.length > 0 && <p className="t-meta">在收藏夹：{detail.favlists.map((f) => f.title).join('、')}</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
          <Button
            variant="primary"
            block
            onClick={() => navigate('quick-ask', { prefill: prepared(`帮我导读这篇知乎${TYPE_LABEL[detail.contentType]}：${title}\n${detail.summary ? `摘要：${detail.summary}\n` : ''}告诉我它的核心观点、适合谁看、有哪些值得注意的地方。`), qaIntent: 'new-topic' })}
          >
            让看山导读（随手问，附知乎来源）
          </Button>
          <Button block onClick={() => navigate('decision', { prefill: prepared(title) })}>看懂大家怎么看 → 帮我拿主意</Button>
          <p className="t-meta" style={{ margin: 0 }}>先确认检索方向，再生成报告。</p>
          <Button variant="link" onClick={() => openUrl(detail.url)}>在知乎打开原文</Button>
        </div>
        <p className="t-meta" style={{ marginTop: 16 }}>导读需要你在下一页确认后才会发送；内容来自知乎开放平台，版权归原作者。</p>
      </PanelPage>
    );
  }

  // ---------- 收藏夹内容 ----------
  if (folder) {
    const r = pages.res;
    return (
      <PanelPage key={`folder-${folder.favlistId}`} enter="forward" title={folder.title} onBack={() => setFolder(null)} onClose={close} tag={r?.ok ? <DataTag mode={r.meta.dataMode} at={r.data.capturedAt} /> : undefined}>
        {!r && <Loading />}
        {r && !r.ok && (['ZHIHU_NOT_BOUND', 'ZHIHU_AUTH_EXPIRED', 'FEATURE_DISABLED'].includes(r.error.code) ? <NotBound code={r.error.code} navigate={navigate} /> : <StateView action="sleepy" title="这个收藏夹暂时打不开" text={errorText(r.error.code, r.error.message)} actions={<Button onClick={() => void openFolder(folder)}>重试</Button>} />)}
        {r?.ok && pages.items.length === 0 && <StateView action="wander" title="这里没有可以显示的内容" text="收藏夹是空的，或者里面的内容不在公开范围内。" />}
        {r?.ok && pages.items.map((it, i) => <ItemRow key={`${it.url}-${i}`} item={it} onOpen={() => setDetail(it)} />)}
        {r?.ok && pages.items.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, padding: '12px 0' }}>
            {r.data.isEnd ? (
              <span className="t-meta">{r.data.total !== null ? `共 ${r.data.total} 条，已经到底了` : '已经到底了'}</span>
            ) : pages.moreError ? (
              <>
                <span className="t-meta" style={{ color: 'var(--warn)' }}>加载更多失败：{pages.moreError}</span>
                <Button size="sm" onClick={() => void more()}>重试</Button>
              </>
            ) : (
              <Button size="sm" disabled={pages.loadingMore} onClick={() => void more()}>{pages.loadingMore ? '正在加载…' : '加载更多'}</Button>
            )}
          </div>
        )}
      </PanelPage>
    );
  }

  // ---------- 列表 ----------
  const current = tab === 'recent' ? recent : lists;
  const err = current && !current.ok ? current.error : null;
  return (
    <PanelPage key="list" title="我的知乎收藏" onClose={close} tag={current?.ok ? <DataTag mode={current.meta.dataMode} at={current.data.capturedAt} /> : undefined}>
      <div style={{ margin: '4px 0 8px' }}>
        <Segmented<Tab>
          label="收藏视图"
          value={tab}
          options={[
            { value: 'recent', label: '近期收藏' },
            { value: 'favlists', label: '收藏夹' },
          ]}
          onChange={setTab}
        />
      </div>
      {!current && <Loading />}
      {err && (['ZHIHU_NOT_BOUND', 'ZHIHU_AUTH_EXPIRED', 'FEATURE_DISABLED'].includes(err.code) ? <NotBound code={err.code} navigate={navigate} /> : <StateView action="sleepy" title="收藏暂时拿不到" text={errorText(err.code, err.message)} actions={<Button onClick={() => void (tab === 'recent' ? loadRecent() : loadLists())}>重试</Button>} />)}
      {tab === 'recent' && recent?.ok && (
        <>
          {recent.data.items.length === 0 ? <StateView action="wander" title="最近没有收藏" text="知乎只提供最近一批收藏；更早的内容可以到“收藏夹”里看。" /> : recent.data.items.map((it, i) => <ItemRow key={`${it.url}-${i}`} item={it} onOpen={() => setDetail(it)} />)}
          {recent.data.items.length > 0 && <p className="t-meta" style={{ padding: '10px 0' }}>知乎只提供最近一批收藏，不是完整收藏历史。</p>}
        </>
      )}
      {tab === 'favlists' && lists?.ok && (
        lists.data.items.length === 0 ? (
          <StateView action="wander" title="没有公开的收藏夹" text="知乎只返回公开范围内的收藏夹。" />
        ) : (
          lists.data.items.map((f) => (
            <button key={f.favlistId} type="button" className="list-item" onClick={() => void openFolder(f)}>
              <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>
                  {f.title} {!f.isPublic && <Tag>私密</Tag>}
                </span>
                {f.description && <span className="clamp-2 t-meta">{f.description}</span>}
              </div>
            </button>
          ))
        )
      )}
      <p className="t-meta" style={{ padding: '8px 0' }}>只显示公开范围内的收藏；内容来自知乎开放平台，版权归原作者。</p>
    </PanelPage>
  );
}
