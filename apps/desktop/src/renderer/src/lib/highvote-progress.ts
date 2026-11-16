/** 高赞猜猜猜本轮进度（只是本机 localStorage；题包本身已有独立缓存）。 */
import type { GameState } from '../../../shared/game/highVote';

export const HIGHVOTE_PROGRESS_KEY = 'kanshan.highvote.progress';
const VERSION = 1;

export interface HighVoteProgress {
  state: GameState;
  /** 每题对错，按 answered 序号记录进度点。 */
  results: boolean[];
}

function isGameState(v: unknown): v is GameState {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<GameState>;
  if (!Array.isArray(s.queue) || s.queue.length === 0) return false;
  if (!Number.isInteger(s.index) || s.index! < 0 || s.index! > s.queue.length) return false;
  for (const key of ['answered', 'correct', 'streak', 'bestStreak', 'skipped'] as const) {
    if (typeof s[key] !== 'number' || s[key]! < 0) return false;
  }
  if (s.correct! > s.answered!) return false;
  if (s.reveal !== null && (typeof s.reveal !== 'object' || !Array.isArray(s.reveal.options))) return false;
  if (!s.preferences || typeof s.preferences !== 'object') return false;
  return s.queue.every(
    (q) =>
      !!q &&
      typeof q.id === 'string' &&
      typeof q.stem === 'string' &&
      Array.isArray(q.options) &&
      q.options.length === 2 &&
      (q.correctOptionId === 'A' || q.correctOptionId === 'B'),
  );
}

export function readHighVoteProgress(): HighVoteProgress | null {
  try {
    const raw = JSON.parse(localStorage.getItem(HIGHVOTE_PROGRESS_KEY) ?? 'null') as { v?: number; state?: unknown; results?: unknown } | null;
    if (!raw || raw.v !== VERSION || !isGameState(raw.state)) return null;
    const state = raw.state;
    const results = Array.from({ length: state.answered }, (_, i) => (Array.isArray(raw.results) ? raw.results[i] === true : false));
    return { state, results };
  } catch {
    return null;
  }
}

export function saveHighVoteProgress(state: GameState, results: boolean[]): void {
  try {
    const payload = { v: VERSION, state, results: results.slice(0, state.answered), savedAt: new Date().toISOString() };
    localStorage.setItem(HIGHVOTE_PROGRESS_KEY, JSON.stringify(payload));
  } catch {
    /* 本机存储失败不影响当前对局 */
  }
}

export function clearHighVoteProgress(): boolean {
  try {
    localStorage.removeItem(HIGHVOTE_PROGRESS_KEY);
    return true;
  } catch {
    return false;
  }
}