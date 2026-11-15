/** 「初雪」装饰组件（DESIGN_SPEC v1.1 §2.6）：雪花、顶栏雪堆边、文字封面。全部是内联 SVG / CSS。 */
import type { CSSProperties } from 'react';
import { coverWords } from '../../../shared/brief/cover';

export function Snowflake({ size, style, className = 'flake' }: { size: number; style?: CSSProperties; className?: string }) {
  return (
    <svg className={className} style={{ width: size, height: size, ...style }} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none">
        <path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7" />
        <path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5" />
      </g>
    </svg>
  );
}

/** 顶栏静态雪花（纹理，不动）。位置按面板最小宽度 380 设计，避开标题左侧。 */
const HEADER_FLAKES = [
  { l: '42%', t: 8, s: 12, o: 0.5 },
  { l: '52%', t: 32, s: 9, o: 0.35 },
  { l: '61%', t: 6, s: 15, o: 0.45 },
  { l: '70%', t: 28, s: 8, o: 0.3 },
  { l: '35%', t: 34, s: 8, o: 0.3 },
];

export function HeaderSnow() {
  return (
    <>
      {HEADER_FLAKES.map((f, i) => (
        <Snowflake key={i} size={f.s} className="flake winter-only" style={{ left: f.l, top: f.t, opacity: f.o }} />
      ))}
      <svg className="page__drift winter-only" viewBox="0 0 420 10" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path d="M0 10V6C40 1 70 9 110 5S180 1 220 6S300 9 340 4S400 3 420 6V10Z" fill="var(--surface-page)" />
      </svg>
    </>
  );
}

/** 热榜条目的文字封面：小号用于列表缩略图，大号用于详情页顶部。 */
export function TextCover({ rank, title, size }: { rank: number; title: string; size: 'sm' | 'lg' }) {
  const words = coverWords(title, size === 'sm' ? 2 : 3);
  if (size === 'sm') {
    return (
      <div className="text-cover text-cover--sm" aria-hidden="true">
        <Snowflake size={11} className="flake winter-only" style={{ right: 6, top: 6, opacity: 0.7 }} />
        <span className="text-cover__rank">{rank}</span>
        <span className="text-cover__words">{words.join(' · ')}</span>
      </div>
    );
  }
  return (
    <div className="text-cover text-cover--lg" aria-hidden="true">
      {[
        { l: 30, t: 18, s: 14, o: 0.5 },
        { l: 96, t: 40, s: 10, o: 0.35 },
        { l: 160, t: 14, s: 18, o: 0.45 },
        { l: 220, t: 52, s: 9, o: 0.3 },
      ].map((f, i) => (
        <Snowflake key={i} size={f.s} className="flake winter-only" style={{ left: f.l, top: f.t, opacity: f.o }} />
      ))}
      <span className="text-cover__ghost">{String(rank).padStart(2, '0')}</span>
      <span className="text-cover__label">热榜第 {rank} · 没有配图</span>
      {words.length > 0 && (
        <span className="text-cover__chips">
          {words.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </span>
      )}
    </div>
  );
}
