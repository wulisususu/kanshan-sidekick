import contentJson from '../content.json';

// ───────── 类型（与 App.tsx 保持一致，F1 只搬状态不改语义） ─────────
export type Phase = 'intro' | 'stage' | 'leaving' | 'transition' | 'ending';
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
  | {type: 'ENDING'};

const resolveChapter = (id: string): ChapterLike =>
  content.chapters.find((c) => c.id === id) ?? content.chapters[0];

const sceneLineCount = (sceneId: string): number => content.scenes[sceneId]?.lines.length ?? 0;

export function createStageState(): StageState {
  const ch = content.chapters[0];
  return {
    phase: 'intro',
    chapterId: ch.id,
    sceneId: ch.start,
    lineIndex: 0,
    path: [ch.start],
    asked: [],
    pending: null,
    videoFailed: false,
  };
}

export function stageReducer(state: StageState, action: StageAction): StageState {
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

    default:
      return state;
  }
}
