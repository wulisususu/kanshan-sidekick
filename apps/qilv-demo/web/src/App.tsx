import {useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent} from 'react';
import contentJson from './content.json';
import audioJson from './audio.json';
import {createStageState, stageReducer, type Phase} from './stage/machine';
import {Sandbox} from './sandbox/Sandbox';
import {catalog} from './catalog';
import {JourneyPanel} from './journey/JourneyPanel';
import {createQilvServices} from './api/services';
import {OFFLINE_NOTICE} from './api/offlineFallback';
import {PetPlaceholder} from './stage/PetPlaceholder';
import {SafeImg, ThumbFallback} from './stage/SafeImg';
import {LiveNarrationPanel} from './stage/LiveNarrationPanel';
import {shouldAdvanceOnClick} from './stage/advance';
import {useNarration} from './stage/useNarration';
import type {RevealTimeline} from './stage/reveal';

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
/** 角色在该场景的落地微调：不写则走 CSS 默认值（YAGNI，只给需要的场景配） */
type PetPlacement = {
  bottom?: string;
  inset?: string;
  width?: string;
  shadowBottom?: string;
  shadowWidth?: string;
  shadowHeight?: string;
  shadowOpacity?: string;
};
type Scene = {
  name: string;
  image: string;
  objectPosition: string;
  pet: string;
  petPlacement?: PetPlacement;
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

type Talk = {line: Line; state: 'speaking' | 'done'; isFollowup: boolean};

const PET_GIF: Record<string, string> = {
  greet: '/pet/greet.gif',
  wander: '/pet/wander.gif',
  idle: '/pet/idle.gif',
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function App() {
  // 舞台状态集中在 stage/machine.ts，这里只做 UI 偏好与播放副作用
  const [stage, dispatch] = useReducer(stageReducer, undefined, createStageState);
  const {phase, chapterId, sceneId, lineIndex, path, asked, pending, videoFailed, cityId} = stage;
  const chapter = content.chapters.find((c) => c.id === chapterId) ?? content.chapters[0];

  const [auto, setAuto] = useState(true);
  const [muted, setMuted] = useState(false);
  const [drawer, setDrawer] = useState(false);
  // pet GIF 全缺时舞台也要有可见的中性角色（D7）
  const [petGifFailed, setPetGifFailed] = useState(false);
  // 背景图缺失时的占位层（F4-3）：换场景必须重置，否则会把失败标记带到下一站
  const [bgFailed, setBgFailed] = useState(false);
  // 明信片配图同样可能缺失，不能留浏览器碎图
  const [postcardFailed, setPostcardFailed] = useState(false);
  useEffect(() => {
    setPostcardFailed(false);
  }, [chapterId]);
  useEffect(() => {
    setBgFailed(false);
  }, [sceneId]);
  // 让每个场景的占位色调略有差别，避免几站看起来一模一样
  const bgSeed = useMemo(
    () => (Array.from(sceneId).reduce((n, ch) => n + ch.charCodeAt(0), 0) % 360).toString(),
    [sceneId],
  );

  const {talk, shown, speak, stopAudio, finishLine, clearTalk, scheduleAuto} = useNarration<Line>({
    muted,
    timeline: audioInfo as unknown as Record<string, RevealTimeline>,
  });

  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});

  const scene = content.scenes[sceneId];
  const linesDone = lineIndex >= scene.lines.length;
  const atChoices = phase === 'stage' && linesDone && (!talk || talk.state === 'done');

  // 进入场景 / 前进一句
  useEffect(() => {
    if (phase !== 'stage') return;
    if (lineIndex < scene.lines.length) speak(scene.lines[lineIndex], false);
    else if (!scene.choices.length) {
      const t = window.setTimeout(() => dispatch({type: 'ENDING'}), 900);
      return () => window.clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, sceneId, lineIndex]);

  // 自动播放：一句说完，停顿一下进入下一句
  useEffect(() => {
    if (!talk || talk.state !== 'done' || talk.isFollowup || !auto || phase !== 'stage') return;
    return scheduleAuto(() => dispatch({type: 'NEXT_LINE'}), 700);
  }, [talk, auto, phase, scheduleAuto]);

  const next = useCallback(() => {
    if (phase !== 'stage' || !talk) return;
    if (talk.state === 'speaking') {
      // 说话中点“跳过”：直接显示完整这句
      finishLine();
      return;
    }
    if (talk.isFollowup) {
      clearTalk();
      return;
    }
    // 带上点击时看到的行号：同一帧连点只有第一下生效，不会跳句
    if (!linesDone) dispatch({type: 'NEXT_LINE', from: lineIndex});
  }, [phase, talk, linesDone, lineIndex, finishLine, clearTalk]);

  // 点画面任意空白处推进台词；按钮 / 链接 / 抽屉 / 选项区不响应
  const onStagePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (shouldAdvanceOnClick(e.target as Element)) next();
    },
    [next],
  );

  const ask = (q: string, a: Line) => {
    dispatch({type: 'ASK', question: q});
    speak(a, true);
  };

  // ───────── 场景切换：A → 过场视频 → B ─────────
  const go = (choice: Choice) => {
    stopAudio();
    clearTalk();
    dispatch({type: 'GO', choice});
    window.setTimeout(() => {
      dispatch({type: 'TRANSITION'});
      const v = videoRefs.current[choice.transition];
      if (prefersReducedMotion() || !v) {
        dispatch({type: 'VIDEO_FAILED'});
        window.setTimeout(() => arrive(choice), 600);
        return;
      }
      v.currentTime = 0;
      v.play().catch(() => {
        dispatch({type: 'VIDEO_FAILED'});
        window.setTimeout(() => arrive(choice), 600);
      });
    }, 380);
  };

  const arrive = useCallback((choice: Choice) => {
    dispatch({type: 'ARRIVE', choice});
  }, []);

  const startChapter = (id: string) => {
    stopAudio();
    clearTalk();
    dispatch({type: 'START_CHAPTER', chapterId: id});
  };
  const setPhase = (p: Phase) => dispatch({type: 'SET_PHASE', phase: p});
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
  // 场景可选微调角色落地位置；未配置的字段交给 CSS 默认值
  const petVars = useMemo(() => {
    const p = scene.petPlacement;
    if (!p) return undefined;
    const vars: Record<string, string> = {};
    if (p.bottom) vars['--pet-bottom'] = p.bottom;
    if (p.inset) vars['--pet-inset'] = p.inset;
    if (p.width) vars['--pet-width'] = p.width;
    if (p.shadowBottom) vars['--pet-shadow-bottom'] = p.shadowBottom;
    if (p.shadowWidth) vars['--pet-shadow-width'] = p.shadowWidth;
    if (p.shadowHeight) vars['--pet-shadow-height'] = p.shadowHeight;
    if (p.shadowOpacity) vars['--pet-shadow-opacity'] = p.shadowOpacity;
    return vars as CSSProperties;
  }, [scene.petPlacement]);
  const showStageUi = phase === 'stage';
  const detail = phase === 'stage' && currentLine?.detail;
  const transitionChoice = pending;

  // ───────── 沙盘：选城市 → 镜头推进 → 章节选择 ─────────
  const enterCity = useCallback((cityId: string) => {
    dispatch({type: 'ENTER_CITY', cityId});
  }, []);

  // 镜头推进结束后进入该城市（reduced-motion 时几乎立即）
  useEffect(() => {
    if (phase !== 'zooming') return;
    const ms = prefersReducedMotion() ? 120 : 760;
    const t = window.setTimeout(() => dispatch({type: 'ZOOM_DONE'}), ms);
    return () => window.clearTimeout(t);
  }, [phase]);

  const zoomCity = useMemo(() => catalog.cityById(cityId) ?? null, [cityId]);
  const inSandbox = phase === 'sandbox' || phase === 'zooming';

  // ───────── 旅程（F6，I1：真实会话 + 独立于面板的旅程控制器）─────────
  const [journeyOpen, setJourneyOpen] = useState(false);
  const offlineEvents = useMemo(
    () => [
      {
        eventId: 'off_1',
        theme: 'scenery' as const,
        narrative: [{text: '骑出城没多久，路边的水杉就黄了一整排。', kind: 'staged' as const, sourceIds: []}],
        options: [
          {optionId: 'stop', label: '停下来拍张照'},
          {optionId: 'go', label: '继续赶路'},
        ],
        sources: [],
      },
      {
        eventId: 'off_2',
        theme: 'people' as const,
        narrative: [{text: '路边摊主问你从哪儿来，要往哪儿去。', kind: 'staged' as const, sourceIds: []}],
        options: [
          {optionId: 'chat', label: '聊两句'},
          {optionId: 'wave', label: '摆摆手继续走'},
        ],
        sources: [],
      },
    ],
    [],
  );
  const services = useMemo(() => createQilvServices({offlineEvents}), [offlineEvents]);
  const serviceMode = useSyncExternalStore(services.session.onChange.bind(services.session), () => services.session.info()?.dataMode ?? null);
  const serviceLabel = serviceMode === 'mock' ? 'Mock 后端（［示意］数据）' : serviceMode === 'live' ? '实时服务（知乎检索）' : undefined;

  // 章节选择页只列当前城市的章节：跨城要回沙盘走，不在这里混着列
  // 城市与章节的归属来自统一目录（按 cityId，不按中文名匹配）
  const introCity = useMemo(() => catalog.cityById(cityId) ?? catalog.cityOfChapter(chapterId) ?? catalog.cities[0], [cityId, chapterId]);
  const introChapters = useMemo(() => {
    const ids = catalog.chaptersOf(introCity.id);
    return ids.map((id) => content.chapters.find((ch) => ch.id === id)).filter((ch): ch is Chapter => !!ch);
  }, [introCity]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">看山奇旅</span>
          {inSandbox ? (
            <>
              <span className="brand-sep">/</span>
              <strong>旅行画卷</strong>
            </>
          ) : (
            <>
              <span className="brand-sep">/</span>
              <button className="brand-back" onClick={() => dispatch({type: 'BACK_TO_SANDBOX'})} title="回到旅行画卷，换个城市">
                <span aria-hidden>‹ </span>旅行画卷
              </button>
              <span className="brand-sep">/</span>
              <span className="brand-city">{phase === 'intro' ? introCity.name : chapter.city}</span>
              <span className="brand-sep">/</span>
              <strong>{phase === 'intro' ? '选择章节' : chapter.title}</strong>
            </>
          )}
        </div>
        <ol className="trail" aria-label="已走过的站">
          {inSandbox || phase === 'intro'
            ? null
            : path.map((id, i) => (
                <li key={`${id}-${i}`} className={i === path.length - 1 ? 'here' : ''}>
                  {content.scenes[id].name}
                </li>
              ))}
        </ol>
        <div className="tools">
          {inSandbox || phase === 'intro' ? null : (
            <>
              <button className={`tool ${auto ? 'on' : ''}`} onClick={() => setAuto((a) => !a)} title="一句说完自动接下一句">
                自动播放 {auto ? '开' : '关'}
              </button>
              <button className={`tool ${muted ? '' : 'on'}`} onClick={() => setMuted((m) => !m)} title="静音时仍按时间轴显示字幕">
                {muted ? '已静音' : '配音 开'}
              </button>
              <button className={`tool ${drawer ? 'on' : ''}`} onClick={() => setDrawer((d) => !d)}>
                来源 · {sceneSources.length}
              </button>
            </>
          )}
        </div>
      </header>

      <main className="viewport">
        {inSandbox ? (
          <div
            className="sandbox-host"
            data-zoom={phase === 'zooming' ? 'in' : undefined}
            style={
              zoomCity
                ? ({'--zoom-x': `${zoomCity.x * 100}%`, '--zoom-y': `${zoomCity.y * 100}%`} as CSSProperties)
                : undefined
            }
          >
            <Sandbox onEnterCity={enterCity} zoomingCityId={phase === 'zooming' ? cityId : null} />
            {/* 推进时从地标处展开这座城市的开场画面，推进结束正好接上章节页的背景 */}
            {phase === 'zooming' ? (
              <SafeImg
                className="zoom-reveal"
                data-testid="zoom-reveal"
                src={`/bg/${scene.image}`}
                style={{objectPosition: scene.objectPosition}}
                alt=""
              />
            ) : null}
            {phase === 'zooming' ? null : journeyOpen ? (
              <JourneyPanel
                controller={services.journey}
                offlineNotice={OFFLINE_NOTICE}
                serviceLabel={serviceLabel}
                onClose={() => setJourneyOpen(false)}
              />
            ) : (
              <>
                <button className="journey-start" onClick={() => setJourneyOpen(true)}>
                  <strong>规划一段旅程</strong>
                  <span className="journey-start-sub">选两座城，看刘看山在路上遇见什么</span>
                </button>
                <div className="sandbox-hint">
                  点亮的地标可以走进去 · 也可以用方向键挑一个
                </div>
              </>
            )}
          </div>
        ) : null}

        <div className="stage" data-phase={phase} data-hidden={inSandbox ? 'true' : undefined} onPointerDown={onStagePointerDown}>
          {/* L0 静景：与过场视频同一取景（cover + objectPosition） */}
          {bgFailed ? (
            <div className="bg-placeholder" data-testid="bg-placeholder" style={{['--bg-seed' as string]: bgSeed}}>
              <span className="bg-ph-sky" aria-hidden />
              <span className="bg-ph-ground" aria-hidden />
              <span className="bg-ph-label">
                <strong>{scene.name}</strong>
                <span>示意图（场景素材待交付）</span>
              </span>
            </div>
          ) : (
            <img
              className="bg"
              src={`/bg/${scene.image}`}
              style={{objectPosition: scene.objectPosition}}
              alt={`${scene.name}（动漫化场景）`}
              onError={() => setBgFailed(true)}
            />
          )}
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
                  dispatch({type: 'VIDEO_FAILED'});
                  window.setTimeout(() => arrive(c), 600);
                }
              }}
            />
          ))}
          {phase === 'transition' && videoFailed && transitionChoice ? (
            <SafeImg className="bg fallback-in" src={`/bg/${content.scenes[transitionChoice.to].image}`} style={{objectPosition: content.scenes[transitionChoice.to].objectPosition}} alt="" />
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
              <SafeImg src={`/bg/${detail.image}`} alt={detail.caption} fallback={<ThumbFallback />} />
              <figcaption>{detail.caption}</figcaption>
            </figure>
          ) : null}

          {/* L3 刘看山：独立角色层，不烘焙进背景和视频 */}
          {phase === 'sandbox' || phase === 'zooming' ? null : phase === 'stage' || phase === 'leaving' || phase === 'ending' ? (
            <div
              className={`pet side-${scene.pet} ${talk?.state === 'speaking' ? 'talking' : ''} ${phase === 'leaving' ? 'exit' : ''}`}
              key={`pet-${sceneId}`}
              style={petVars}
            >
              {petGifFailed ? (
                <PetPlaceholder />
              ) : (
                <img
                  src={PET_GIF[petPose] ?? PET_GIF.idle}
                  alt="刘看山"
                  draggable={false}
                  onError={() => setPetGifFailed(true)}
                />
              )}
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
                  <button className="link" onClick={clearTalk}>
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
                    <SafeImg src={`/bg/${content.scenes[c.to].image}`} style={{objectPosition: content.scenes[c.to].objectPosition}} alt="" fallback={<ThumbFallback />} />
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
                <div className="intro-kicker">看山奇旅 · {introCity.name}篇</div>
                <h1>跟刘看山逛{introCity.name}</h1>
                <p className="intro-q">选一章出发：</p>
                <div className="chapter-list">
                  {introChapters.map((ch) => (
                    <button key={ch.id} className="chapter-card" onClick={() => startChapter(ch.id)}>
                      <SafeImg src={`/bg/${content.scenes[ch.start].image}`} style={{objectPosition: content.scenes[ch.start].objectPosition}} alt="" fallback={<ThumbFallback />} />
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
              <SafeImg className="intro-pet" src="/pet/greet.gif" alt="刘看山打招呼" fallback={<PetPlaceholder className="intro-pet-placeholder" />} />
            </div>
          ) : null}

          {/* 结尾明信片 */}
          {phase === 'ending' ? (
            <div className="ending">
              <div className="postcard">
                {postcardFailed ? (
                  <div className="postcard-img-placeholder" data-testid="postcard-placeholder">
                    <strong>{chapter.title}</strong>
                    <span>示意图（明信片素材待交付）</span>
                  </div>
                ) : (
                  <img src={`/bg/${chapter.postcard.image}`} alt={chapter.title} onError={() => setPostcardFailed(true)} />
                )}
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
                    {chapter.city}篇其余章节制作中{' '}
                    <button className="link" onClick={() => setPhase('intro')}>
                      返回章节选择
                    </button>
                    <button className="link" onClick={() => dispatch({type: 'BACK_TO_SANDBOX'})}>
                      去别的城市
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
        {/* I3-2：实时讲解（文字）。与上方静态脚本的来源、配音分开，互不覆盖 */}
        {inSandbox ? null : (
          <LiveNarrationPanel store={services.narration} sceneId={sceneId} supported={catalog.sceneSupportsLive(sceneId)} serviceLabel={serviceLabel} />
        )}
        <div className="zhihu-card">
          <div className="zhihu-head">
            <span className="zhihu-logo">知乎</span> 网友怎么说
            <span className="kind tone-red">编辑精选</span>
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
