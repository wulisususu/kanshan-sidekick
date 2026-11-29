/**
 * 高赞猜猜猜本地对局（接口规范 API-05；画板 12）。
 * 作答前的视图对象不含 voteUpCount / correctOptionId，组件拿不到也就渲染不进 DOM。
 */
import type { GamePack, GameQuestion, OptionId } from '../api/types';
import { cleanZhihuEmoji } from '../zhihu/emoji';

/**
 * 作答前能给界面的选项：只有昵称和摘录。答主身份简介（authorHeadline）、赞同数、回答日期、原文链接都不在这里——
 * 身份一亮出来（「XX 公司 CEO」「千万粉丝答主」）就等于提示了答案，揭晓后才通过 revealedAuthor() 拿。
 */
export interface HiddenOption {
  optionId: OptionId;
  authorName: string | null;
  excerpt: string;
}

export interface QuestionPrompt {
  id: string;
  stem: string;
  options: [HiddenOption, HiddenOption];
}

export interface Reveal {
  chosen: OptionId;
  correct: OptionId;
  isCorrect: boolean;
  options: GameQuestion['options'];
  capturedAt: string;
}

export function toPrompt(q: GameQuestion): QuestionPrompt {
  const hide = (o: GameQuestion['options'][number]): HiddenOption => ({
    optionId: o.optionId,
    authorName: o.authorName,
    // 知乎方括号表情码换成 Unicode 表情（摘录原样，只换表情）
    excerpt: cleanZhihuEmoji(o.excerpt),
  });
  return { id: q.id, stem: q.stem, options: [hide(q.options[0]), hide(q.options[1])] };
}

/** 揭晓后的「答主身份对照」：只接受 Reveal（作答后才有），作答前拿不到。没有简介 / 日期时对应字段为 null。 */
export function revealedAuthor(r: Reveal, id: OptionId): { headline: string | null; createTime: string | null } {
  const o = r.options.find((x) => x.optionId === id);
  return { headline: o?.authorHeadline?.trim() || null, createTime: o?.createTime ?? null };
}

const SAME_QUESTION = /\/question\/(\d+)\/answer\/(\d+)/;

/** 本地二次校验题目完整性（服务端已过滤，这里防御缺字段的题）。 */
export function isPlayable(q: GameQuestion): boolean {
  if (q.qualityStatus !== 'valid' || q.options?.length !== 2) return false;
  const [a, b] = q.options;
  if (typeof a.voteUpCount !== 'number' || typeof b.voteUpCount !== 'number') return false;
  if (q.correctOptionId !== 'A' && q.correctOptionId !== 'B') return false;
  const ma = SAME_QUESTION.exec(a.sourceUrl);
  const mb = SAME_QUESTION.exec(b.sourceUrl);
  if (!ma || !mb || ma[1] !== mb[1] || ma[2] === mb[2]) return false;
  const hi = Math.max(a.voteUpCount, b.voteUpCount);
  const lo = Math.min(a.voteUpCount, b.voteUpCount);
  if (hi < 20 || hi < lo * 3) return false;
  const expected: OptionId = a.voteUpCount > b.voteUpCount ? 'A' : 'B';
  return expected === q.correctOptionId;
}

export interface GameState {
  packId: string | null;
  capturedAt: string | null;
  queue: GameQuestion[];
  index: number;
  answered: number;
  correct: number;
  streak: number;
  bestStreak: number;
  skipped: number;
  reveal: Reveal | null;
  preferences: Record<string, OptionId>;
}

export function startGame(pack: GamePack, playedIds: ReadonlySet<string>): GameState {
  const valid = pack.questions.filter(isPlayable);
  const fresh = valid.filter((q) => !playedIds.has(q.id));
  const queue = fresh.length > 0 ? fresh : valid;
  return {
    packId: pack.packId,
    capturedAt: pack.capturedAt,
    queue,
    index: 0,
    answered: 0,
    correct: 0,
    streak: 0,
    bestStreak: 0,
    skipped: pack.questions.length - valid.length,
    reveal: null,
    preferences: {},
  };
}

export const currentQuestion = (s: GameState): GameQuestion | null => s.queue[s.index] ?? null;

export function answer(s: GameState, chosen: OptionId): GameState {
  const q = currentQuestion(s);
  if (!q || s.reveal) return s;
  const isCorrect = chosen === q.correctOptionId;
  const streak = isCorrect ? s.streak + 1 : 0;
  return {
    ...s,
    answered: s.answered + 1,
    correct: s.correct + (isCorrect ? 1 : 0),
    streak,
    bestStreak: Math.max(s.bestStreak, streak),
    reveal: { chosen, correct: q.correctOptionId, isCorrect, options: q.options, capturedAt: q.capturedAt },
  };
}

export function next(s: GameState): GameState {
  if (!s.reveal) return s;
  return { ...s, index: s.index + 1, reveal: null };
}

export const isFinished = (s: GameState): boolean => s.index >= s.queue.length;
/** 有已答进度且未结束时才值得“继续上次挑战”。 */
export const isResumable = (s: GameState | null): s is GameState => !!s && s.queue.length > 0 && s.answered > 0 && !isFinished(s);
/** 每 10 题出一次本轮小结。 */
export const shouldSummarize = (s: GameState): boolean => s.reveal === null && s.answered > 0 && s.answered % 10 === 0;

export interface RoundProgress {
  /** 本轮第几题（从 0 开始，指向当前题）。 */
  position: number;
  /** 本轮共几题（最多 10，题包剩得少时按实际剩余）。 */
  total: number;
  /** 本轮已作答几题（含当前已揭晓的题）。 */
  done: number;
  /** 本轮第一题对应的作答序号（answered 计数），用来对照每题对错。 */
  roundStart: number;
}

/** 每 10 题一轮（与 shouldSummarize 一致），用于进度点。 */
export function roundProgress(s: GameState): RoundProgress {
  const doneBefore = s.reveal ? (s.answered - 1) % 10 : s.answered % 10;
  const done = doneBefore + (s.reveal ? 1 : 0);
  const total = Math.min(10, doneBefore + Math.max(0, s.queue.length - s.index));
  return { position: doneBefore, total: Math.max(total, done), done, roundStart: s.answered - done };
}

/** “我更认同”最多保留多少题（按写入先后，超出时丢最早的）。 */
export const LEAN_CAP = 500;

/** 记录某题的“我更认同”（纯函数）：同一题再次选择会移到最后；超过上限丢弃最早的记录。 */
export function recordLean(map: Readonly<Record<string, OptionId>>, questionId: string, lean: OptionId, cap = LEAN_CAP): Record<string, OptionId> {
  const entries = Object.entries(map).filter(([k]) => k !== questionId);
  entries.push([questionId, lean]);
  return Object.fromEntries(entries.slice(-cap));
}

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  /** 事件目标是否是可操作控件（按钮、输入框、单选等）。 */
  onControl?: boolean;
}

/**
 * 高赞页的快捷键（纯函数）：作答前 A / B 作答；揭晓后 Enter / 空格下一题。
 * 不误触：带 Ctrl / ⌘ / Alt 的组合键（如 Ctrl+A 全选）、按住不放的重复键都不处理；
 * 焦点在按钮等控件上时 Enter / 空格交给控件本身（例如在“我更认同 B”上按空格只记录认同，不跳题）。
 */
export function keyAction(e: KeyLike, revealed: boolean): OptionId | 'next' | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return null;
  const k = e.key.toUpperCase();
  if (!revealed) return k === 'A' || k === 'B' ? (k as OptionId) : null;
  if ((e.key === 'Enter' || e.key === ' ') && !e.onControl) return 'next';
  return null;
}
