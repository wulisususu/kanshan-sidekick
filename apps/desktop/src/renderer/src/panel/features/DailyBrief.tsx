/**
 * 今日看山报（画板 10；接口规范 API-04）。
 * 主题只按本地关键词匹配（B10），不显示官方分类；“30 秒看懂”复用决策计划接口。
 */
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { ApiResult, BriefData, HotTopic } from '../../../../shared/api/types';
import { applyTopicFilter, TOPIC_PRESETS } from '../../../../shared/brief/keywords';
import { bridge } from '../../lib/bridge';
import { errorText, hhmm } from '../../lib/format';
import { Banner, Button, DataTag, PanelPage, Skeleton, StateView, useDelayedFlag } from '../../design-system';
import { TextCover } from '../../design-system/winter';
import { openUrl, usePanel } from '../store';
import type { PageProps } from '../types';

/** 列表缩略图：有配图就淡入显示；没有配图或加载失败时用文字封面，不留灰色空框。 */
function Thumb({ url, rank, title }: { url: string | null; rank: number; title: string }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  if (!url || state === 'failed') return <TextCover rank={rank} title={title} size="sm" />;
  return (
    <div className="thumb" aria-hidden="true">
      <img src={url} alt="" loading="lazy" className={state === 'loaded' ? 'img-fade is-loaded' : 'img-fade'} onLoad={() => setState('loaded')} onError={() => setState('failed')} />
    </div>
  );
}

/** 详情页封面：配图淡入；没有配图或加载失败时用大号文字封面。 */
function Cover({ url, rank, title }: { url: string | null; rank: number; title: string }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  if (!url || state === 'failed') return <TextCover rank={rank} title={title} size="lg" />;
  return (
    <div style={{ height: 150, borderRadius: 12, background: 'var(--line)', overflow: 'hidden', flexShrink: 0 }}>
      <img src={url} alt="" className={state === 'loaded' ? 'img-fade is-loaded' : 'img-fade'} onLoad={() => setState('loaded')} onError={() => setState('failed')} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
    </div>
  );
}

export function DailyBrief({ navigate, close }: PageProps) {
  const prefs = usePanel((s) => s.prefs);
  const setPrefs = usePanel((s) => s.setPrefs);
  const [res, setRes] = useState<ApiResult<BriefData> | null>(null);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<string | null>(null);
  const [detail, setDetail] = useState<HotTopic | null>(null);
  // 从详情返回列表时，列表从左侧滑入（DESIGN_SPEC 2.4 page）。
  const [returned, setReturned] = useState(false);
  const open = (it: HotTopic) => {
    setReturned(false);
    setDetail(it);
  };
  const back = () => {
    setReturned(true);
    setDetail(null);
  };
  const [adding, setAdding] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [bannerHidden, setBannerHidden] = useState(false);
  const showSkeleton = useDelayedFlag(loading);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await bridge.api.brief(30);
    setRes(r);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    void setPrefs({ briefSeenAt: new Date().toISOString() });
  }, [load, setPrefs]);

  const custom = prefs.topics.customKeywords;
  const items = useMemo(() => (res?.ok ? applyTopicFilter(res.data.items, { active, customKeywords: custom }) : []), [res, active, custom]);

  const addKeyword = () => {
    const k = keyword.trim().slice(0, 20);
    if (k && !custom.includes(k) && custom.length < 30) void setPrefs({ topics: { ...prefs.topics, customKeywords: [...custom, k] } });
    setKeyword('');
    setAdding(false);
  };
  const removeKeyword = (k: string) => {
    void setPrefs({ topics: { ...prefs.topics, customKeywords: custom.filter((x) => x !== k) } });
    if (active === `custom:${k}`) setActive(null);
  };

  const tag = res?.ok ? <DataTag mode={res.meta.dataMode} at={res.data.fetchedAt} stale={res.data.stale} /> : undefined;

  if (detail) {
    return (
      <PanelPage key="detail" enter="forward" title={`看山报 · 第 ${detail.rank} 条`} onBack={back} onClose={close} tag={tag}>
        <Cover url={detail.thumbnailUrl} rank={detail.rank} title={detail.title} />
        <p style={{ margin: 0, fontSize: 17, fontWeight: 700, lineHeight: '26px' }}>{detail.title}</p>
        {detail.summary ? <p className="muted" style={{ margin: 0, fontSize: 13.5, lineHeight: '22px' }}>{detail.summary}</p> : <p className="t-meta">热榜没有提供摘要</p>}
        <p className="t-meta">抓取 {hhmm(detail.fetchedAt)}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Button variant="primary" block onClick={() => navigate('decision', { handoff: { question: detail.title.replace(/^［示意］/, ''), sourceContext: 'hot-topic', questionId: detail.questionId, url: detail.url } })}>
            30 秒看懂大家在聊什么
          </Button>
          <Button block onClick={() => navigate('decision', { prefill: { text: detail.title.replace(/^［示意］/, ''), originalLength: detail.title.length, exceedsLimit: false } })}>
            这也是我的纠结 → 帮我拿主意
          </Button>
          <Button variant="link" onClick={() => openUrl(detail.url)}>在知乎打开</Button>
        </div>
      </PanelPage>
    );
  }

  const failed = res && !res.ok;
  return (
    <PanelPage key="list" enter={returned ? 'back' : undefined} title="今日看山报" onClose={close} tag={tag}>
      {!failed && (
        <div className="chips" role="toolbar" aria-label="兴趣主题（本机关键词筛选）">
          <button type="button" className="chip" aria-pressed={active === null} onClick={() => setActive(null)}>全部</button>
          {TOPIC_PRESETS.map((p) => (
            <button key={p.id} type="button" className="chip" aria-pressed={active === p.id} onClick={() => setActive(p.id)}>{p.label}</button>
          ))}
          {custom.map((k) => (
            <button
              key={k}
              type="button"
              className="chip"
              aria-pressed={active === `custom:${k}`}
              title="右键删除"
              onClick={() => setActive(`custom:${k}`)}
              onContextMenu={(e) => {
                e.preventDefault();
                removeKeyword(k);
              }}
            >
              {k}
            </button>
          ))}
          {adding ? (
            <input
              className="input"
              style={{ height: 26, width: 110, padding: '0 8px', fontSize: 12 }}
              autoFocus
              value={keyword}
              maxLength={20}
              aria-label="关注的关键词"
              placeholder="关键词"
              onChange={(e) => setKeyword(e.target.value)}
              onBlur={addKeyword}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addKeyword();
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setAdding(false);
                }
              }}
            />
          ) : (
            <button type="button" className="chip" onClick={() => setAdding(true)}>+ 关注主题</button>
          )}
        </div>
      )}

      {loading && showSkeleton &&
        [0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="list-item" style={{ cursor: 'default' }}>
            <span className="rank">{i + 1}</span>
            <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Skeleton width="88%" />
              <Skeleton width="55%" />
            </div>
            <div className="thumb" />
          </div>
        ))}

      {!loading && failed && (
        <StateView
          action="sleepy"
          title="今天的看山报还没送到"
          text={res.error.code === 'BRIEF_UNAVAILABLE' ? '热榜暂时拿不到，也没有之前的缓存。' : errorText(res.error.code, res.error.message)}
          actions={
            <>
              <Button variant="primary" onClick={() => void load()}>重试</Button>
              <Button onClick={() => navigate('quick-ask')}>去随手问</Button>
            </>
          }
        />
      )}

      {!loading && res?.ok && (
        <>
          {res.data.stale && !bannerHidden && (
            <Banner tone="warn" actions={<><Button size="sm" onClick={() => void load()}>再试一次</Button><Button size="sm" variant="text" onClick={() => setBannerHidden(true)}>知道了</Button></>}>
              现在拿不到最新热榜，这是 {hhmm(res.data.fetchedAt)} 的内容。
            </Banner>
          )}
          {res.data.items.length === 0 ? (
            <StateView action="wander" title="热榜现在是空的" text="稍后再来看看。" actions={<Button onClick={() => void load()}>刷新</Button>} />
          ) : items.length === 0 ? (
            <StateView action="wander" title="当前主题下没有条目" text="主题按本机关键词匹配标题和摘要。" actions={<Button size="sm" onClick={() => setActive(null)}>看全部 {res.data.items.length} 条</Button>} />
          ) : (
            <div>
              <div className="sheet">
              {items.map((it, i) => (
                <button key={`${it.rank}-${it.url}`} type="button" className={i < 8 ? 'list-item stagger-in' : 'list-item'} style={i < 8 ? ({ '--i': i } as CSSProperties) : undefined} onClick={() => open(it)}>
                  <span className="rank num">{it.rank}</span>
                  <div className="grow">
                    <p className="clamp-2" style={{ margin: 0, fontSize: 14, fontWeight: 700, lineHeight: '21px' }}>{it.title}</p>
                    {it.summary && <p className="clamp-2" style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: '19px' }}>{it.summary}</p>}
                  </div>
                  <Thumb url={it.thumbnailUrl} rank={it.rank} title={it.title} />
                </button>
              ))}
              </div>
              <p className="t-meta" style={{ marginTop: 8 }}>排序是本次列表顺序；主题按本机关键词筛选，不代表知乎官方分类。</p>
            </div>
          )}
        </>
      )}
    </PanelPage>
  );
}
