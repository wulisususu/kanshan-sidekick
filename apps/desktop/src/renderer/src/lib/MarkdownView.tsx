/** 把 parseMarkdown 的结果渲染成 React 元素（不使用 innerHTML）。样式见 panel.css 的 .md。 */
import { Fragment, useMemo, type ReactNode } from 'react';
import { parseMarkdown, type Block, type Inline } from './markdown';

function renderInline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return <Fragment key={i}>{n.v}</Fragment>;
      case 'b':
        return <strong key={i}>{renderInline(n.c)}</strong>;
      case 'i':
        return <em key={i}>{renderInline(n.c)}</em>;
      case 'code':
        return <code key={i}>{n.v}</code>;
    }
  });
}

function lines(ls: Inline[][]): ReactNode {
  return ls.map((l, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {renderInline(l)}
    </Fragment>
  ));
}

function renderBlock(b: Block, i: number): ReactNode {
  switch (b.t) {
    case 'h':
      return b.level === 3 ? <h4 key={i}>{renderInline(b.c)}</h4> : <h3 key={i}>{renderInline(b.c)}</h3>;
    case 'p':
      return <p key={i}>{lines(b.lines)}</p>;
    case 'ul':
      return (
        <ul key={i}>
          {b.items.map((it, j) => (
            <li key={j}>{renderInline(it)}</li>
          ))}
        </ul>
      );
    case 'ol':
      return (
        <ol key={i} start={b.start}>
          {b.items.map((it, j) => (
            <li key={j}>{renderInline(it)}</li>
          ))}
        </ol>
      );
    case 'quote':
      return <blockquote key={i}>{lines(b.lines)}</blockquote>;
    case 'code':
      return <pre key={i}>{b.v}</pre>;
    case 'hr':
      return <hr key={i} />;
    case 'table':
      return (
        <div key={i} className="md__table">
          <table>
            <thead>
              <tr>
                {b.head.map((c, j) => (
                  <th key={j}>{renderInline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, j) => (
                <tr key={j}>
                  {r.map((c, k) => (
                    <td key={k}>{renderInline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function MarkdownView({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className={className ? `md ${className}` : 'md'}>{blocks.map(renderBlock)}</div>;
}
