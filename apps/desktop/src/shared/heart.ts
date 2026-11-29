/**
 * 桌宠 ↔ 小岛的陪伴闭环（V5.0 模块 3）：晚间请帖的频控、心事剧场写给自己的记忆、到期轻回访。
 * 纯函数，主进程和桌宠窗口共用，单测直接测。
 */
import type { HeartNote } from '../../../xieyao-stage/src/host';
import { moodLabel } from '../../../xieyao-stage/src/heart/logic';
import { addDays, localDay, type KanshanMemory, type MemoryDraft } from './memory';

/** 请帖：每天本地时间 19:00 以后 */
export const INVITE_HOUR = 19;

export interface InviteGate {
  now: Date;
  /** 今天已递过 / 婉拒过的日期（prefs.lastInviteDay） */
  lastInviteDay: string | null;
  reminderBubbles: boolean;
  /** 桌宠空闲（面板没开、菜单没展开、不在颠球、桌宠可见） */
  idle: boolean;
  /** 小岛已经开着：不用再请 */
  stageOpen: boolean;
}

/** 该不该自然递出今晚的请帖：19 点以后、今天还没递过、提醒气泡开着、用户没在忙、小岛没开 */
export function inviteDue(g: InviteGate): boolean {
  if (!g.reminderBubbles || !g.idle || g.stageOpen) return false;
  if (g.now.getHours() < INVITE_HOUR) return false;
  return g.lastInviteDay !== localDay(g.now);
}

export const INVITE_TEXT = '谢邀，今晚岛上有戏，来吗？';
export const INVITE_DECLINED_TEXT = '好，岛一直在。';

/** 心事剧场写给自己的记忆：主题前缀用来认出它（到期时换成温和的回访气泡） */
export const HEART_TOPIC_PREFIX = '心事剧场';
export const isHeartMemory = (m: Pick<KanshanMemory, 'topic'>): boolean => m.topic.startsWith(HEART_TOPIC_PREFIX);

/** 一条记忆从哪里来：帮我拿主意（有 sourceTaskId）、同路人小屋（心事剧场写给自己）、或者自己记的。看山记得的列表和详情据此标来源、给回访入口。 */
export type MemoryOrigin = 'decision' | 'heart' | 'manual';
export function memoryOrigin(m: Pick<KanshanMemory, 'topic' | 'sourceTaskId'>): MemoryOrigin {
  if (m.sourceTaskId) return 'decision';
  return isHeartMemory(m) ? 'heart' : 'manual';
}
export const MEMORY_ORIGIN_LABEL: Record<MemoryOrigin, string | null> = { decision: '来自帮我拿主意', heart: '来自同路人小屋', manual: null };

/** 写给自己 → 看山记得：原话原样放进「当时的想法」，不改一个字；过几天问问我写进 revisitAt */
export function heartMemoryDraft(note: HeartNote, today: string): MemoryDraft {
  return {
    topic: `${HEART_TOPIC_PREFIX} · ${moodLabel(note.mood)}的一晚`,
    choice: note.text,
    concerns: note.like ? `那晚更像：${note.like.name}（${note.like.question}）` : '',
    nextStep: '',
    revisitAt: note.revisitDays ? addDays(today, note.revisitDays) : null,
    sourceTaskId: null,
  };
}

export const REVISIT_TEXT = '上次那场雨之后，今天怎么样？';
export type RevisitReply = 'better' | 'same' | 'forget';
/** 三个轻回应怎么落到记忆上：好多了 → 静音归档；还那样 → 再约 3 天；别提了 → 删掉这条（记得你，也尊重你想忘） */
export function revisitPatch(reply: RevisitReply, today: string): { status: 'muted' } | { revisitAt: string } | 'remove' {
  if (reply === 'better') return { status: 'muted' };
  if (reply === 'same') return { revisitAt: addDays(today, 3) };
  return 'remove';
}
export const REVISIT_AFTER: Record<RevisitReply, string> = {
  better: '那就好。这条看山先收起来了。',
  same: '嗯，那三天后再问问你。想去小岛坐坐也行。',
  forget: '好，不提了。这条已经从这台电脑上删掉了。',
};

export { localDay };
