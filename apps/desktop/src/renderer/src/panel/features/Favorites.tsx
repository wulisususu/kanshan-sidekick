/**
 * 我的收藏（三轨合一）：知乎 OAuth 绑定 > 个人 Access Secret 本机直连 > 看山本地收藏。
 * - 「全部」= 远程近期收藏 + 本地收藏（合并去重）；「收藏夹」= 远程收藏夹（可勾选让看山常翻翻）；「本地收藏」= 看山本地收藏，可手动添一条；
 * - 没有绑定知乎时不再整页堵死：照常看本地收藏，顶部温和提示可以去连接；
 * - 详情页可让看山导读、看懂大家怎么看、找找知乎上的相似延伸（真实搜索结果，就地展开）。
 * 内容来自知乎开放平台，版权归原作者；授权过期、额度不足都如实提示，不显示替代数据。
 */
import { useCallback, useEffect, useState } from 'react';
import type { ZhihuContentType } from '../../../../shared/api/types';
import { favKey, normalizeFavUrl, SOURCE_LABEL } from '../../../../shared/companion/favorites';
import { WATCHED_FAVLISTS_MAX, type DiscoverResult, type FavItemsResult, type FavlistsResult, type FavOverview, type UnifiedFavItem, type UnifiedFavlist } from '../../../../shared/companion/types';
import { TEXT_LIMIT } from '../../../../shared/text/limit';
import { isZhihuUrl } from '../../../../shared/zhihu/url';
import { bridge } from '../../lib/bridge';
import { count, dateLabel, errorText } from '../../lib/format';
import { Banner, Button, PanelPage, Segmented, Skeleton, StateView, Tag } from '../../design-system';
import { openUrl, usePanel } from '../store';
import type { PageProps } from '../types';
import { DiscoverList } from './companion/DiscoverList';
import { FavToggle } from './companion/FavToggle';

type Tab = 'all' | 'favlists' | 'local';

const TYPE_LABEL: Record<ZhihuContentType, string> = { answer: '回答', article: '文章', zvideo: '视频', pin: '想法', question: '问题', unknown: '内容' };
const NOT_BOUND = ['ZHIHU_NOT_BOUND', 'ZHIHU_AUTH_EXPIRED', 'FEATURE_DISABLED'];

const prepared = (text: string) => {
  const chars = Array.from(text);
  return { text: chars.slice(0, TEXT_LIMIT).join(''), originalLength: chars.length, exceedsLimit: chars.length > TEXT_LIMIT };
};
const cleanTitle = (t: string) => t.replace(/^［示意］/, '');

function ItemRow({ item, onOpen }: { item: UnifiedFavItem; onOpen: () => void }) {
  return (
    <button type="button" className="list-item" onClick={onOpen}>
      <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span className="clamp-2" style={{ fontSize: 14, fontWeight: 600 }}>
          {item.title}
        </span>
        {item.summary && <span className="clamp-2 t-meta">{item.summary}</span>}
        <span className="t-meta">
          {item.source === 'local' ? <Tag>看山本地</Tag> : null}
          {item.source === 'local' ? ' ' : ''}
          {item.url ? TYPE_LABEL[item.contentType] : '主题'}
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
    {[0, 1, 2].map((i) => (
      <div key={i} className="list-item" style={{ cursor: 'default', flexDirection: 'column', gap: 8 }}>
        <Skeleton width="85%" />
        <Skeleton width="50%" />
      </div>
    ))}
  </>
);

/** 「手动添一条知乎链接 / 主题」：链接可空（只记一句主题），标题必填。 */
function AddForm({ onDone, toast }: { onDone: () => void; toast: PageProps['toast'] }) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const u = url.trim();
    const t = title.trim();
    if (u && !isZhihuUrl(u)) return setError('只能添加知乎官方 https 链接（www.zhihu.com / zhuanlan.zhihu.com）');
    if (!t) return setError(u ? '给这条收藏起个标题，方便以后认出来' : '写一句想记下的主题或标题');
    setBusy(true);
    const r = await bridge.favorites.localAdd({ title: t, url: u });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    toast(r.persistent ? '已收进看山收藏' : '已收进看山收藏（系统安全存储不可用：只在本次运行保留）');
    setUrl('');
    setTitle('');
    setError(null);
    onDone();
  };
  return (
    <div className="fav-add" data-testid="fav-add">
      <input className="input" aria-label="知乎链接（可选）" placeholder="知乎链接（可选）：https://www.zhihu.com/question/…" value={url} onChange={(e) => setUrl(e.target.value)} />
      <input
        className="input"
        aria-label="标题或主题"
        placeholder="标题或想记下的主题，例如：南京三日游攻略"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void submit()}
      />
      {error && <span className="field__error">{error}</span>}
      <div className="row">
        <span className="t-meta grow">只存在这台电脑上；看山会在你空闲时偶尔帮你回顾和延伸。</span>
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void submit()}>
          收进看山
        </Button>
      </div>
    </div>
  );
}

export function Favorites({ navigate, close, toast }: PageProps) {
  const prefs = usePanel((s) => s.prefs);
  const setPrefs = usePanel((s) => s.setPrefs);
  const [tab, setTab] = useState<Tab>('all');
  const [overview, setOverview] = useState<FavOverview | null>(null);
  const [all, setAll] = useState<FavItemsResult | null>(null);
  const [lists, setLists] = useState<FavlistsResult | null>(null);
  const [local, setLocal] = useState<UnifiedFavItem[] | null>(null);
  const [folder, setFolder] = useState<UnifiedFavlist | null>(null);
  const [pages, setPages] = useState<{ res: FavItemsResult | null; items: UnifiedFavItem[]; loadingMore: boolean; moreError: string | null }>({ res: null, items: [], loadingMore: false, moreError: null });
  const [detail, setDetail] = useState<UnifiedFavItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [similar, setSimilar] = useState<DiscoverResult | 'loading' | null>(null);

  const loadOverview = useCallback(async () => setOverview(await bridge.favorites.overview()), []);
  const loadAll = useCallback(async () => {
    setAll(null);
    setAll(await bridge.favorites.recent());
  }, []);
  const loadLists = useCallback(async () => {
    setLists(null);
    setLists(await bridge.favorites.favlists());
  }, []);
  const loadLocal = useCallback(async () => setLocal(await bridge.favorites.localList()), []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);
  useEffect(() => {
    if (tab === 'all' && !all) void loadAll();
    if (tab === 'favlists' && !lists) void loadLists();
    if (tab === 'local' && !local) void loadLocal();
  }, [tab, all, lists, local, loadAll, loadLists, loadLocal]);
  // 本地收藏变了（这里或别处点了收藏）：刷新本地列表和「全部」，让新收藏马上出现
  useEffect(
    () =>
      bridge.favorites.onChanged(() => {
        void loadLocal();
        void loadOverview();
        setAll(null);
      }),
    [loadLocal, loadOverview],
  );
  useEffect(() => setSimilar(null), [detail]);

  const openFolder = async (f: UnifiedFavlist) => {
    setFolder(f);
    setPages({ res: null, items: [], loadingMore: false, moreError: null });
    const r = await bridge.favorites.favlistItems(f.favlistId, null);
    setPages({ res: r, items: r.items, loadingMore: false, moreError: null });
  };

  const more = async () => {
    if (!folder || !pages.res || pages.res.remoteError || pages.res.isEnd || !pages.res.nextOffset) return;
    setPages((p) => ({ ...p, loadingMore: true, moreError: null }));
    const r = await bridge.favorites.favlistItems(folder.favlistId, pages.res.nextOffset);
    // 失败保留已加载内容并就地报错：不能让“加载更多失败”看起来像“没有更多”
    setPages((p) => (r.remoteError ? { ...p, loadingMore: false, moreError: errorText(r.remoteError.code, r.remoteError.message) } : { res: r, items: [...p.items, ...r.items], loadingMore: false, moreError: null }));
  };

  const watched = prefs.companion.watchedFavlistIds;
  const toggleWatch = async (id: string) => {
    const on = watched.includes(id);
    if (!on && watched.length >= WATCHED_FAVLISTS_MAX) {
      toast(`最多让看山常翻 ${WATCHED_FAVLISTS_MAX} 个收藏夹（巡检不遍历全部收藏夹，省额度）`);
      return;
    }
    const msg = await setPrefs({ companion: { ...prefs.companion, watchedFavlistIds: on ? watched.filter((x) => x !== id) : [...watched, id] } });
    if (msg) toast(msg);
  };

  const importLater = async () => {
    const n = await bridge.favorites.importLater();
    toast(n ? `已把 ${n} 条「稍后看」迁进看山收藏` : '「稍后看」里的知乎链接都已经在收藏里了');
  };

  const findSimilar = async (item: UnifiedFavItem) => {
    setSimilar('loading');
    const r = await bridge.companion
      .discover([{ title: cleanTitle(item.title), url: item.url, ...(item.summary ? { summary: item.summary } : {}), ...(item.favlists[0]?.title ? { favlistTitle: cleanTitle(item.favlists[0].title) } : {}) }], 'chat-recall')
      .catch(() => null);
    setSimilar(r ?? { opener: '', reason: '', suggestedPrompt: '', items: [], via: 'recall' });
  };

  // ---------- 详情 ----------
  if (detail) {
    const title = cleanTitle(detail.title);
    const s = similar;
    return (
      <PanelPage key="detail" enter="forward" title="收藏详情" onBack={() => setDetail(null)} onClose={close}>
        <p className="t-heading" style={{ margin: '8px 0' }}>{detail.title}</p>
        <p className="t-meta">
          {SOURCE_LABEL[detail.source]}
          {detail.url ? ` · ${TYPE_LABEL[detail.contentType]}` : ' · 主题'}
          {detail.author ? ` · ${detail.author.name}` : ''}
          {detail.createdAt ? ` · 发布于 ${dateLabel(detail.createdAt)}` : ''}
          {detail.favTime ? ` · 收藏于 ${dateLabel(detail.favTime)}` : ''}
        </p>
        {(detail.likeCount !== null || detail.commentCount !== null) && (
          <p className="t-meta">
            {detail.likeCount !== null ? `${count(detail.likeCount)} 赞同` : ''}
            {detail.commentCount !== null ? ` · ${count(detail.commentCount)} 评论` : ''}
            {detail.favoriteCount !== null ? ` · ${count(detail.favoriteCount)} 收藏` : ''}
          </p>
        )}
        <p style={{ fontSize: 14, lineHeight: '22px', margin: '12px 0' }}>{detail.summary ?? (detail.url ? '知乎没有返回摘要，可以在知乎打开原文阅读。' : '这是一条主题收藏，可以让看山陪你聊聊，或在知乎上找找相关回答。')}</p>
        {detail.favlists.length > 0 && <p className="t-meta">在收藏夹：{detail.favlists.map((f) => cleanTitle(f.title)).join('、')}</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
          <Button
            variant="primary"
            block
            onClick={() => navigate('quick-ask', { prefill: prepared(`帮我导读这篇知乎${TYPE_LABEL[detail.contentType]}：${title}\n${detail.summary ? `摘要：${detail.summary}\n` : ''}告诉我它的核心观点、适合谁看、有哪些值得注意的地方。`), qaIntent: 'new-topic' })}
          >
            让看山导读（随手问，附知乎来源）
          </Button>
          <Button block onClick={() => navigate('decision', { prefill: prepared(title) })}>看懂大家怎么看 → 帮我拿主意</Button>
          <Button block disabled={s === 'loading'} onClick={() => void findSimilar(detail)} data-testid="fav-find-similar">
            {s === 'loading' ? '正在知乎上找…' : '找找知乎上的相似延伸'}
          </Button>
          {s && s !== 'loading' && (
            <div className="fav-similar">
              <p className="t-meta">{s.items.length ? s.reason : '这次没在知乎上找到合适的延伸回答（或者今天的次数用完了），可以先让看山导读这篇。'}</p>
              {s.items.length > 0 && (
                <DiscoverList
                  items={s.items}
                  testId="fav-similar-list"
                  onChat={(it) => navigate('quick-ask', { prefill: prepared(`我收藏过《${title}》，又看到这篇《${it.title}》，帮我对照着讲讲它们各自的要点和适用情况。`), qaIntent: 'new-topic' })}
                />
              )}
            </div>
          )}
          <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
            {detail.url && isZhihuUrl(detail.url) && (
              <Button variant="link" onClick={() => openUrl(detail.url)}>
                在知乎打开原文
              </Button>
            )}
            {detail.source !== 'local' && detail.url && <FavToggle draft={{ title, url: detail.url, summary: detail.summary, authorName: detail.author?.name ?? null, likeCount: detail.likeCount, commentCount: detail.commentCount, contentType: detail.contentType }} label="也收进看山本地" />}
            {detail.localId && (
              <Button
                variant="text"
                onClick={async () => {
                  await bridge.favorites.localRemove(detail.localId!);
                  toast('已从看山本地收藏里移除');
                  setDetail(null);
                }}
              >
                从看山本地收藏移除
              </Button>
            )}
          </div>
        </div>
        <p className="t-meta" style={{ marginTop: 16 }}>导读需要你在下一页确认后才会发送；内容来自知乎开放平台，版权归原作者。</p>
      </PanelPage>
    );
  }

  // ---------- 收藏夹内容 ----------
  if (folder) {
    const r = pages.res;
    const err = r?.remoteError ?? null;
    return (
      <PanelPage key={`folder-${folder.favlistId}`} enter="forward" title={cleanTitle(folder.title)} onBack={() => setFolder(null)} onClose={close}>
        {!r && <Loading />}
        {err && <StateView action="sleepy" title={NOT_BOUND.includes(err.code) ? '知乎授权已失效' : '这个收藏夹暂时打不开'} text={errorText(err.code, err.message)} actions={<Button onClick={() => void openFolder(folder)}>重试</Button>} />}
        {r && !err && pages.items.length === 0 && <StateView action="wander" title="这里没有可以显示的内容" text="收藏夹是空的，或者里面的内容不在公开范围内。" />}
        {r && !err && pages.items.map((it, i) => <ItemRow key={`${favKey(it)}-${i}`} item={it} onOpen={() => setDetail(it)} />)}
        {r && !err && pages.items.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, padding: '12px 0' }}>
            {r.isEnd ? (
              <span className="t-meta">{r.total !== null ? `共 ${r.total} 条，已经到底了` : '已经到底了'}</span>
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
  const remote = overview?.remote ?? null;
  const laterZhihu = prefs.laterCards.filter((c) => normalizeFavUrl(c.url)).length;
  const sourceNote = overview ? (
    remote ? (
      <p className="t-meta" style={{ margin: '0 0 6px' }}>
        知乎收藏来自：{SOURCE_LABEL[remote]}
        {remote === 'personal_key' && overview.personal.maskedHint ? `（${overview.personal.maskedHint}）` : ''} · 本地收藏 {overview.localCount} 条
      </p>
    ) : (
      <Banner
        tone="neutral"
        actions={
          <Button size="sm" onClick={() => navigate('settings', { section: 'account' })}>
            去连接知乎
          </Button>
        }
      >
        当前使用本地收藏；绑定知乎或填入个人密钥后可同步知乎收藏夹。
      </Banner>
    )
  ) : null;

  return (
    <PanelPage key="list" title="我的收藏" onClose={close}>
      <div style={{ margin: '4px 0 8px' }}>
        <Segmented<Tab>
          label="收藏视图"
          value={tab}
          options={[
            { value: 'all', label: '全部' },
            { value: 'favlists', label: '收藏夹' },
            { value: 'local', label: '本地收藏' },
          ]}
          onChange={(t) => {
            setTab(t);
            if (t !== 'local') setAdding(false);
          }}
        />
      </div>
      {sourceNote}
      {overview && !overview.localPersistent && <Banner tone="warn">系统安全存储不可用：看山本地收藏只在本次运行保留，不会改用明文保存。</Banner>}

      {tab === 'all' && (
        <>
          {!all && <Loading />}
          {all?.remoteError && (
            <Banner
              tone="warn"
              actions={
                NOT_BOUND.includes(all.remoteError.code) || all.remoteError.code === 'DIRECT_AUTH' ? (
                  <Button size="sm" onClick={() => navigate('settings', { section: 'account' })}>去处理</Button>
                ) : (
                  <Button size="sm" onClick={() => void loadAll()}>重试</Button>
                )
              }
            >
              知乎收藏这次没拿到：{errorText(all.remoteError.code, all.remoteError.message)}（下面先显示本地收藏）
            </Banner>
          )}
          {all && all.items.length === 0 && (
            <StateView
              action="wander"
              title="还没有收藏"
              text="在随手问的知乎来源卡上点「收藏」，或者手动添一条；看山会在你空闲时偶尔帮你回顾和延伸。"
              actions={
                <Button
                  variant="primary"
                  onClick={() => {
                    setTab('local');
                    setAdding(true);
                  }}
                >
                  手动添一条
                </Button>
              }
            />
          )}
          {all?.items.map((it, i) => <ItemRow key={`${favKey(it)}-${i}`} item={it} onOpen={() => setDetail(it)} />)}
          {all && all.items.length > 0 && remote && <p className="t-meta" style={{ padding: '10px 0' }}>知乎只提供最近一批收藏；更早的内容可以到「收藏夹」里看。</p>}
        </>
      )}

      {tab === 'favlists' &&
        (!remote ? (
          <StateView action="idle" title="连接知乎后可以看收藏夹" text="绑定知乎账号，或在「知乎账号」里填入个人 Access Secret（只存在这台电脑上）。本地收藏不受影响。" actions={<Button variant="primary" onClick={() => navigate('settings', { section: 'account' })}>去连接</Button>} />
        ) : (
          <>
            {!lists && <Loading />}
            {lists?.remoteError && <StateView action="sleepy" title="收藏夹暂时拿不到" text={errorText(lists.remoteError.code, lists.remoteError.message)} actions={<Button onClick={() => void loadLists()}>重试</Button>} />}
            {lists && !lists.remoteError && lists.items.length === 0 && <StateView action="wander" title="没有公开的收藏夹" text="知乎只返回公开范围内的收藏夹。" />}
            {lists && !lists.remoteError && lists.items.length > 0 && <p className="t-meta" style={{ margin: '0 0 4px' }}>勾选「让看山常翻翻」的收藏夹（最多 {WATCHED_FAVLISTS_MAX} 个）会在空闲巡检时顺带看一眼首页。</p>}
            {lists?.items.map((f) => (
              <div key={f.favlistId} className="fav-folder">
                <button type="button" className="list-item grow" onClick={() => void openFolder(f)}>
                  <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 14, fontWeight: 600 }}>
                      {cleanTitle(f.title)} {!f.isPublic && <Tag>私密</Tag>}
                    </span>
                    {f.description && <span className="clamp-2 t-meta">{f.description}</span>}
                  </div>
                </button>
                <label className="fav-watch">
                  <input type="checkbox" checked={watched.includes(f.favlistId)} onChange={() => void toggleWatch(f.favlistId)} />
                  让看山常翻翻
                </label>
              </div>
            ))}
          </>
        ))}

      {tab === 'local' && (
        <>
          {adding ? (
            <AddForm onDone={() => setAdding(false)} toast={toast} />
          ) : (
            <button type="button" className="fav-add-entry" onClick={() => setAdding(true)}>
              ＋ 手动添一条知乎链接 / 主题
            </button>
          )}
          {laterZhihu > 0 && (
            <div className="row" style={{ margin: '4px 0' }}>
              <span className="t-meta grow">「稍后看」里有 {laterZhihu} 条知乎链接</span>
              <Button size="sm" variant="text" onClick={() => void importLater()}>
                迁进看山收藏
              </Button>
            </div>
          )}
          {!local && <Loading />}
          {local && local.length === 0 && !adding && <StateView action="wander" title="看山本地收藏还是空的" text="在随手问、帮我拿主意、今日看山报的卡片上点「收藏」，或者在上面手动添一条。" />}
          {local?.map((it) => <ItemRow key={favKey(it)} item={it} onOpen={() => setDetail(it)} />)}
        </>
      )}
      <p className="t-meta" style={{ padding: '8px 0' }}>只显示公开范围内的知乎收藏；内容来自知乎开放平台，版权归原作者。</p>
    </PanelPage>
  );
}
