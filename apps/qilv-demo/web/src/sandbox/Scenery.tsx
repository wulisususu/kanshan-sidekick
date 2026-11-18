/**
 * 底图未交付时的占位画卷（F8）。
 *
 * 纯 SVG 矢量，不引任何外部素材：黄昏天光、远近两层山、江水、湖、海、薄雾。
 * 只画“山水画卷”的气氛，不画国界、省界、行政区名或经纬网（见 public/sandbox/README.md 硬约束）。
 * viewBox 160×90 与画卷 16:9 对齐；城市坐标在 catalog.json 里，这里不出现任何城市。
 */
export function Scenery() {
  return (
    <svg className="sandbox-scenery" viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="sc-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2b4363" />
          <stop offset="0.16" stopColor="#5d7891" />
          <stop offset="0.27" stopColor="#d9b98f" />
          <stop offset="0.34" stopColor="#efd2a2" />
          <stop offset="0.42" stopColor="#8fa49a" />
          <stop offset="0.7" stopColor="#3f5f58" />
          <stop offset="1" stopColor="#24372f" />
        </linearGradient>
        <radialGradient id="sc-sun" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff1d0" stopOpacity="0.9" />
          <stop offset="0.35" stopColor="#ffd9a0" stopOpacity="0.45" />
          <stop offset="1" stopColor="#ffd9a0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="sc-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#cfe0d6" stopOpacity="0.75" />
          <stop offset="1" stopColor="#8fb4b0" stopOpacity="0.55" />
        </linearGradient>
        <linearGradient id="sc-sea" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8fb4b0" stopOpacity="0" />
          <stop offset="0.45" stopColor="#9cc0bb" stopOpacity="0.55" />
          <stop offset="1" stopColor="#c4ddd3" stopOpacity="0.8" />
        </linearGradient>
        <filter id="sc-soft" x="-10%" y="-30%" width="120%" height="160%">
          <feGaussianBlur stdDeviation="0.5" />
        </filter>
        <filter id="sc-mist" x="-20%" y="-100%" width="140%" height="300%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>

      <rect width="160" height="90" fill="url(#sc-sky)" />
      <ellipse className="sc-sun" cx="122" cy="21" rx="22" ry="12" fill="url(#sc-sun)" />

      {/* 云：慢慢漂（reduced-motion 时静止） */}
      <g className="sc-clouds" fill="#fff4e0" filter="url(#sc-mist)">
        <ellipse cx="30" cy="10" rx="16" ry="2.4" opacity="0.32" />
        <ellipse cx="78" cy="6" rx="20" ry="2" opacity="0.26" />
        <ellipse cx="128" cy="11" rx="14" ry="1.8" opacity="0.3" />
      </g>

      {/* 远山：淡、虚 */}
      <path
        d="M0 30 C10 22 18 21 26 25 C34 18 44 17 52 24 C60 19 70 16 80 23 C90 18 100 20 108 25 C118 19 130 18 140 24 C148 21 155 22 160 25 L160 36 L0 36 Z"
        fill="#93a7b1"
        opacity="0.6"
        filter="url(#sc-soft)"
      />
      {/* 近山：深一层 */}
      <path
        d="M0 36 C7 30 14 29 21 33 C27 28 35 27 41 31.5 C47 29 52 30 57 33 C66 29.5 74 30.5 82 33.5 C92 30 101 31 110 34 C120 31 131 31.5 140 34.5 C148 33 155 33 160 34 L160 42 L0 42 Z"
        fill="#56756f"
        opacity="0.78"
        filter="url(#sc-soft)"
      />

      {/* 江：自西向东横过画卷，入海 */}
      <path
        className="sc-river"
        d="M-2 39.5 C16 37.5 30 41.5 44 39 S72 36.5 90 39 S122 41.5 138 39 S152 37.5 162 38"
        fill="none"
        stroke="url(#sc-water)"
        strokeWidth="2.2"
        strokeLinecap="round"
        filter="url(#sc-soft)"
      />
      {/* 湖 */}
      <ellipse cx="92" cy="54" rx="10" ry="3.6" fill="url(#sc-water)" filter="url(#sc-soft)" />
      <ellipse cx="74" cy="72" rx="7" ry="2.4" fill="url(#sc-water)" filter="url(#sc-soft)" />
      {/* 海：画卷东缘一片亮水 */}
      <rect x="128" y="36" width="32" height="54" fill="url(#sc-sea)" filter="url(#sc-mist)" />

      {/* 薄雾：把远近层次拉开 */}
      <g fill="#f4efe2" filter="url(#sc-mist)">
        <ellipse cx="40" cy="36" rx="34" ry="2.2" opacity="0.28" />
        <ellipse cx="118" cy="35" rx="30" ry="2" opacity="0.24" />
        <ellipse cx="80" cy="60" rx="50" ry="2.6" opacity="0.12" />
      </g>

      {/* 前景坡地：压住画卷下沿 */}
      <path d="M0 78 C18 72 36 74 52 80 C70 74 92 75 108 81 C124 76 144 74 160 77 L160 90 L0 90 Z" fill="#1f312a" opacity="0.7" filter="url(#sc-soft)" />
    </svg>
  );
}
