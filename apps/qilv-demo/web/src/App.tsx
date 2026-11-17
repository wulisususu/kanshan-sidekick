import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import contentJson from './content.json';
import audioJson from './audio.json';

// ───────── 类型 ─────────
type KindId = 'official' | 'media' | 'guide' | 'common' | 'story' | 'unknown';
type Line = {
  id: string;
  kind: string;
  text: string;
  say?: string;
  pose?: string;
  sources?: string[];
  detail?: {image: string; caption: string};
};
type Choice = {label: string; to: string; transition: string};
type Scene = {
  name: string;
  image: string;
  objectPosition: string;
  pet: string;
  lines: Line[];
  followups: {q: string; a: Line}[];
  choices: Choice[];
};
type Chapter = {
  id: string;
  city: string;
  title: string;
  question: string;
  kicker: string;
  start: string;
  next?: string;
  postcard: {image: string; msg: string};
  zhihu: {status: string; note: string; links: {title: string; url: string}[]};
};
type Source = {type: string; title: string; publisher: string; date: string; url: string; quote: string};
type AudioInfo = {duration: number; words: [number, number, string][]};

const content = contentJson as unknown as {
  chapters: Chapter[];
  kinds: Record<KindId, {label: string; tone: string}>;
  sources: Record<string, Source>;
  scenes: Record<string, Scene>;
};
const audioInfo = audioJson as unknown as Record<string, AudioInfo>;

type Phase = 'intro' | 'stage' | 'leaving' | 'transition' | 'ending';
type Talk = {line: Line; state: 'speaking' | 'done'; isFollowup: boolean};

const PET_GIF: Record<string, string> = {
  greet: '/pet/greet.gif',
  wander: '/pet/wander.gif',
  idle: '/pet/idle.gif',
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// 按逐词时间轴把展示文本揭示出来（配音文本里的数字读法可能和展示文本不同，所以按比例映射）
function revealed(line: Line, ms: number): string {
  const info = audioInfo[line.id];
  if (!info || !info.words.length) return line.text;
  const total = info.words.reduce((n, w) => n + w[2].length, 0);
  let spoken = 0;
  for (const [start, end, text] of info.words) {
    if (ms >= end) spoken += text.length;
    else if (ms > start) spoken += (text.length * (ms - start)) / Math.max(1, end - start);
    else break;
  }
  const ratio = Math.min(1, spoken / total);
  return line.text.slice(0, Math.ceil(ratio * line.text.length));
}

export function App() {
  const [phase, setPhase] = useState<Phase>('intro');
  const [chapterId, setChapterId] = useState(content.chapters[0].id);
  const chapter = content.chapters.find((c) => c.id === chapterId) ?? content.chapters[0];
  const [sceneId, setSceneId] = useState(content.chapters[0].start);
  const [lineIndex, setLineIndex] = useState(0);
  const [talk, setTalk] = useState<Talk | null>(null);
  const [shown, setShown] = useState('');
  const [path, setPath] = useState<string[]>([content.chapters[0].start]);
  const [asked, setAsked] = useState<string[]>([]);
  const [auto, setAuto] = useState(true);
  const [muted, setMuted] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [pending, setPending] = useState<Choice | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef(0);
  const autoTimer = useRef<number | undefined>(undefined);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});

  const scene = content.scenes[sceneId];
  const linesDone = lineIndex >= scene.lines.length;
  const atChoices = phase === 'stage' && linesDone && (!talk || talk.state === 'done');

  // ───────── 配音播放 ─────────
  const stopAudio = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    window.clearTimeout(autoTimer.current);
    const a = audioRef.current;
    if (a) {
      a.pause();
      a.onended = null;
    }
  }, []);

  const speak = useCallback(
    (line: Line, isFollowup: boolean) => {
      stopAudio();
      setTalk({line, state: 'speaking', isFollowup});
      // 台词里提到的动作，说到时让场景里的动物做出来
      setShown('');
      const a = audioRef.current ?? new Audio();
      audioRef.current = a;
      a.src = `/audio/${line.id}.mp3`;
      a.muted = muted;
      const finish = () => {
        cancelAnimationFrame(rafRef.current);
        setShown(line.text);
        setTalk((t) => (t && t.line.id === line.id ? {...t, state: 'done'} : t));
      };
      const tick = () => {
        setShown(revealed(line, a.currentTime * 1000));
        rafRef.current = requestAnimationFrame(tick);
      };
      a.onended = finish;
      a.play()
        .then(() => {
          rafRef.current = requestAnimationFrame(tick);
        })
        .catch(() => {
          // 音频不可用：按时间轴时长纯文字播放
          const start = performance.now();
          const dur = audioInfo[line.id]?.duration ?? line.text.length * 220;
          const textTick = () => {
            const ms = performance.now() - start;
            setShown(revealed(line, ms));
            if (ms >= dur) finish();
            else rafRef.current = requestAnimationFrame(textTick);
          };
          rafRef.current = requestAnimationFrame(textTick);
        });
    },
    [muted, stopAudio],
  );

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  // 进入场景 / 前进一句
  useEffect(() => {
    if (phase !== 'stage') return;
    if (lineIndex < scene.lines.length) speak(scene.lines[lineIndex], false);
    else if (!scene.choices.length) {
      const t = window.setTimeout(() => setPhase('ending'), 900);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, sceneId, lineIndex]);

  // 自动播放：一句说完，停顿一下进入下一句
  useEffect(() => {
    if (!talk || talk.state !== 'done' || talk.isFollowup || !auto || phase !== 'stage') return;
    autoTimer.current = window.setTimeout(() => setLineIndex((i) => i + 1), 700);
    return () => window.clearTimeout(autoTimer.current);
  }, [talk, auto, phase]);

  const next = useCallback(() => {
    if (phase !== 'stage' || !talk) return;
    if (talk.state === 'speaking') {
      // 说话中点“跳过”：直接显示完整这句
      stopAudio();
      setShown(talk.line.text);
      setTalk({...talk, state: 'done'});
      return;
    }
    if (talk.isFollowup) {
      setTalk(null);
      return;
    }
    if (!linesDone) setLineIndex((i) => i + 1);
  }, [phase, talk, linesDone, stopAudio]);

  const ask = (q: string, a: Line) => {
    setAsked((s) => (s.includes(q) ? s : [...s, q]));
    speak(a, true);
  };

  // ───────── 场景切换：A → 过场视频 → B ─────────
  const go = (choice: Choice) => {
    stopAudio();
    setTalk(null);
    setPending(choice);
    setVideoFailed(false);
    setPhase('leaving');
    window.setTimeout(() => {
      setPhase('transition');
      const v = videoRefs.current[choice.transition];
      if (prefersReducedMotion() || !v) {
        setVideoFailed(true);
        window.setTimeout(() => arrive(choice), 600);
        return;
      }
      v.currentTime = 0;
      v.play().catch(() => {
        setVideoFailed(true);
        window.setTimeout(() => arrive(choice), 600);
      });
    }, 380);
  };

  const arrive = useCallback((choice: Choice) => {
    setSceneId(choice.to);
    setLineIndex(0);
    setPath((p) => [...p, choice.to]);
    setAsked([]);
    setPending(null);
    setPhase('stage');
  }, []);

  const startChapter = (id: string) => {
    const ch = content.chapters.find((c) => c.id === id) ?? content.chapters[0];
    stopAudio();
    setTalk(null);
    setChapterId(ch.id);
    setSceneId(ch.start);
    setLineIndex(0);
    setPath([ch.start]);
    setAsked([]);
    setPhase('stage');
  };
  const restart = () => startChapter(chapter.id);
  const nextChapter = chapter.next ? content.chapters.find((c) => c.id === chapter.next) : undefined;

  // 键盘：空格/→ 继续，Esc 关闭来源
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawer(false);
      if ((e.key === ' ' || e.key === 'ArrowRight') && phase === 'stage') {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, phase]);

  // 本场景用到的来源（台词 + 追问）
  const sceneSources = useMemo(() => {
    const ids = new Set<string>();
    for (const l of scene.lines) l.sources?.forEach((s) => ids.add(s));
    for (const f of scene.followups) f.a.sources?.forEach((s) => ids.add(s));
    return [...ids];
  }, [scene]);

  const currentLine = talk?.line;
  const kind = currentLine ? content.kinds[currentLine.kind as KindId] : undefined;
  const petPose = phase === 'stage' && currentLine?.pose && talk?.state === 'speaking' ? currentLine.pose : atChoices ? 'wander' : 'idle';
  const showStageUi = phase === 'stage';
  const detail = phase === 'stage' && currentLine?.detail;
  const transitionChoice = pending;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">看山奇旅</span>
          <span className="brand-sep">/</span>
          <span>{chapter.city}</span>
          <span className="brand-sep">/</span>
          <strong>{chapter.title}</strong>
        </div>
        <ol className="trail" aria-label="已走过的站">
          {path.map((id, i) => (
            <li key={`${id}-${i}`} className={i === path.length - 1 ? 'here' : ''}>
              {content.scenes[id].name}
            </li>
          ))}
        </ol>
        <div className="tools">
          <button className={`tool ${auto ? 'on' : ''}`} onClick={() => setAuto((a) => !a)} title="一句说完自动接下一句">
            自动播放 {auto ? '开' : '关'}
          </button>
          <button className={`tool ${muted ? '' : 'on'}`} onClick={() => setMuted((m) => !m)} title="静音时仍按时间轴显示字幕">
            {muted ? '已静音' : '配音 开'}
          </button>
          <button className={`tool ${drawer ? 'on' : ''}`} onClick={() => setDrawer((d) => !d)}>
            来源 · {sceneSources.length}
          </button>
        </div>
      </header>

      <main className="viewport">
        <div className="stage" data-phase={phase}>
          {/* L0 静景：与过场视频同一取景（cover + objectPosition） */}
          <img className="bg" src={`/bg/${scene.image}`} style={{objectPosition: scene.objectPosition}} alt={`${scene.name}（动漫化场景）`} />
          {/* L2 局部动景：光斑缓慢流动，不改变取景 */}
          <div className="ambient" aria-hidden />

          {/* L5 过场视频：每个可选去向预加载一段 */}
          {scene.choices.map((c) => (
            <video
              key={c.transition}
              ref={(el) => {
                videoRefs.current[c.transition] = el;
              }}
              className={`transition-video ${phase === 'transition' && transitionChoice?.transition === c.transition && !videoFailed ? 'playing' : ''}`}
              src={`/transitions/${c.transition}.mp4`}
              preload="auto"
              muted
              playsInline
              onEnded={() => arrive(c)}
              onError={() => {
                if (phase === 'transition' && transitionChoice?.transition === c.transition) {
                  setVideoFailed(true);
                  window.setTimeout(() => arrive(c), 600);
                }
              }}
            />
          ))}
          {phase === 'transition' && videoFailed && transitionChoice ? (
            <img className="bg fallback-in" src={`/bg/${content.scenes[transitionChoice.to].image}`} style={{objectPosition: content.scenes[transitionChoice.to].objectPosition}} alt="" />
          ) : null}
          {phase === 'transition' && !videoFailed && transitionChoice ? (
            <button className="skip" onClick={() => arrive(transitionChoice)}>
              跳过过场 ›
            </button>
          ) : null}

          {/* 场景名牌 */}
          {showStageUi ? (
            <div className="place-tag" key={sceneId}>
              <span className="place-index">第 {path.length} 站</span>
              <span className="place-name">{scene.name}</span>
            </div>
          ) : null}

          {/* 细节卡（画中画） */}
          {detail ? (
            <figure className={`detail-card side-${scene.pet === 'right' ? 'left' : 'right'}`} key={currentLine!.id}>
              <img src={`/bg/${detail.image}`} alt={detail.caption} />
              <figcaption>{detail.caption}</figcaption>
            </figure>
          ) : null}

          {/* L3 刘看山：独立角色层，不烘焙进背景和视频 */}
          {phase === 'stage' || phase === 'leaving' || phase === 'ending' ? (
            <div className={`pet side-${scene.pet} ${talk?.state === 'speaking' ? 'talking' : ''} ${phase === 'leaving' ? 'exit' : ''}`} key={`pet-${sceneId}`}>
              <img src={PET_GIF[petPose] ?? PET_GIF.idle} alt="刘看山" draggable={false} />
            </div>
          ) : null}

          {/* L4 讲解气泡 */}
          {showStageUi && talk ? (
            <div className={`bubble side-${scene.pet}`} role="status" aria-live="polite">
              <div className="bubble-head">
                <span className="speaker">刘看山</span>
                {kind ? <span className={`kind tone-${kind.tone}`}>{kind.label}</span> : null}
                {currentLine?.sources?.length ? (
                  <button className="src-chip" onClick={() => setDrawer(true)}>
                    {currentLine.sources.map((s) => content.sources[s].publisher.replace(/（.*）/, '')).join(' · ')} ↗
                  </button>
                ) : null}
              </div>
              <p className="bubble-text">
                {shown}
                {talk.state === 'speaking' ? <span className="caret" /> : null}
              </p>
              <div className="bubble-foot">
                {talk.state === 'speaking' ? (
                  <button className="link" onClick={next}>
                    跳过这句
                  </button>
                ) : talk.isFollowup ? (
                  <button className="link" onClick={() => setTalk(null)}>
                    好的 ›
                  </button>
                ) : !linesDone && !auto ? (
                  <button className="link strong" onClick={next}>
                    继续 ›
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* 选择与追问 */}
          {atChoices && scene.choices.length ? (
            <div className={`choices side-${scene.pet}`}>
              {scene.followups.length ? (
                <div className="ask-row">
                  <span className="ask-label">问问看山</span>
                  {scene.followups.map((f) => (
                    <button key={f.q} className={`ask ${asked.includes(f.q) ? 'asked' : ''}`} onClick={() => ask(f.q, f.a)}>
                      {f.q}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="go-row">
                {scene.choices.map((c, i) => (
                  <button key={c.to} className="go" onClick={() => go(c)}>
                    <img src={`/bg/${content.scenes[c.to].image}`} style={{objectPosition: content.scenes[c.to].objectPosition}} alt="" />
                    <span className="go-text">
                      <span className="go-key">{scene.choices.length > 1 ? (i === 0 ? 'A' : 'B') : '下一站'}</span>
                      {c.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* 开场 */}
          {phase === 'intro' ? (
            <div className="intro">
              <div className="intro-card">
                <div className="intro-kicker">看山奇旅 · 南京篇</div>
                <h1>跟刘看山逛南京</h1>
                <p className="intro-q">选一章出发：</p>
                <div className="chapter-list">
                  {content.chapters.map((ch) => (
                    <button key={ch.id} className="chapter-card" onClick={() => startChapter(ch.id)}>
                      <img src={`/bg/${content.scenes[ch.start].image}`} style={{objectPosition: content.scenes[ch.start].objectPosition}} alt="" />
                      <span className="chapter-text">
                        <span className="chapter-kicker">{ch.kicker.split(' · ').pop()}</span>
                        <strong>{ch.title}</strong>
                        <span className="chapter-q">{ch.question}</span>
                      </span>
                    </button>
                  ))}
                </div>
                <p className="intro-note">
                  Demo 说明：场景为基于参考照片的 AI 动漫化画面；过场由 Remotion 生成；配音为 Edge 在线语音。每句讲解都标了资料类型，没核实的信息看山会直接说。
                </p>
              </div>
              <img className="intro-pet" src="/pet/greet.gif" alt="刘看山打招呼" />
            </div>
          ) : null}

          {/* 结尾明信片 */}
          {phase === 'ending' ? (
            <div className="ending">
              <div className="postcard">
                <img src={`/bg/${chapter.postcard.image}`} alt={chapter.title} />
                <div className="postcard-body">
                  <div className="postcard-kicker">看山奇旅明信片 · {chapter.city}</div>
                  <h2>{chapter.title}</h2>
                  <p className="postcard-route">{path.map((id) => content.scenes[id].name).join('  →  ')}</p>
                  <p className="postcard-msg">{chapter.postcard.msg}</p>
                  <div className="postcard-actions">
                    {nextChapter ? (
                      <button className="primary" onClick={() => startChapter(nextChapter.id)}>
                        下一章：{nextChapter.title}
                      </button>
                    ) : null}
                    <button className={nextChapter ? 'ghost' : 'primary'} onClick={restart}>
                      换条路再走一次
                    </button>
                    {scene.followups.map((f) => (
                      <button key={f.q} className="ghost" onClick={() => ask(f.q, f.a)}>
                        问看山：{f.q}
                      </button>
                    ))}
                  </div>
                  {talk?.isFollowup ? (
                    <div className="postcard-answer">
                      {kind ? <span className={`kind tone-${kind.tone}`}>{kind.label}</span> : null}
                      <p>
                        {shown}
                        {talk.state === 'speaking' ? <span className="caret" /> : null}
                      </p>
                    </div>
                  ) : null}
                  <p className="postcard-next">
                    {nextChapter ? '南京篇共 6 章，其余章节制作中' : '南京篇其余四章（明孝陵、牛首山、美龄宫、鸡鸣寺—玄武湖）制作中'}{' '}
                    <button className="link" onClick={() => setPhase('intro')}>
                      返回章节选择
                    </button>
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </main>

      {/* 来源抽屉 */}
      <aside className={`drawer ${drawer ? 'open' : ''}`} aria-hidden={!drawer}>
        <div className="drawer-head">
          <h3>{scene.name} · 来源</h3>
          <button className="link" onClick={() => setDrawer(false)}>
            关闭
          </button>
        </div>
        <ul className="src-list">
          {sceneSources.map((id) => {
            const s = content.sources[id];
            const k = content.kinds[s.type as KindId];
            const active = currentLine?.sources?.includes(id);
            return (
              <li key={id} className={active ? 'active' : ''}>
                <div className="src-top">
                  <span className={`kind tone-${k.tone}`}>{k.label}</span>
                  <span className="src-date">{s.date}</span>
                </div>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
                <div className="src-pub">{s.publisher}</div>
                <blockquote>{s.quote}</blockquote>
              </li>
            );
          })}
          {!sceneSources.length ? <li className="empty">这一站只有看山的串场，没有事实性断言。</li> : null}
        </ul>
        <div className="zhihu-card">
          <div className="zhihu-head">
            <span className="zhihu-logo">知乎</span> 网友怎么说
            <span className="kind tone-red">待接入</span>
          </div>
          <p>{chapter.zhihu.note}</p>
          <ul>
            {chapter.zhihu.links.map((l) => (
              <li key={l.url}>
                <a href={l.url} target="_blank" rel="noreferrer">
                  {l.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
        <p className="drawer-legend">
          标签含义：<b>官方资料</b>来自园方；<b>媒体报道</b>注明日期；<b>第三方攻略</b>未经园方核实；<b>物种常识</b>是通用知识；<b>看山串场</b>是角色表达，不是事实。
        </p>
      </aside>
    </div>
  );
}
