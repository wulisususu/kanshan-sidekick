/**
 * Main ↔ Renderer 的唯一通信契约。Preload 只按本文件暴露具名方法，
 * 不暴露 ipcRenderer 本身，也不提供任意通道调用（执行计划 F1-7）。
 */
import type { ApiResult, BriefData, DecisionPlan, DecisionRequest, GamePack, PlanRequest, UsageData, AskRequest, ZhihuAccountData, ZhihuBindStart, ZhihuFavItemsData, ZhihuFavlistsData } from './api/types';
import type { TaskView } from './task/model';
import type { AnimationMode, Bubble, PanelRoute, ServiceStatus } from './pet/animation';
import type { Outfit } from './pet/outfit';
import type { KanshanMemory, MemoryDraft, MemoryResult } from './memory';
import type { PreparedText } from './text/limit';
import type { Rect, Size } from './geometry/panel';
import type { HeartStoriesResult, IslandLamp } from '../../../xieyao-stage/src/heart/logic';
import { DEFAULT_COMPANION, type CompanionNudge, type CompanionPrefs, type DiscoverMode, type DiscoverResult, type DiscoverSeed, type FavItemsResult, type FavlistsResult, type FavOverview, type LocalAddResult, type LocalFavDraft, type NudgeFeedback, type PersonalKeyStatus, type RecallCard, type TriggerResult, type UnifiedFavItem } from './companion/types';
import type { FavChatContext } from './companion/chat';

export type ApiMode = 'mock' | 'http';

/** 界面主题（DESIGN_SPEC v1.1 §2.6）：default = 白纸墨点；winter = 「初雪」季节皮肤。 */
export type ThemeMode = 'default' | 'winter';

export interface Prefs {
  alwaysOnTop: boolean;
  launchAtLogin: boolean;
  animation: AnimationMode;
  theme: ThemeMode;
  /** 桌宠套装：经典（官方素材）或极光（验收中）。选中的套装缺素材时退回经典。 */
  outfit: Outfit;
  wander: boolean;
  reminderBubbles: boolean;
  quickAskShortcut: string | null;
  selectionShortcutEnabled: boolean;
  selectionShortcut: string;
  /** 旧版偏好字段，保留以读取已有配置。 */
  demoMode: boolean;
  /** 已废弃：默认 true，普通用户下载即直连真实服务；不再影响生效模式，保留字段只为兼容旧的偏好文件。 */
  useRealService: boolean;
  topics: { followed: string[]; customKeywords: string[] };
  petPosition: { displayId: number; rx: number; ry: number } | null;
  panelSize: Size | null;
  playedQuestionIds: string[];
  highVoteBest: { bestStreak: number; answered: number; correct: number };
  /** 高赞猜猜猜“我更认同”：题目 id → A / B。只存本机，不上传；最多保留最近 500 题。 */
  highVoteLeans: Record<string, 'A' | 'B'>;
  juggleBest: number;
  /** 「谢邀·入戏」运动公园：点球大战最佳（5 球进几个）、红土篮球一局最高分（轻松换点 / 一命挑战各记一份）。 */
  penaltyBest: number;
  hoopBest: number;
  hoopOneBest: number;
  laterCards: { title: string; url: string; savedAt: string }[];
  briefSeenAt: string | null;
  /** 首次使用向导完成（做出任意选择）的时间；null = 还没引导过，下次启动继续弹。 */
  onboardedAt: string | null;
  /** 看山报“全部”的排序：interest = 按本机关注的主题 / 关键词排序；original = 热榜原顺序。 */
  briefOrder: 'interest' | 'original';
  /** 「谢邀·入戏」水彩小岛窗口上次的位置与大小（小窗状态；展开大窗时不覆盖）。只由主进程写入。 */
  stageBounds: Rect | null;
  /** 「谢邀·入戏」岛的记忆灯：最近 7 晚 { day: 'YYYY-MM-DD', weather }，同一天只更新颜色。只有日期和天气，不做天数统计。 */
  islandLamps: IslandLamp[];
  /** 桌宠晚间请帖：今天已经递过（或婉拒过）的本地日期；每天最多一次。 */
  lastInviteDay: string | null;
  /** 主动式收藏夹陪伴：每日上限、勿扰、空闲门槛、监控与推荐偏好、关注收藏夹与兴趣词。 */
  companion: CompanionPrefs;
}

export const DEFAULT_PREFS: Prefs = {
  alwaysOnTop: true,
  launchAtLogin: false,
  animation: 'normal',
  theme: 'winter',
  outfit: 'classic',
  wander: true,
  reminderBubbles: true,
  quickAskShortcut: 'CommandOrControl+Shift+K',
  selectionShortcutEnabled: false,
  selectionShortcut: 'CommandOrControl+Shift+J',
  demoMode: false,
  useRealService: true,
  topics: { followed: [], customKeywords: [] },
  petPosition: null,
  panelSize: null,
  playedQuestionIds: [],
  highVoteBest: { bestStreak: 0, answered: 0, correct: 0 },
  highVoteLeans: {},
  juggleBest: 0,
  penaltyBest: 0,
  hoopBest: 0,
  hoopOneBest: 0,
  laterCards: [],
  briefSeenAt: null,
  onboardedAt: null,
  briefOrder: 'interest',
  stageBounds: null,
  islandLamps: [],
  lastInviteDay: null,
  companion: DEFAULT_COMPANION,
};

export type PrefsPatch = Partial<Omit<Prefs, 'petPosition' | 'stageBounds'>>;
export type PrefsResult = { ok: true; prefs: Prefs } | { ok: false; prefs: Prefs; message: string };

export interface AppInfo {
  version: string;
  platform: string;
  /** 当前客户端使用的服务协议。 */
  apiMode: ApiMode;
  /** 生效的服务地址（内置默认或环境变量覆盖，不再为 null）。 */
  apiBase: string | null;
  /** 应用内可否切换服务模式。 */
  serviceForced: boolean;
  /** 选中套装（缺素材时为退回后的套装）6 个动作齐全。 */
  assetsAvailable: boolean;
  /** 6 个动作齐全、可以选用的套装。 */
  outfits: Outfit[];
  /** 体验码来源：env = 环境变量；saved = 加密保存；session = 只在本次运行；none = 未填写。 */
  accessCode: 'env' | 'saved' | 'session' | 'none';
  safeStorageAvailable: boolean;
  /** 划词需要的模拟复制能力是否可用（INTERACTION_MAP 7.1）。 */
  selectionCopySupported: boolean;
  isDev: boolean;
}

/** 首次使用向导的服务探测结果：只报可达性与延迟，不带任何凭证。 */
export interface ServiceProbe {
  reachable: boolean;
  latencyMs: number | null;
  /** 探测失败时的具体原因（网络断开 / 超时等），供引导展示。 */
  reason: 'network' | 'timeout' | 'server' | null;
}

/** 真实服务会话领取校验：健康接口可达还不够，必须拿到带体验码的会话。 */
export interface SessionProbe {
  ok: boolean;
  latencyMs: number | null;
  reason: 'network' | 'timeout' | 'server' | 'access-code' | 'quota' | null;
  message?: string;
}

export interface PetLayout {
  width: number;
  height: number;
  /** 角色 160×160 方框在窗口内的左上角。 */
  petX: number;
  petY: number;
  /** 菜单 / 预览卡展开的方向。 */
  side: 'left' | 'right';
  expanded: boolean;
  /** 靠近工作区顶部时气泡放到角色下方。 */
  bubbleBelow: boolean;
}

export interface PanelOpenRequest {
  route: PanelRoute;
  /** 拖放 / 划词确认后带入，不自动提交（A3）。 */
  prefill?: PreparedText;
  /** 随手问进入意图：新话题不继承旧会话；继续当前会话；恢复显式指定的会话。 */
  qaIntent?: 'new-topic' | 'follow-up-current' | 'resume-conversation';
  /** resume-conversation 时显式指定的会话。 */
  conversationId?: string;
  taskId?: string;
  memoryId?: string;
  /** 从看山报或高赞题带入决策台。 */
  handoff?: { question: string; sourceContext: 'hot-topic' | 'high-vote'; questionId: string | null; url: string | null };
  /** 从桌宠主动气泡「聊聊这个」进入随手问：主进程按 id 取回这次推荐的上下文（种子收藏 + 找到的延伸回答）。 */
  nudgeId?: string;
  /** 只由主进程填写：面板刚出现时桌宠在面板的哪一侧，页面从这一侧“长出来”。渲染进程发来的值会被校验丢弃。 */
  enterFrom?: 'left' | 'right';
}

export type PetEvent =
  | { type: 'bubble'; bubble: Bubble }
  | { type: 'bubble-clear'; id: string }
  | { type: 'selection-preview'; text: PreparedText }
  | { type: 'selection-failed'; reason: 'empty' | 'unsupported' | 'permission' }
  | { type: 'game'; active: boolean }
  | { type: 'panel'; open: boolean }
  | { type: 'open-menu' }
  | { type: 'celebrate' }
  | { type: 'greet' }
  | { type: 'memory-due'; memory: KanshanMemory }
  /** 「谢邀，今晚岛上有戏，来吗？」晚间请帖（每天最多一次；设置页可手动递一张） */
  | { type: 'invite' }
  /** 主动式收藏陪伴：闲时基于收藏冒出的一句朋友口吻气泡（信息级，不压过警告 / 进度 / 记忆回访 / 请帖）。 */
  | { type: 'companion-nudge'; nudge: CompanionNudge };

/**
 * 桌宠窗口坐标系里的光标位置。inside=false 表示光标离开了桌宠窗口。
 * reset=true：颠球结束等场景下主进程已把窗口重置为鼠标穿透，渲染进程据此同步自己的状态再重新判断热区。
 */
export type PetPointer = { inside: true; x: number; y: number; reset?: boolean } | { inside: false; reset?: boolean };

export interface JuggleResult {
  best: number;
  combo: number;
  drops: number;
}

/** 水彩小岛窗口状态（推给小岛页面，切换右上角按钮的文字）。 */
export interface StageState {
  expanded: boolean;
  /** 窗口是否在屏幕上（最小化 / 隐藏时为 false：小岛据此淡出静音，恢复后淡回）。 */
  visible: boolean;
}

export interface LaterCard {
  title: string;
  url: string;
}

export interface DesktopBridge {
  /** 未提交输入的本地草稿（加密存本机，30 天过期；发送或放弃由页面主动清除）。 */
  drafts: {
    get(key: string): Promise<string | null>;
    set(key: string, content: string): void;
    clear(key: string): void;
    clearAll(): Promise<number>;
  };
  app: {
    info(): Promise<AppInfo>;
    quit(): Promise<void>;
    openExternal(url: string): Promise<boolean>;
    /** 探测生效服务地址的可达性（首次使用向导用，不带凭证）。 */
    probeService(): Promise<ServiceProbe>;
    /** 用当前体验码领取一次会话，确认真实服务可用（不切换当前客户端会话）。 */
    probeSession(): Promise<SessionProbe>;
    /** 填写 / 清除体验码（null = 清除）。体验码只在主进程，渲染进程读不回原文。 */
    setAccessCode(code: string | null): Promise<{ ok: boolean; message?: string }>;
  };
  prefs: {
    get(): Promise<Prefs>;
    set(patch: PrefsPatch): Promise<PrefsResult>;
    onChange(cb: (prefs: Prefs) => void): () => void;
    resetPetPosition(): Promise<void>;
  };
  api: {
    brief(limit?: number): Promise<ApiResult<BriefData>>;
    highVotePack(limit?: number): Promise<ApiResult<GamePack>>;
    usage(): Promise<ApiResult<UsageData>>;
    plan(req: PlanRequest): Promise<ApiResult<DecisionPlan>>;
    /** 知乎账号绑定状态（token 只在服务端）。 */
    zhihuAccount(): Promise<ApiResult<ZhihuAccountData>>;
    /** 发起绑定：主进程校验入口地址后用系统浏览器打开；opened=false 表示没能打开。 */
    zhihuBind(): Promise<ApiResult<ZhihuBindStart & { opened: boolean }>>;
    zhihuConfirm(attemptId: string, accept: boolean): Promise<ApiResult<ZhihuAccountData>>;
    zhihuUnbind(): Promise<ApiResult<ZhihuAccountData>>;
    zhihuFavlists(): Promise<ApiResult<ZhihuFavlistsData>>;
    zhihuFavlistItems(favlistId: string, offset: string | null): Promise<ApiResult<ZhihuFavItemsData>>;
    zhihuRecent(): Promise<ApiResult<ZhihuFavItemsData>>;
  };
  tasks: {
    ask(req: AskRequest): Promise<ApiResult<TaskView>>;
    decide(req: DecisionRequest): Promise<ApiResult<TaskView>>;
    deepen(taskId: string): Promise<ApiResult<TaskView>>;
    /** 仅在用户点击“取消分析 / 停止生成”时调用。 */
    cancel(taskId: string): Promise<ApiResult<TaskView>>;
    list(): Promise<TaskView[]>;
    resync(taskId: string): Promise<void>;
    /** 清除跨重启恢复用的本机记录（加密保存的会话凭证与进行中任务），不影响服务端任务。 */
    forgetLocal(): Promise<void>;
    onUpdate(cb: (view: TaskView) => void): () => void;
  };
  /** 随手问会话历史（本机加密；删除整段会话）。 */
  qaHistory: {
    remove(conversationId: string): Promise<number>;
    clearAll(): Promise<number>;
  };
  service: {
    status(): Promise<ServiceStatus>;
    onStatus(cb: (s: ServiceStatus) => void): () => void;
  };
  pet: {
    layout(): Promise<PetLayout>;
    onLayout(cb: (l: PetLayout) => void): () => void;
    setIgnoreMouse(ignore: boolean): void;
    setExpanded(expanded: boolean): Promise<PetLayout>;
    /** 菜单 / 预览卡打开时临时可聚焦（INTERACTION_MAP 5.1）。 */
    setFocusable(focusable: boolean): Promise<void>;
    dragBy(dx: number, dy: number): void;
    dragEnd(): void;
    openPanel(req: PanelOpenRequest): Promise<void>;
    togglePanel(): Promise<boolean>;
    /** 菜单打开时预先在后台创建面板窗口（不显示），选中菜单项后立即出现；没选就自动销毁。 */
    prewarmPanel(): void;
    contextMenu(): void;
    onEvent(cb: (e: PetEvent) => void): () => void;
    /** 主进程按光标位置推送的指针状态（不依赖系统转发的鼠标移动，见 main/pet-pointer.ts）。 */
    onPointer(cb: (p: PetPointer) => void): () => void;
    reportVisible(visible: boolean): void;
  };
  panel: {
    onOpen(cb: (req: PanelOpenRequest) => void): () => void;
    ready(): void;
    close(): void;
    returnToMenu(): void;
    startJuggle(): Promise<void>;
  };
  game: {
    setIgnoreMouse(ignore: boolean): void;
    end(result: JuggleResult): void;
    laterCards(): Promise<LaterCard[]>;
    saveLater(card: LaterCard): Promise<void>;
    arena(): Promise<Rect>;
    onPause(cb: () => void): () => void;
  };
  /** 「谢邀·入戏」水彩小岛：独立不透明窗口（V3.0 1.2），从桌宠菜单打开。 */
  stage: {
    /** 打开（已打开则聚焦）。 */
    open(): Promise<void>;
    /** 展开大窗 / 缩回小窗，返回切换后的状态。 */
    toggleSize(): Promise<StageState>;
    state(): Promise<StageState>;
    minimize(): void;
    close(): void;
    onState(cb: (s: StageState) => void): () => void;
    /** 让桌宠递一张今晚的请帖（设置页 / 路演一键触发，不受每天一次的限制）。 */
    invite(): Promise<void>;
  };
  /** 同路人小屋心事剧场在后端检索知乎回答。note 只用于这一次检索。 */
  heart: {
    stories(mood: string, note: string): Promise<HeartStoriesResult>;
  };
  /** 三轨合一收藏：知乎 OAuth / 个人 Access Secret 本机直连 / 看山本地收藏。个人密钥只进不出。 */
  favorites: {
    overview(): Promise<FavOverview>;
    /** 远程近期收藏 + 本地收藏（合并去重）。 */
    recent(): Promise<FavItemsResult>;
    favlists(): Promise<FavlistsResult>;
    favlistItems(favlistId: string, offset: string | null): Promise<FavItemsResult>;
    localList(): Promise<UnifiedFavItem[]>;
    localAdd(draft: LocalFavDraft): Promise<LocalAddResult>;
    /** 按 localId 或规范化链接取消本地收藏。 */
    localRemove(idOrUrl: string): Promise<boolean>;
    /** 本地收藏的去重键（规范化链接 / topic:标题），用于各处「收藏 / 已收藏」状态。 */
    savedKeys(): Promise<string[]>;
    /** 把「稍后看」里的知乎链接迁进本地收藏，返回新增条数。 */
    importLater(): Promise<number>;
    onChanged(cb: () => void): () => void;
    /** 随手问里直接聊收藏：按问题挑至多 5 条相关收藏生成参考（没有收藏时是诚实说明）；放不下返回 null。只在命中「聊收藏」意图时调用。 */
    chatContext(question: string): Promise<FavChatContext | null>;
    /** 清除看山本地收藏和收藏快照（隐私页）。 */
    clearLocal(): Promise<void>;
    personalKeyStatus(): Promise<PersonalKeyStatus>;
    /** 先做一次最小只读验证，通过才加密保存。密钥原文之后不会再回到渲染进程。 */
    savePersonalKey(secret: string): Promise<{ ok: boolean; status: PersonalKeyStatus; message?: string }>;
    clearPersonalKey(): Promise<PersonalKeyStatus>;
  };
  /** 主动陪伴：回忆卡、相似发现、主动冒泡上下文与反馈。 */
  companion: {
    recall(offset: number): Promise<RecallCard[]>;
    discover(seeds: DiscoverSeed[], mode: DiscoverMode): Promise<DiscoverResult>;
    nudge(id: string): Promise<CompanionNudge | null>;
    feedback(id: string, action: NudgeFeedback): Promise<void>;
    /** 跳过时间窗与空闲门控，立刻走一遍真实链路（设置页体验 / 演示）。 */
    triggerNow(): Promise<TriggerResult>;
  };
  memory: {
    list(): Promise<MemoryResult<KanshanMemory[]>>;
    create(draft: MemoryDraft): Promise<MemoryResult<KanshanMemory>>;
    update(id: string, patch: Partial<MemoryDraft> & { status?: KanshanMemory['status'] }): Promise<MemoryResult<KanshanMemory>>;
    remove(id: string): Promise<MemoryResult<true>>;
    clearAll(): Promise<MemoryResult<number>>;
  };
}

/** 主进程注册的 invoke 通道（与 DesktopBridge 方法一一对应）。 */
export const IPC = {
  appInfo: 'app:info',
  appQuit: 'app:quit',
  appOpenExternal: 'app:open-external',
  appProbeService: 'app:probe-service',
  appProbeSession: 'app:probe-session',
  prefsGet: 'prefs:get',
  prefsSet: 'prefs:set',
  prefsChanged: 'prefs:changed',
  prefsResetPet: 'prefs:reset-pet',
  apiBrief: 'api:brief',
  apiPack: 'api:pack',
  apiUsage: 'api:usage',
  apiPlan: 'api:plan',
  appSetAccessCode: 'app:set-access-code',
  apiZhihuAccount: 'api:zhihu-account',
  apiZhihuBind: 'api:zhihu-bind',
  apiZhihuConfirm: 'api:zhihu-confirm',
  apiZhihuUnbind: 'api:zhihu-unbind',
  apiZhihuFavlists: 'api:zhihu-favlists',
  apiZhihuFavlistItems: 'api:zhihu-favlist-items',
  apiZhihuRecent: 'api:zhihu-recent',
  taskAsk: 'task:ask',
  taskDecide: 'task:decide',
  taskDeepen: 'task:deepen',
  taskCancel: 'task:cancel',
  taskList: 'task:list',
  taskResync: 'task:resync',
  taskForgetLocal: 'task:forget-local',
  taskUpdate: 'task:update',
  qaHistoryRemove: 'qa-history:remove',
  qaHistoryClearAll: 'qa-history:clear-all',
  serviceStatus: 'service:status',
  serviceChanged: 'service:changed',
  petLayout: 'pet:layout',
  petLayoutChanged: 'pet:layout-changed',
  petIgnoreMouse: 'pet:ignore-mouse',
  petPointer: 'pet:pointer',
  petPrewarmPanel: 'pet:prewarm-panel',
  petExpand: 'pet:expand',
  petFocusable: 'pet:focusable',
  petDragBy: 'pet:drag-by',
  petDragEnd: 'pet:drag-end',
  petOpenPanel: 'pet:open-panel',
  petTogglePanel: 'pet:toggle-panel',
  petContextMenu: 'pet:context-menu',
  petEvent: 'pet:event',
  petVisible: 'pet:visible',
  panelOpen: 'panel:open',
  panelReady: 'panel:ready',
  panelClose: 'panel:close',
  panelReturnToMenu: 'panel:return-to-menu',
  panelStartJuggle: 'panel:start-juggle',
  gameIgnoreMouse: 'game:ignore-mouse',
  gameEnd: 'game:end',
  gameLaterCards: 'game:later-cards',
  gameSaveLater: 'game:save-later',
  gameArena: 'game:arena',
  gamePause: 'game:pause',
  draftGet: 'draft:get',
  draftSet: 'draft:set',
  draftClear: 'draft:clear',
  draftClearAll: 'draft:clear-all',
  stageOpen: 'stage:open',
  stageToggleSize: 'stage:toggle-size',
  stageState: 'stage:state',
  stageStateChanged: 'stage:state-changed',
  stageMinimize: 'stage:minimize',
  stageClose: 'stage:close',
  stageInvite: 'stage:invite',
  heartStories: 'heart:stories',
  memoryList: 'memory:list',
  memoryCreate: 'memory:create',
  memoryUpdate: 'memory:update',
  memoryRemove: 'memory:remove',
  memoryClear: 'memory:clear',
  favOverview: 'fav:overview',
  favRecent: 'fav:recent',
  favFavlists: 'fav:favlists',
  favFavlistItems: 'fav:favlist-items',
  favLocalList: 'fav:local-list',
  favLocalAdd: 'fav:local-add',
  favLocalRemove: 'fav:local-remove',
  favSavedKeys: 'fav:saved-keys',
  favImportLater: 'fav:import-later',
  favChanged: 'fav:changed',
  favClearLocal: 'fav:clear-local',
  favChatContext: 'fav:chat-context',
  favKeyStatus: 'fav:key-status',
  favKeySave: 'fav:key-save',
  favKeyClear: 'fav:key-clear',
  companionRecall: 'companion:recall',
  companionDiscover: 'companion:discover',
  companionNudge: 'companion:nudge',
  companionFeedback: 'companion:feedback',
  companionTrigger: 'companion:trigger',
} as const;
