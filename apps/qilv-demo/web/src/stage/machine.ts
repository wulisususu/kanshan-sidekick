import contentJson from '../content.json';
import {catalog as defaultCatalog, type Catalog} from '../catalog';

// ───────── 类型（与 App.tsx 保持一致，F1 只搬状态不改语义） ─────────
export type Phase = 'intro' | 'stage' | 'leaving' | 'transition' | 'ending' | 'sandbox' | 'zooming';
export type StageChoice = {label: string; to: string; transition: string};

type ChapterLike = {id: string; start: string};
type SceneLike = {lines: unknown[]; choices: StageChoice[]};

const content = contentJson as unknown as {
  chapters: ChapterLike[];
  scenes: Record<string, SceneLike>;
};

export type StageState = {
  phase: Phase;
  chapterId: string;
  sceneId: string;
  lineIndex: number;
  path: string[];
  asked: string[];
  pending: StageChoice | null;
  videoFailed: boolean;
  /** 从沙盘选中的城市；未从沙盘进入时为 null */
  cityId: string | null;
};

export type StageAction =
  | {type: 'START_CHAPTER'; chapterId: string}
  | {type: 'NEXT_LINE'; from?: number}
  | {type: 'GO'; choice: StageChoice}
  | {type: 'TRANSITION'}
  | {type: 'VIDEO_FAILED'}
  | {type: 'ARRIVE'; choice: StageChoice}
  | {type: 'ASK'; question: string}
  | {type: 'SET_PHASE'; phase: Phase}
  | {type: 'ENDING'}
  | {type: 'OPEN_SANDBOX'}
  | {type: 'ENTER_CITY'; cityId: string}
  | {type: 'ZOOM_DONE'}
  | {type: 'BACK_TO_SANDBOX'};

const resolveChapter = (id: string): ChapterLike =>
  content.chapters.find((c) => c.id === id) ?? content.chapters[0];

const sceneLineCount = (sceneId: string): number => content.scenes[sceneId]?.lines.length ?? 0;

export function createStageState(): StageState {
  const ch = content.chapters[0];
  return {
    // 入口是旅行沙盘：先看见画卷，再走进城市
    phase: 'sandbox',
    chapterId: ch.id,
    sceneId: ch.start,
    lineIndex: 0,
    path: [ch.start],
    asked: [],
    pending: null,
    videoFailed: false,
    cityId: null,
  };
}

/** 城市可否进入来自目录（不写任何城市名）；测试可注入带虚拟城市的目录 */
export const createStageReducer = (cat: Catalog) => (state: StageState, action: StageAction): StageState => reduce(cat, state, action);

export const stageReducer = createStageReducer(defaultCatalog);

function reduce(cat: Catalog, state: StageState, action: StageAction): StageState {
  switch (action.type) {
    case 'START_CHAPTER': {
      const ch = resolveChapter(action.chapterId);
      return {
        ...state,
        phase: 'stage',
        chapterId: ch.id,
        sceneId: ch.start,
        lineIndex: 0,
        path: [ch.start],
        asked: [],
        pending: null,
        videoFailed: false,
      };
    }

    case 'NEXT_LINE': {
      // 只有舞台阶段能推进；连点不会越过本场景台词总数
      if (state.phase !== 'stage') return state;
      // from 是点击发生时看到的行号。同一帧连点会带着同一个 from，
      // 只有第一个与当前行号一致，其余（以及切场后迟到的点击）被丢弃。
      if (action.from !== undefined && action.from !== state.lineIndex) return state;
      const max = sceneLineCount(state.sceneId);
      if (state.lineIndex >= max) return state;
      return {...state, lineIndex: state.lineIndex + 1};
    }

    case 'GO': {
      if (state.phase !== 'stage') return state;
      return {...state, phase: 'leaving', pending: action.choice, videoFailed: false};
    }

    case 'TRANSITION': {
      if (state.phase !== 'leaving') return state;
      return {...state, phase: 'transition'};
    }

    case 'VIDEO_FAILED': {
      // 素材缺失降级：仅在过场途中有意义
      if (state.phase !== 'leaving' && state.phase !== 'transition') return state;
      return {...state, videoFailed: true};
    }

    case 'ARRIVE': {
      // 迟到/过期的回调：pending 已被切章清空，或指向的不是当前待抵达场景 → 忽略
      if (!state.pending || state.pending.to !== action.choice.to) return state;
      return {
        ...state,
        phase: 'stage',
        sceneId: action.choice.to,
        lineIndex: 0,
        path: [...state.path, action.choice.to],
        asked: [],
        pending: null,
      };
    }

    case 'ASK': {
      if (state.asked.includes(action.question)) return state;
      return {...state, asked: [...state.asked, action.question]};
    }

    case 'SET_PHASE': {
      // 直接切阶段（如"重看开场"）。顺手清掉未完成的过场，避免迟到回调把场景带跑。
      return {...state, phase: action.phase, pending: null};
    }

    case 'ENDING': {
      if (state.phase !== 'stage') return state;
      return {...state, phase: 'ending'};
    }

    case 'OPEN_SANDBOX': {
      return {...state, phase: 'sandbox', pending: null};
    }

    case 'ENTER_CITY': {
      // 只有 open 的城市能进。preview（章节制作中）与 coming-soon 一律拒绝，
      // 否则会把 sceneId 切到一个不存在的场景上。
      const city = cat.cityById(action.cityId);
      if (!city || !cat.isPlayable(city.id)) return state;
      // 推进途中忽略重复点击
      if (state.phase === 'zooming') return state;
      // 章节页的面包屑与背景跟着所选城市走：当前章节不属于该城市时，切到该城市第一章的开场。
      // 已属于该城市（比如看到一半回画卷又进来）就保持不动。
      // 在推进开始时就切，推进动画才能展开成这座城市的画面，与章节页背景衔接。
      const owned = cat.chaptersOf(city.id);
      if (!owned.length || owned.includes(state.chapterId)) return {...state, phase: 'zooming', cityId: city.id};
      const ch = resolveChapter(owned[0]);
      return {
        ...state,
        phase: 'zooming',
        cityId: city.id,
        chapterId: ch.id,
        sceneId: ch.start,
        lineIndex: 0,
        path: [ch.start],
        asked: [],
        pending: null,
        videoFailed: false,
      };
    }

    case 'ZOOM_DONE': {
      if (state.phase !== 'zooming') return state;
      return {...state, phase: 'intro'};
    }

    case 'BACK_TO_SANDBOX': {
      // 顺手清掉未完成的过场，避免迟到的 ARRIVE 把人从沙盘拽回舞台
      return {...state, phase: 'sandbox', pending: null};
    }

    default:
      return state;
  }
}
