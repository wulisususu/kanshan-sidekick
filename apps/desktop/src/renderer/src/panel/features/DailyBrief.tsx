/**
 * 今日看山报（画板 10；接口规范 API-04）。
 * 主题只按本地关键词匹配（B10），不显示官方分类；“看懂大家”复用决策计划接口。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { ApiResult, BriefData, HotTopic } from '../../../../shared/api/types';
import { applyTopicFilter, rankByInterest, TOPIC_PRESETS, type RankedTopic } from '../../../../shared/brief/keywords';
import { isAllowedThumb } from '../../../../shared/brief/cover';
import { localDay, localDayOf } from '../../../../shared/memory';
import { bridge } from '../../lib/bridge';
import { errorText, hhmm } from '../../lib/format';
import { Banner, Button, DataTag, PanelPage, Skeleton, StateView, useDelayedFlag } from '../../design-system';
import { TextCover } from '../../design-system/winter';
import { openUrl, usePanel } from '../store';
import type { PageProps } from '../types';

/** 列表缩略图：有配图就淡入显示；没有配图或加载失败时用文字封面，不留灰色空框。 */
function Thumb({ url, rank, title }: { url: string | null; rank: number; title: string }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  // 不在允许的知乎图片 CDN 上的链接不去请求（会被 CSP 拦下），直接用文字封面。
  if (!url || !isAllowedThumb(url) || state === 'failed') return <TextCover rank={rank} title={title} size="sm" />;
  return (
    <div className="thumb" aria-hidden="true">
      <img src={url} alt="" loading="lazy" className={state === 'loaded' ? 'img-fade is-loaded' : 'img-fade'} onLoad={() => setState('loaded')} onError={() => setState('failed')} />
    </div>
  );
}

/** 详情页封面：配图淡入；没有配图或加载失败时用大号文字封面。 */
function Cover({ url, rank, title }: { url: string | null; rank: number; title: string }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  if (!url || !isAllowedThumb(url) || state === 'failed') return <TextCover rank={rank} title={title} size="lg" />;
  return (
    <div style={{ height: 150, borderRadius: 12, background: 'var(--line)', overflow: 'hidden', flexShrink: 0 }}>
      <img src={url} alt="" className={state === 'loaded' ? 'img-fade is-loaded' : 'img-fade'} onLoad={() => setState('loaded')} onError={() => setState('failed')} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
    </div>
  );
}

export function DailyBrief({ navigate, close, toast }: PageProps) {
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
  const seenMarked = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await bridge.api.brief(30);
    setRes(r);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const custom = prefs.topics.customKeywords;
  const followed = prefs.topics.followed;
  const hasInterest = followed.length > 0 || custom.length > 0;
  const byInterest = active === null && hasInterest && prefs.briefOrder === 'interest';
  // “全部”：按本机关注的主题 / 关键词排序（可切回热榜原顺序）；选中某个主题：只看命中的条目，保持原顺序。
  const ranked = useMemo<RankedTopic[]>(() => {
    if (!res?.ok) return [];
    if (active !== null) return applyTopicFilter(res.data.items, { active, customKeywords: custom }).map((item, index) => ({ item, index, reasons: [] }));
    if (byInterest) return rankByInterest(res.data.items, { followed, customKeywords: custom });
    return res.data.items.map((item, index) => ({ item, index, reasons: [] }));
  }, [res, active, custom, followed, byInterest]);
  const items = ranked.map((r) => r.item);

  // 已读只在“加载成功 + 有可展示条目 + 面板可见 + 列表完成首帧”后写入；
  // 失败、空列表、筛选后无条目都不清除桌宠未读。
  useEffect(() => {
    if (seenMarked.current || loading || !res?.ok || detail || items.length === 0) return;
    let first = 0;
    let second = 0;
    const mark = () => {
      if (seenMarked.current || document.visibilityState !== 'visible') return;
      seenMarked.current = true;
      if (localDayOf(prefs.briefSeenAt) === localDay(new Date())) return;
      void setPrefs({ briefSeenAt: new Date().toISOString() });
    };
    const schedule = () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
      first = window.requestAnimationFrame(() => {
        second = window.requestAnimationFrame(mark);
      });
    };
    if (document.visibilityState === 'visible') schedule();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') schedule();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [loading, res, detail, items.length, prefs.briefSeenAt, setPrefs]);

  const activePreset = TOPIC_PRESETS.find((p) => p.id === active) ?? null;
  const toggleFollow = (id: string) =>
    void setPrefs({ topics: { ...prefs.topics, followed: followed.includes(id) ? followed.filter((x) => x !== id) : [...followed, id] } });

  const addKeyword = () => {
    const k = keyword.trim().slice(0, 20);
    if (k && !custom.includes(k) && custom.length < 30) void setPrefs({ topics: { ...prefs.topics, customKeywords: [...custom, k] } });
    setKeyword('');
    setAdding(false);
  };
  /** 删除关键词后给撤销反馈：toast 里一键恢复（P2：右键删除太隐蔽）。 */
  const removeKeyword = (k: string) => {
    void setPrefs({ topics: { ...prefs.topics, customKeywords: custom.filter((x) => x !== k) } });
    if (active === `custom:${k}`) setActive(null);
    toast(`已删除关键词“${k}”`, {
      label: '撤销',
      run: () => {
        const now = usePanel.getState().prefs.topics;
        if (!now.customKeywords.includes(k)) void setPrefs({ topics: { ...now, customKeywords: [...now.customKeywords, k] } });
      },
    });
  };

  const tag = res?.ok ? <DataTag mode={res.meta.dataMode} at={res.data.fetchedAt} stale={res.data.stale} /> : undefined;

  if (detail) {
    return (
      <PanelPage key="detail" enter="forward" title={`看山报 · 第 ${detail.rank} 条`} onBack={back} onClose={close} tag={tag}>
        <Cover url={detail.thumbnailUrl} rank={detail.rank} title={detail.title} />
        <p style={{ margin: 0, fontSize: 17, fontWeight: 700, lineHeight: '26px' }}>{detail.title}</p>
        {detail.summary ? <p className="muted" style={{ margin: 0, fontSize: 13.5, lineHeight: '22px' }}>{detail.summary}</p> : <p className="t-meta">热榜没有提供摘要</p>}
        <p className="t-meta">抓取 {hhmm(detail.fetchedAt)}{detail.summary ? ' · 热榜摘要，不是全文' : ''}</p>
        {(!detail.summary || Array.from(detail.summary).length < 40) && (
          <div className="banner banner--neutral">
            <div>热榜只给了标题{detail.summary ? '和一句话' : ''}。想看知乎上大家具体怎么说，可以让看山去找真实回答：</div>
            <div className="banner__actions">
              <Button size="sm" onClick={() => navigate('quick-ask', { prefill: { text: detail.title.replace(/^［示意］/, ''), originalLength: detail.title.length, exceedsLimit: false }, qaIntent: 'new-topic' })}>
                问看山（附知乎来源）
              </Button>
            </div>
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Button variant="primary" block onClick={() => navigate('decision', { handoff: { question: detail.title.replace(/^［示意］/, ''), sourceContext: 'hot-topic', questionId: detail.questionId, url: detail.url } })}>
            看懂大家在聊什么
          </Button>
          <p className="t-meta" style={{ margin: 0 }}>先确认检索方向，再生成报告。</p>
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
            <span key={k} className="chip-pair">
              <button type="button" className="chip" aria-pressed={active === `custom:${k}`} onClick={() => setActive(`custom:${k}`)}>
                {k}
              </button>
              <button type="button" className="chip-x" aria-label={`删除关键词“${k}”`} title="删除这个关键词" onClick={() => removeKeyword(k)}>
                ✕
              </button>
            </span>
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

      {!failed && res?.ok && activePreset && (
        <div className="brief-interest">
          <span className="grow">只看命中「{activePreset.label}」关键词的条目（本机筛选）</span>
          <Button size="sm" variant={followed.includes(activePreset.id) ? 'secondary' : 'primary'} aria-pressed={followed.includes(activePreset.id)} onClick={() => toggleFollow(activePreset.id)}>
            {followed.includes(activePreset.id) ? '已关注' : '关注这个主题'}
          </Button>
        </div>
      )}
      {!failed && res?.ok && active === null && hasInterest && (
        <div className="brief-interest">
          <span className="grow">{byInterest ? '关注的主题排在前面（本机计算）' : '热榜原顺序'}</span>
          <Button size="sm" variant="text" onClick={() => void setPrefs({ briefOrder: byInterest ? 'original' : 'interest' })}>
            {byInterest ? '恢复热榜原顺序' : '按我的兴趣排序'}
          </Button>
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
              <Button onClick={() => navigate('quick-ask', { qaIntent: 'new-topic' })}>去随手问</Button>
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
              {ranked.map(({ item: it, reasons }, i) => (
                <button key={`${it.rank}-${it.url}`} type="button" className={i < 8 ? 'list-item stagger-in' : 'list-item'} style={i < 8 ? ({ '--i': i } as CSSProperties) : undefined} onClick={() => open(it)}>
                  <span className="rank num">{it.rank}</span>
                  <div className="grow">
                    <p className="clamp-2" style={{ margin: 0, fontSize: 14, fontWeight: 700, lineHeight: '21px' }}>{it.title}</p>
                    {it.summary && <p className="clamp-2" style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: '19px' }}>{it.summary}</p>}
                    {byInterest && reasons.length > 0 && <span className="brief-reason">关注：{reasons.join('、')}</span>}
                  </div>
                  <Thumb url={it.thumbnailUrl} rank={it.rank} title={it.title} />
                </button>
              ))}
              </div>
              <p className="t-meta" style={{ marginTop: 8 }}>
                {byInterest ? '前面的条目命中了你关注的主题或关键词，左侧数字仍是热榜排名' : '排序是本次热榜顺序'}；主题按本机关键词匹配，不代表知乎官方分类，也不会上传你的兴趣。
              </p>
            </div>
          )}
        </>
      )}
    </PanelPage>
  );
}
