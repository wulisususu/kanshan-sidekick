import {useEffect, useSyncExternalStore} from 'react';
import type {LiveNarrationStore} from './liveNarration';
import type {QilvLineKind, SourceCard} from '../api/types';

const KIND_LABEL: Record<QilvLineKind, string> = {
  fact: '官方口径',
  story: '网友经历',
  link: '看山串场',
  staged: '情境演绎',
};

type Props = {
  store: LiveNarrationStore;
  sceneId: string;
  /** 目录里该场景是否支持实时讲解 */
  supported: boolean;
  /** 数据来源说明（Mock 后端 / 实时服务） */
  serviceLabel?: string;
};

const sourceMeta = (c: SourceCard): string => {
  const parts = [c.authorName ?? '匿名用户'];
  if (c.voteUpCount !== null) parts.push(`${c.voteUpCount} 赞同`);
  if (c.capturedAt) parts.push(`抓取于 ${c.capturedAt.slice(0, 10)}`);
  return parts.join(' · ');
};

/**
 * 来源抽屉里的“知乎实时讲解”（I3-2）。只显示文字：动态台词没有对应录音，不能用静态脚本的配音冒充。
 * 每句带资料类型；fact / story 的来源按 url 对应到来源卡，找不到就标“来源缺失”、不给链接。
 */
export function LiveNarrationPanel({store, sceneId, supported, serviceLabel}: Props) {
  const view = useSyncExternalStore(store.subscribe, () => store.get(sceneId));
  useEffect(() => {
    if (supported) void store.resume(sceneId);
  }, [store, sceneId, supported]);

  if (!supported) {
    return (
      <section className="live-narration" data-testid="live-narration">
        <p className="live-note">这一站暂不支持实时讲解。</p>
      </section>
    );
  }

  const busy = view.status === 'loading' || view.status === 'streaming';
  const cards = Object.values(view.sources);

  return (
    <section className="live-narration" data-testid="live-narration">
      <div className="live-head">
        <span className="zhihu-logo">知乎</span> 实时讲解
        <span className="kind tone-blue" data-testid="live-badge">
          {serviceLabel ?? '实时服务'}
        </span>
        <span data-testid="live-status" data-status={view.status} hidden />
      </div>
      <p className="live-note">看山现查知乎再整理成台词；文字讲解，没有配音。每句都标了资料类型。</p>

      {busy ? (
        <button className="ghost" onClick={() => void store.cancel(sceneId)}>
          {view.status === 'loading' ? '提交中…' : '取消'}
        </button>
      ) : (
        <button className="primary" onClick={() => void store.start(sceneId)}>
          {view.status === 'idle' ? '让看山查查知乎' : '重新查一次'}
        </button>
      )}

      {view.error ? (
        <p className="journey-error" role="alert">
          {view.error}
        </p>
      ) : null}
      {view.status === 'cancelled' ? <p className="live-note">已取消。</p> : null}
      {view.fromSnapshot ? <p className="live-note">（连接中断后从服务端快照恢复）</p> : null}

      {view.lines.length ? (
        <ol className="live-lines">
          {view.lines.map((l) => {
            const cited = l.sourceIds.map((id) => view.sources[id]).filter((c): c is SourceCard => !!c);
            return (
              <li key={l.index} data-testid="live-line" data-kind={l.kind}>
                <span className={`kind ${l.kind === 'staged' ? 'tone-red' : 'tone-gray'}`}>{KIND_LABEL[l.kind] ?? l.kind}</span>
                <span>{l.text}</span>
                {cited.map((c) => (
                  <a key={c.url} className="src-chip" href={c.url} target="_blank" rel="noreferrer">
                    {c.title} ↗
                  </a>
                ))}
                {l.sourceIds.length > 0 && cited.length === 0 ? <span className="event-source-missing">来源缺失</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      {cards.length ? (
        <ul className="src-list">
          {cards.map((c) => (
            <li key={c.url} data-testid="live-source">
              <a href={c.url} target="_blank" rel="noreferrer">
                {c.title}
              </a>
              <div className="src-pub">{sourceMeta(c)}</div>
              {c.excerpt ? <blockquote>{c.excerpt}</blockquote> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
