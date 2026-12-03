/**
 * 主动式收藏夹陪伴：三轨收藏统一结构、陪伴偏好、主动冒泡与相似内容发现的共享类型。
 * 主进程、预加载、渲染进程共用；这里只有类型和常量，没有任何副作用。
 */
import type { ZhihuAccountStatus, ZhihuFavItem, ZhihuFavlist } from '../api/types';

/** 收藏来源：oauth = 知乎授权绑定；personal_key = 用户自己的 Access Secret 本机直连；local = 看山本地收藏。 */
export type FavSource = 'oauth' | 'personal_key' | 'local';

/** 三轨统一后的收藏条目（字段沿用 ZhihuFavItem）。本地「主题」收藏没有链接时 url 为空串。 */
export interface UnifiedFavItem extends ZhihuFavItem {
  source: FavSource;
  /** 本地收藏的 id（远程条目同时被收进看山时也会带上，方便就地取消）。 */
  localId?: string;
  /** 收进看山本地收藏的时间。 */
  savedAt?: string;
  note?: string;
  tags?: string[];
}

export interface UnifiedFavlist extends ZhihuFavlist {
  source: FavSource;
}

/** 用户可定制的主动陪伴节奏（Prefs.companion）。 */
export interface CompanionPrefs {
  /** 总开关。 */
  enabled: boolean;
  /** 每天最多主动找你几次。 */
  dailyLimit: 0 | 1 | 2 | 3;
  /** 勿扰开始 / 结束（本地小时 0–23；相等表示不设勿扰）。 */
  quietStartHour: number;
  quietEndHour: number;
  /** 系统空闲满 N 分钟才轻声搭话。 */
  idleMinutes: 1 | 3 | 5 | 10;
  /** 检测收藏评论 / 赞同新动态。 */
  monitorUpdates: boolean;
  /** 基于收藏搜相似 / 延伸知乎好文。 */
  recommendSimilar: boolean;
  /** 让看山常翻翻的收藏夹；空数组 = 近期收藏 + 本地收藏（巡检不遍历收藏夹）。 */
  watchedFavlistIds: string[];
  /** 特别想跟进的兴趣词。 */
  focusKeywords: string[];
}

export const DEFAULT_COMPANION: CompanionPrefs = {
  enabled: true,
  dailyLimit: 2,
  quietStartHour: 23,
  quietEndHour: 8,
  idleMinutes: 3,
  monitorUpdates: true,
  recommendSimilar: true,
  watchedFavlistIds: [],
  focusKeywords: [],
};

export const IDLE_CHOICES = [1, 3, 5, 10] as const;
export const FOCUS_KEYWORDS_MAX = 8;
export const WATCHED_FAVLISTS_MAX = 2;
export const LOCAL_FAVORITES_MAX = 200;

/** 发给相似发现的种子：只有标题、摘要与链接，不含任何凭证。 */
export interface DiscoverSeed {
  title: string;
  summary?: string;
  url: string;
  favlistTitle?: string;
  deltaComments?: number;
}

/** 一条真实的知乎延伸内容（来自知乎搜索，字段缺失保持 null）。 */
export interface DiscoverItem {
  title: string;
  url: string;
  authorName: string | null;
  voteUpCount: number | null;
  excerpt: string | null;
}

export type DiscoverMode = 'proactive' | 'chat-recall';

/** 相似发现结果。via：backend = 看山后端；personal = 个人密钥本机直连；recall = 两条都不通，只做老收藏回顾。 */
export interface DiscoverResult {
  opener: string;
  reason: string;
  suggestedPrompt: string;
  items: DiscoverItem[];
  via: 'backend' | 'personal' | 'recall';
}

/** 一次主动冒泡。 */
export interface CompanionNudge {
  id: string;
  kind: 'similar' | 'update' | 'recall';
  text: string;
  seed: { title: string; url: string; summary: string | null; favlistTitle: string | null; source: FavSource };
  /** 新动态：与看山上次记下的计数相比的真实增量。 */
  delta: { comments: number; likes: number } | null;
  items: DiscoverItem[];
  reason: string;
  suggestedPrompt: string;
  via: DiscoverResult['via'];
  createdAt: number;
}

/** 「随手问」空态里「看山翻了翻你的收藏」的一条引子。 */
export interface RecallCard {
  key: string;
  title: string;
  url: string;
  summary: string | null;
  source: FavSource;
  favlistTitle: string | null;
  /** 有真实的评论 / 赞同增长时带上。 */
  delta: { comments: number; likes: number } | null;
  /** 命中的兴趣词。 */
  keyword: string | null;
  /** 点「聊聊这篇」时预填的开场句。 */
  prompt: string;
}

/** 个人 Access Secret 状态：渲染进程只能拿到这些，拿不到密钥本身。 */
export interface PersonalKeyStatus {
  configured: boolean;
  storage: 'encrypted' | 'session' | 'none';
  maskedHint: string | null;
  verifiedAt: string | null;
  lastError: string | null;
}

export interface FavOverview {
  /** 当前生效的远程知乎源；null = 只用本地收藏。 */
  remote: 'oauth' | 'personal_key' | null;
  oauth: ZhihuAccountStatus | 'disabled' | 'unknown';
  personal: PersonalKeyStatus;
  localCount: number;
  /** 本地收藏能否跨重启保存（系统安全存储可用）。 */
  localPersistent: boolean;
  /** 收藏快照里有多少条（巡检 / 打开收藏页时更新）。 */
  snapshotCount: number;
}

export interface FavError {
  code: string;
  message: string;
}

export interface FavItemsResult {
  items: UnifiedFavItem[];
  remote: FavOverview['remote'];
  remoteError: FavError | null;
  capturedAt: string;
  isEnd: boolean;
  nextOffset: string | null;
  total: number | null;
}

export interface FavlistsResult {
  items: UnifiedFavlist[];
  remote: FavOverview['remote'];
  remoteError: FavError | null;
  capturedAt: string;
}

/** 手动 / 一键收进看山：url 可空（只记一句主题）。 */
export interface LocalFavDraft {
  title: string;
  url: string;
  summary?: string | null;
  authorName?: string | null;
  likeCount?: number | null;
  commentCount?: number | null;
  contentType?: ZhihuFavItem['contentType'];
  note?: string;
  tags?: string[];
}

export type LocalAddResult = { ok: true; item: UnifiedFavItem; persistent: boolean } | { ok: false; message: string };

export type TriggerStatus = 'sent' | 'disabled' | 'no-favorites' | 'busy';
export interface TriggerResult {
  status: TriggerStatus;
  message: string;
}

export type NudgeFeedback = 'chat' | 'later' | 'open' | 'expired';
