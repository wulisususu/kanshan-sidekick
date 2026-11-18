import {useState} from 'react';
import type {QilvEventData, SourceCard} from '../api/types';

const THEME_LABEL: Record<string, string> = {
  scenery: '风景',
  people: '人情',
  food: '美食',
  condition: '状态',
  incident: '突发',
};

type Props = {
  event: QilvEventData;
  onChoose: (optionId: string) => void;
  onReplyText: (text: string) => void;
  onSkip: () => void;
  onFastForward: () => void;
  /** 离线脚本驱动时显式标注，不冒充实时检索 */
  offlineNotice?: string | null;
  busy?: boolean;
};

/**
 * 路上事件卡（F6）。
 *
 * 叙事按 QilvNarrativeItem 逐句渲染：
 * - 有来源的句子挂来源角标，可点开原文
 * - kind === 'staged' 是情境演绎（无来源支撑的创作内容），
 *   按契约必须明示，且不得显示来源角标
 */
export function EventCard({event, onChoose, onReplyText, onSkip, onFastForward, offlineNotice, busy}: Props) {
  const [text, setText] = useState('');
  const hasOptions = event.options.length > 0;

  // sourceIds 引用来源卡的 url（与后端一致）。找不到就不给链接，绝不打开错误的原文
  const byUrl = new Map<string, SourceCard>(event.sources.map((s) => [s.url, s]));
  const sourceOf = (id: string): SourceCard | undefined => byUrl.get(id);

  const submitText = () => {
    const t = text.trim();
    if (!t || busy) return;
    onReplyText(t);
    setText('');
  };

  return (
    <section className="event-card" data-testid="event-card" aria-label="路上事件">
      <header className="event-head">
        <span className="event-theme" data-theme={event.theme}>
          {THEME_LABEL[event.theme] ?? event.theme}
        </span>
        {offlineNotice ? (
          <span className="event-offline" data-testid="event-offline">
            {offlineNotice}
          </span>
        ) : null}
      </header>

      <div className="event-narrative">
        {event.narrative.map((item, i) => {
          const staged = item.kind === 'staged';
          return (
            <p key={i} className="event-line" data-kind={item.kind}>
              <span className="event-text">{item.text}</span>
              {staged ? (
                // 情境演绎：明示它不是检索来的事实，且不挂来源
                <span className="event-staged" data-testid="staged-badge">
                  情境演绎
                </span>
              ) : (
                <>
                  {item.sourceIds.map((sid) => {
                    const card = sourceOf(sid);
                    if (!card) return null;
                    return (
                      <a key={sid} className="event-source" href={card.url} target="_blank" rel="noreferrer">
                        {card.title} ↗
                      </a>
                    );
                  })}
                  {item.sourceIds.length > 0 && item.sourceIds.every((sid) => !sourceOf(sid)) ? (
                    <span className="event-source-missing" data-testid="source-missing">
                      来源缺失
                    </span>
                  ) : null}
                </>
              )}
            </p>
          );
        })}
      </div>

      {hasOptions ? (
        <div className="event-options">
          {event.options.map((o) => (
            <button key={o.optionId} className="event-option" disabled={busy} onClick={() => onChoose(o.optionId)}>
              {o.label}
            </button>
          ))}
        </div>
      ) : (
        // 没有预设选项时改为自由文字回应
        <div className="event-reply">
          <input
            className="event-input"
            value={text}
            placeholder="说点什么…"
            aria-label="自由回应"
            disabled={busy}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitText();
            }}
          />
          <button className="event-send" disabled={busy || !text.trim()} onClick={submitText}>
            回应
          </button>
        </div>
      )}

      <footer className="event-foot">
        <button className="link" onClick={onSkip} disabled={busy}>
          跳过这段
        </button>
        <button className="link" onClick={onFastForward} disabled={busy}>
          快进到达
        </button>
      </footer>
    </section>
  );
}
