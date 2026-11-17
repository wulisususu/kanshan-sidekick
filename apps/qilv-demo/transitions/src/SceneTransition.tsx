import React, {useMemo} from 'react';
import {AbsoluteFill, Easing, Img, interpolate, random, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import stagesConfig from './stages.json';

type StageId = keyof typeof stagesConfig.stages;

export type SceneTransitionProps = {
  readonly from: string;
  readonly to: string;
  readonly occluder: string;
  readonly exitFocus: string;
  readonly enterFocus: string;
  /** 白天 → 夜晚：A 在被遮住前逐渐入夜 */
  readonly dusk?: boolean;
};

// 时间轴（占总时长的比例）：
// 0 ──── A 静景缓推 ──── SWAP（遮挡物完全盖住画面时换成 B）──── B 从推近回落 ──── 0.94 起 B 完全静止
const SWAP = 0.5;
const SWEEP_START = 0.24;
const SWEEP_END = 0.76;
const REST = 0.94;

const W = 1920;
const H = 1080;

const Stage: React.FC<{
  stage: StageId;
  scale: number;
  blur: number;
  origin: string;
  night?: number;
}> = ({stage, scale, blur, origin, night = 0}) => {
  const s = stagesConfig.stages[stage];
  const filters = [blur > 0.01 ? `blur(${blur}px)` : '', night > 0 ? `brightness(${1 - 0.5 * night}) saturate(${1 - 0.25 * night})` : '']
    .filter(Boolean)
    .join(' ');
  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      <AbsoluteFill style={{scale: String(scale), transformOrigin: origin, filter: filters || undefined}}>
        <Img
          src={staticFile(`bg/${s.image}`)}
          style={{width: '100%', height: '100%', objectFit: 'cover', objectPosition: s.objectPosition}}
        />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// 一片叶子：单位尺寸的柳叶形，带主脉高光
const LEAF_PATH = 'M0,-1 C0.5,-0.6 0.52,0.45 0,1 C-0.52,0.45 -0.5,-0.6 0,-1 Z';

type Leaf = {x: number; y: number; size: number; rot: number; tone: number; sway: number};

const makeLeaves = (seed: string, count: number, spreadX: number, sizeMin: number, sizeMax: number): Leaf[] =>
  new Array(count).fill(0).map((_, i) => ({
    x: (random(`${seed}-x-${i}`) - 0.5) * spreadX,
    y: random(`${seed}-y-${i}`) * (H + 400) - 200,
    size: sizeMin + random(`${seed}-s-${i}`) * (sizeMax - sizeMin),
    rot: random(`${seed}-r-${i}`) * 360,
    tone: random(`${seed}-t-${i}`),
    sway: random(`${seed}-w-${i}`) * Math.PI * 2,
  }));

const LEAF_TONES = [
  ['#16301b', '#24462a'],
  ['#1f4024', '#356b32'],
  ['#2b5a2a', '#4f8d3c'],
  ['#3d7533', '#6fae4c'],
];

const LeafLayer: React.FC<{leaves: Leaf[]; cx: number; frame: number; front: boolean}> = ({leaves, cx, frame, front}) => (
  <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{position: 'absolute', inset: 0, filter: front ? 'blur(7px) brightness(0.8)' : 'blur(1.2px)'}}>
    {leaves.map((l, i) => {
      const tone = LEAF_TONES[Math.min(LEAF_TONES.length - 1, Math.floor(l.tone * (front ? 2 : 4)))];
      const rot = l.rot + Math.sin(frame / 9 + l.sway) * 6;
      return (
        <g key={i} transform={`translate(${cx + l.x} ${l.y}) rotate(${rot}) scale(${l.size * 0.42} ${l.size})`}>
          <path d={LEAF_PATH} fill={tone[0]} />
          <path d={LEAF_PATH} fill={tone[1]} transform="translate(0.08 0) scale(0.78 0.92)" />
          <path d="M0,-0.95 L0,0.95" stroke="rgba(220,240,190,0.35)" strokeWidth={0.04} />
        </g>
      );
    })}
  </svg>
);

// ── 红灯笼串（秦淮街巷）──
type Lantern = {x: number; hang: number; size: number; sway: number; warm: number};
const makeLanterns = (seed: string, count: number, spreadX: number, sMin: number, sMax: number): Lantern[] =>
  new Array(count).fill(0).map((_, i) => ({
    x: (random(`${seed}-lx-${i}`) - 0.5) * spreadX,
    hang: 60 + random(`${seed}-lh-${i}`) * (H - 120),
    size: sMin + random(`${seed}-ls-${i}`) * (sMax - sMin),
    sway: random(`${seed}-lw-${i}`) * Math.PI * 2,
    warm: random(`${seed}-lc-${i}`),
  }));

const LanternLayer: React.FC<{lanterns: Lantern[]; cx: number; frame: number; front: boolean; id: string}> = ({lanterns, cx, frame, front, id}) => (
  <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{position: 'absolute', inset: 0, filter: front ? 'blur(6px)' : 'blur(0.8px)'}}>
    <defs>
      <radialGradient id={`lan-${id}`} cx="45%" cy="40%" r="65%">
        <stop offset="0%" stopColor="#ffe9a8" />
        <stop offset="35%" stopColor="#ff8a3d" />
        <stop offset="75%" stopColor="#d8261f" />
        <stop offset="100%" stopColor="#7d0f12" />
      </radialGradient>
      <radialGradient id={`glow-${id}`}>
        <stop offset="0%" stopColor="rgba(255,170,80,0.55)" />
        <stop offset="100%" stopColor="rgba(255,140,60,0)" />
      </radialGradient>
    </defs>
    {lanterns.map((l, i) => {
      const x = cx + l.x;
      const rot = Math.sin(frame / 11 + l.sway) * 4;
      const r = l.size;
      return (
        <g key={i} transform={`translate(${x} 0) rotate(${rot} 0 0)`}>
          <line x1={0} y1={-20} x2={0} y2={l.hang - r * 0.95} stroke="#2a1208" strokeWidth={front ? 5 : 2.5} />
          <circle cx={0} cy={l.hang} r={r * 2.1} fill={`url(#glow-${id})`} />
          <rect x={-r * 0.42} y={l.hang - r * 1.02} width={r * 0.84} height={r * 0.2} rx={3} fill="#c99a2e" />
          <ellipse cx={0} cy={l.hang} rx={r} ry={r * 0.86} fill={`url(#lan-${id})`} />
          {[-0.5, 0, 0.5].map((k) => (
            <path key={k} d={`M${k * r} ${l.hang - r * 0.84} Q${k * r * 1.5} ${l.hang} ${k * r} ${l.hang + r * 0.84}`} stroke="rgba(120,20,10,0.45)" strokeWidth={front ? 3 : 1.6} fill="none" />
          ))}
          <rect x={-r * 0.42} y={l.hang + r * 0.82} width={r * 0.84} height={r * 0.2} rx={3} fill="#c99a2e" />
          <line x1={0} y1={l.hang + r} x2={0} y2={l.hang + r * 1.7} stroke={l.warm > 0.5 ? '#e0342b' : '#f2b13a'} strokeWidth={front ? 8 : 4} />
        </g>
      );
    })}
  </svg>
);

// ── 水面倒影（夜游秦淮）：每盏灯在水里是一列上下断开的短横光条 ──
type Glint = {x: number; top: number; bottom: number; width: number; tone: number; ph: number; gap: number; th: number};
const makeGlints = (seed: string, count: number, spreadX: number, front: boolean): Glint[] =>
  new Array(count).fill(0).map((_, i) => {
    const top = random(`${seed}-gy-${i}`) * H * 0.5 - 60;
    return {
      x: (random(`${seed}-gx-${i}`) - 0.5) * spreadX,
      top,
      bottom: top + H * (0.5 + random(`${seed}-gb-${i}`) * 0.7),
      width: (front ? 70 : 18) + random(`${seed}-gw-${i}`) * (front ? 120 : 46),
      tone: random(`${seed}-gc-${i}`),
      ph: random(`${seed}-gp-${i}`) * Math.PI * 2,
      gap: front ? 30 : 13,
      th: front ? 12 : 4.5,
    };
  });
const GLINT = ['#ffd27a', '#ffb04d', '#fff1c9', '#ff7a3d', '#e8452f', '#9cc4ff'];
const WaterLayer: React.FC<{glints: Glint[]; cx: number; frame: number; front: boolean}> = ({glints, cx, frame, front}) => (
  <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{position: 'absolute', inset: 0, filter: front ? 'blur(6px)' : 'blur(0.8px)', mixBlendMode: 'screen'}}>
    {glints.map((g, i) => {
      const color = GLINT[Math.floor(g.tone * GLINT.length)];
      const dashes = [];
      for (let y = g.top, k = 0; y < g.bottom; y += g.gap, k++) {
        const depth = (y - g.top) / (g.bottom - g.top); // 越往下越碎、越淡
        const w = g.width * (0.35 + 0.65 * Math.abs(Math.sin(k * 1.7 + g.ph + frame / 5)));
        const dx = Math.sin(k * 0.9 + frame / 7 + g.ph) * g.width * 0.35 * (0.4 + depth);
        dashes.push(<rect key={k} x={cx + g.x + dx - w / 2} y={y} width={w} height={g.th} rx={g.th / 2} fill={color} opacity={(1 - depth * 0.75) * 0.9} />);
      }
      return <g key={i}>{dashes}</g>;
    })}
  </svg>
);

const CORE: Record<string, string> = {leaves: '#1b3a1d', bamboo: '#1f3d1a', lanterns: '#2a120c', water: '#0b1626'};

type Stalk = {x: number; w: number; tone: number; tilt: number; nodes: number};

const makeStalks = (seed: string, count: number, spreadX: number): Stalk[] =>
  new Array(count).fill(0).map((_, i) => ({
    x: (random(`${seed}-bx-${i}`) - 0.5) * spreadX,
    w: 60 + random(`${seed}-bw-${i}`) * 90,
    tone: random(`${seed}-bt-${i}`),
    tilt: (random(`${seed}-ba-${i}`) - 0.5) * 8,
    nodes: 3 + Math.floor(random(`${seed}-bn-${i}`) * 3),
  }));

const BambooLayer: React.FC<{stalks: Stalk[]; cx: number}> = ({stalks, cx}) => (
  <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{position: 'absolute', inset: 0, filter: 'blur(1.5px)'}}>
    {stalks.map((s, i) => {
      const dark = s.tone < 0.5;
      const base = dark ? '#2d5a24' : '#4d8a32';
      const light = dark ? '#3f7330' : '#7bb348';
      return (
        <g key={i} transform={`translate(${cx + s.x} ${H / 2}) rotate(${s.tilt})`}>
          <rect x={-s.w / 2} y={-H} width={s.w} height={H * 2} fill={base} rx={s.w / 3} />
          <rect x={-s.w / 2 + s.w * 0.18} y={-H} width={s.w * 0.22} height={H * 2} fill={light} opacity={0.75} />
          {new Array(s.nodes).fill(0).map((_, n) => (
            <rect key={n} x={-s.w / 2 - 4} y={-H / 2 + (n * H) / s.nodes + (i % 3) * 37} width={s.w + 8} height={10} fill="#1d3a18" rx={5} />
          ))}
        </g>
      );
    })}
  </svg>
);

export const SceneTransition: React.FC<SceneTransitionProps> = ({from, to, occluder, exitFocus, enterFocus, dusk}) => {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const t = frame / (durationInFrames - 1);
  const swapped = t >= SWAP;
  const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;

  // A：开头一帧就是静景原样（scale 1、无模糊），然后越推越快
  const aScale = interpolate(t, [0, SWAP], [1, 1.32], {...clamp, easing: Easing.in(Easing.cubic)});
  const aBlur = interpolate(t, [0.28, SWAP], [0, 5], clamp);
  // B：从推近状态回落，REST 之后与前端静景逐像素一致
  const bScale = interpolate(t, [SWAP, REST], [1.22, 1], {...clamp, easing: Easing.out(Easing.cubic)});
  const bBlur = interpolate(t, [SWAP, 0.72], [5, 0], clamp);

  // 遮挡带：快进—中间放慢盖住画面—快出
  const BAND = 1150; // 遮挡带核心半宽，保证换景前后几帧整屏被盖住
  const startX = W + BAND + 700;
  const endX = -BAND - 700;
  const sweep = interpolate(t, [SWEEP_START, SWEEP_END], [0, 1], {...clamp, easing: Easing.bezier(0.3, 0.62, 0.7, 0.38)});
  const cx = startX + (endX - startX) * sweep;
  const cxFront = cx + (sweep - 0.5) * -500; // 前景层视差：更快

  const backLeaves = useMemo(() => makeLeaves(`${from}-${to}-back`, 150, BAND * 2.2, 140, 300), [from, to]);
  const frontLeaves = useMemo(() => makeLeaves(`${from}-${to}-front`, 42, BAND * 2.6, 260, 520), [from, to]);
  const stalks = useMemo(() => makeStalks(`${from}-${to}`, 34, BAND * 2.1), [from, to]);
  const bambooLeaves = useMemo(() => makeLeaves(`${from}-${to}-bamboo`, 60, BAND * 2.4, 120, 240), [from, to]);
  const backLanterns = useMemo(() => makeLanterns(`${from}-${to}-lb`, 70, BAND * 2.3, 34, 70), [from, to]);
  const frontLanterns = useMemo(() => makeLanterns(`${from}-${to}-lf`, 12, BAND * 2.6, 110, 190), [from, to]);
  const backGlints = useMemo(() => makeGlints(`${from}-${to}-wb`, 46, BAND * 2.2, false), [from, to]);
  const frontGlints = useMemo(() => makeGlints(`${from}-${to}-wf`, 7, BAND * 2.6, true), [from, to]);
  // 白天→夜晚：A 在推近时逐渐变暗变蓝
  const night = dusk ? interpolate(t, [0.05, SWAP], [0, 1], clamp) : 0;

  // 换景瞬间的暖色光晕，掩盖切点
  const glow = interpolate(t, [SWAP - 0.12, SWAP, SWAP + 0.14], [0, 0.42, 0], clamp);
  const inSweep = t > SWEEP_START - 0.01 && t < SWEEP_END + 0.01;

  return (
    <AbsoluteFill style={{backgroundColor: '#1a2a18'}}>
      {swapped ? (
        <Stage stage={to as StageId} scale={bScale} blur={bBlur} origin={enterFocus} />
      ) : (
        <Stage stage={from as StageId} scale={aScale} blur={aBlur} origin={exitFocus} night={night} />
      )}
      {!swapped && night > 0 ? (
        <AbsoluteFill style={{background: `linear-gradient(180deg, rgba(16,26,80,${0.6 * night}) 0%, rgba(30,36,90,${0.35 * night}) 60%, rgba(255,150,70,${0.12 * night}) 100%)`}} />
      ) : null}

      {inSweep ? (
        <AbsoluteFill>
          {/* 实心核心：保证换景时整屏被盖住 */}
          <AbsoluteFill
            style={{
              background: `linear-gradient(90deg, transparent ${((cx - BAND - 250) / W) * 100}%, ${CORE[occluder] ?? CORE.leaves} ${((cx - BAND + 250) / W) * 100}%, ${CORE[occluder] ?? CORE.leaves} ${((cx + BAND - 250) / W) * 100}%, transparent ${((cx + BAND + 250) / W) * 100}%)`,
            }}
          />
          {occluder === 'lanterns' ? (
            <>
              <LanternLayer lanterns={backLanterns} cx={cx} frame={frame} front={false} id="b" />
              <LanternLayer lanterns={frontLanterns} cx={cxFront} frame={frame} front id="f" />
            </>
          ) : occluder === 'water' ? (
            <>
              <WaterLayer glints={backGlints} cx={cx} frame={frame} front={false} />
              <WaterLayer glints={frontGlints} cx={cxFront} frame={frame} front />
            </>
          ) : occluder === 'bamboo' ? (
            <>
              <BambooLayer stalks={stalks} cx={cx} />
              <LeafLayer leaves={bambooLeaves} cx={cxFront} frame={frame} front />
            </>
          ) : (
            <>
              <LeafLayer leaves={backLeaves} cx={cx} frame={frame} front={false} />
              <LeafLayer leaves={frontLeaves} cx={cxFront} frame={frame} front />
            </>
          )}
        </AbsoluteFill>
      ) : null}

      <AbsoluteFill
        style={{
          opacity: glow,
          background: 'radial-gradient(ellipse at 55% 40%, rgba(255,236,170,0.95) 0%, rgba(255,210,120,0.45) 35%, rgba(255,200,120,0) 70%)',
          mixBlendMode: 'screen',
        }}
      />
    </AbsoluteFill>
  );
};
