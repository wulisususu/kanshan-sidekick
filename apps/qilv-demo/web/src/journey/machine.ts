import {showEstimate} from '../api/types';
import type {QilvEventData, QilvJourneyPlanData} from '../api/types';

/**
 * 旅程状态机（F6）。
 *
 * 纯 reducer，不碰网络也不碰 DOM。幂等守卫、迟到回调丢弃、到达后锁事件
 * 这些规则都在这里，界面只负责派发动作和渲染。
 *
 * 路线的几何与绘制属于 F3B（routes.ts / RouteLayer），这里不重复实现。
 */
export type JourneyPhase = 'idle' | 'planning' | 'onRoad' | 'paused' | 'arrived';

export type CompletedEvent = {
  eventId: string;
  /** 刘看山的答复；跳过时为空 */
  reply: string;
  skipped: boolean;
};

export type JourneyState = {
  phase: JourneyPhase;
  origin: string;
  destination: string;
  /** 交通方式原文（≤20 字），按契约原样保留 */
  transportRaw: string;
  journeyId: string | null;
  plan: QilvJourneyPlanData | null;
  /** 当前路段序号，对应契约的 legIndex */
  legIndex: number;
  current: QilvEventData | null;
  completed: CompletedEvent[];
  answeredCount: number;
  skippedCount: number;
  error: string | null;
};

export type JourneyAction =
  | {type: 'PLAN'; origin: string; destination: string; transport: string}
  | {type: 'PLANNED'; plan: QilvJourneyPlanData}
  | {type: 'PLAN_FAILED'; message: string}
  | {type: 'EVENT_ARRIVED'; event: QilvEventData}
  | {type: 'REPLIED'; eventId: string; reply: string; nextLegIndex: number; finished: boolean}
  | {type: 'SKIP'}
  | {type: 'FAST_FORWARD'}
  | {type: 'ARRIVED'; answeredCount: number; skippedCount: number}
  | {type: 'BACK_TO_SANDBOX'}
  | {type: 'RESUME'}
  | {type: 'RESET'};

/** 派生字段：由 phase 与 current 推出，避免存成状态后忘记同步 */
export type JourneyView = JourneyState & {
  /** D6：没有可信估算时界面不得展示任何里程或天数 */
  showEstimate: boolean;
  /** onRoad 且手上没有进行中的事件时才可以请求新事件 */
  canRequestEvent: boolean;
  /** 当前事件含 staged（情境演绎）句子，界面必须明示 */
  needsStagedBadge: boolean;
};

const BASE: JourneyState = {
  phase: 'idle',
  origin: '',
  destination: '',
  transportRaw: '',
  journeyId: null,
  plan: null,
  legIndex: 0,
  current: null,
  completed: [],
  answeredCount: 0,
  skippedCount: 0,
  error: null,
};

const derive = (s: JourneyState): JourneyView => ({
  ...s,
  showEstimate: s.plan ? showEstimate(s.plan) : false,
  canRequestEvent: s.phase === 'onRoad' && s.current === null,
  needsStagedBadge: (s.current?.narrative ?? []).some((n) => n.kind === 'staged'),
});

export function createJourneyState(): JourneyView {
  return derive(BASE);
}

export function journeyReducer(state: JourneyView, action: JourneyAction): JourneyView {
  switch (action.type) {
    case 'PLAN': {
      // 幂等守卫：规划中再次点击一律忽略，避免重复创建任务
      if (state.phase === 'planning') return state;
      return derive({
        ...state,
        phase: 'planning',
        origin: action.origin,
        destination: action.destination,
        transportRaw: action.transport,
        error: null,
      });
    }

    case 'PLANNED': {
      if (state.phase !== 'planning') return state;
      return derive({
        ...state,
        phase: 'onRoad',
        plan: action.plan,
        journeyId: action.plan.journeyId,
        legIndex: 0,
        current: null,
        error: null,
      });
    }

    case 'PLAN_FAILED': {
      if (state.phase !== 'planning') return state;
      // 回到 idle 而不是卡在 planning，用户可以改交通方式重试
      return derive({...state, phase: 'idle', error: action.message});
    }

    case 'EVENT_ARRIVED': {
      // 到达后迟到的事件一律丢弃；手上已有事件时也不覆盖
      if (state.phase !== 'onRoad') return state;
      if (state.current) return state;
      return derive({...state, current: action.event});
    }

    case 'REPLIED': {
      // eventId 不符说明是上一个事件的迟到回调
      if (!state.current || state.current.eventId !== action.eventId) return state;
      return derive({
        ...state,
        phase: action.finished ? 'arrived' : 'onRoad',
        current: null,
        legIndex: action.nextLegIndex,
        answeredCount: state.answeredCount + 1,
        completed: [...state.completed, {eventId: action.eventId, reply: action.reply, skipped: false}],
      });
    }

    case 'SKIP': {
      if (!state.current) return state;
      return derive({
        ...state,
        current: null,
        legIndex: state.legIndex + 1,
        skippedCount: state.skippedCount + 1,
        completed: [...state.completed, {eventId: state.current.eventId, reply: '', skipped: true}],
      });
    }

    case 'FAST_FORWARD': {
      if (state.phase !== 'onRoad') return state;
      return derive({...state, phase: 'arrived', current: null});
    }

    case 'ARRIVED': {
      return derive({
        ...state,
        phase: 'arrived',
        current: null,
        answeredCount: action.answeredCount,
        skippedCount: action.skippedCount,
      });
    }

    case 'BACK_TO_SANDBOX': {
      if (state.phase === 'idle') return state;
      // 已到达就保持 arrived；否则挂起。
      // 清掉进行中的事件，避免迟到回调把旧事件写回来。
      return derive({...state, phase: state.phase === 'arrived' ? 'arrived' : 'paused', current: null});
    }

    case 'RESUME': {
      if (state.phase !== 'paused') return state;
      return derive({...state, phase: 'onRoad'});
    }

    case 'RESET':
      return createJourneyState();

    default:
      return state;
  }
}
