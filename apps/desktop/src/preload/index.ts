/**
 * 最小化 contextBridge：只暴露 DesktopBridge 的具名方法，
 * 不暴露 ipcRenderer、不提供任意通道调用、不暴露 Node API（执行计划 F1-6/7）。
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type DesktopBridge } from '../shared/ipc';

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>;

function listen<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const bridge: DesktopBridge = {
  app: {
    info: () => invoke(IPC.appInfo),
    quit: () => invoke(IPC.appQuit),
    openExternal: (url) => invoke(IPC.appOpenExternal, url),
    probeService: () => invoke(IPC.appProbeService),
    probeSession: () => invoke(IPC.appProbeSession),
    setAccessCode: (code) => invoke(IPC.appSetAccessCode, code),
  },
  prefs: {
    get: () => invoke(IPC.prefsGet),
    set: (patch) => invoke(IPC.prefsSet, patch),
    onChange: (cb) => listen(IPC.prefsChanged, cb),
    resetPetPosition: () => invoke(IPC.prefsResetPet),
  },
  api: {
    brief: (limit) => invoke(IPC.apiBrief, limit),
    highVotePack: (limit) => invoke(IPC.apiPack, limit),
    usage: () => invoke(IPC.apiUsage),
    plan: (req) => invoke(IPC.apiPlan, req),
    zhihuAccount: () => invoke(IPC.apiZhihuAccount),
    zhihuBind: () => invoke(IPC.apiZhihuBind),
    zhihuConfirm: (attemptId, accept) => invoke(IPC.apiZhihuConfirm, attemptId, accept),
    zhihuUnbind: () => invoke(IPC.apiZhihuUnbind),
    zhihuFavlists: () => invoke(IPC.apiZhihuFavlists),
    zhihuFavlistItems: (favlistId, offset) => invoke(IPC.apiZhihuFavlistItems, favlistId, offset),
    zhihuRecent: () => invoke(IPC.apiZhihuRecent),
  },
  tasks: {
    ask: (req) => invoke(IPC.taskAsk, req),
    decide: (req) => invoke(IPC.taskDecide, req),
    deepen: (taskId) => invoke(IPC.taskDeepen, taskId),
    cancel: (taskId) => invoke(IPC.taskCancel, taskId),
    list: () => invoke(IPC.taskList),
    resync: (taskId) => invoke(IPC.taskResync, taskId),
    forgetLocal: () => invoke(IPC.taskForgetLocal),
    onUpdate: (cb) => listen(IPC.taskUpdate, cb),
  },
  qaHistory: {
    remove: (conversationId) => invoke(IPC.qaHistoryRemove, conversationId),
    clearAll: () => invoke(IPC.qaHistoryClearAll),
  },
  service: {
    status: () => invoke(IPC.serviceStatus),
    onStatus: (cb) => listen(IPC.serviceChanged, cb),
  },
  pet: {
    layout: () => invoke(IPC.petLayout),
    onLayout: (cb) => listen(IPC.petLayoutChanged, cb),
    setIgnoreMouse: (ignore) => ipcRenderer.send(IPC.petIgnoreMouse, ignore),
    setExpanded: (expanded) => invoke(IPC.petExpand, expanded),
    setFocusable: (focusable) => invoke(IPC.petFocusable, focusable),
    dragBy: (dx, dy) => ipcRenderer.send(IPC.petDragBy, dx, dy),
    dragEnd: () => ipcRenderer.send(IPC.petDragEnd),
    openPanel: (req) => invoke(IPC.petOpenPanel, req),
    togglePanel: () => invoke(IPC.petTogglePanel),
    prewarmPanel: () => ipcRenderer.send(IPC.petPrewarmPanel),
    contextMenu: () => ipcRenderer.send(IPC.petContextMenu),
    onEvent: (cb) => listen(IPC.petEvent, cb),
    onPointer: (cb) => listen(IPC.petPointer, cb),
    reportVisible: (visible) => ipcRenderer.send(IPC.petVisible, visible),
  },
  panel: {
    onOpen: (cb) => listen(IPC.panelOpen, cb),
    ready: () => ipcRenderer.send(IPC.panelReady),
    close: () => ipcRenderer.send(IPC.panelClose),
    returnToMenu: () => ipcRenderer.send(IPC.panelReturnToMenu),
    startJuggle: () => invoke(IPC.panelStartJuggle),
  },
  game: {
    setIgnoreMouse: (ignore) => ipcRenderer.send(IPC.gameIgnoreMouse, ignore),
    end: (result) => ipcRenderer.send(IPC.gameEnd, result),
    laterCards: () => invoke(IPC.gameLaterCards),
    saveLater: (card) => invoke(IPC.gameSaveLater, card),
    arena: () => invoke(IPC.gameArena),
    onPause: (cb) => listen(IPC.gamePause, () => cb()),
  },
  drafts: {
    get: (key) => invoke(IPC.draftGet, key),
    set: (key, content) => ipcRenderer.send(IPC.draftSet, key, content),
    clear: (key) => ipcRenderer.send(IPC.draftClear, key),
    clearAll: () => invoke(IPC.draftClearAll),
  },
  stage: {
    open: () => invoke(IPC.stageOpen),
    toggleSize: () => invoke(IPC.stageToggleSize),
    state: () => invoke(IPC.stageState),
    minimize: () => ipcRenderer.send(IPC.stageMinimize),
    close: () => ipcRenderer.send(IPC.stageClose),
    onState: (cb) => listen(IPC.stageStateChanged, cb),
    invite: () => invoke(IPC.stageInvite),
  },
  heart: {
    stories: (mood, note) => invoke(IPC.heartStories, mood, note),
  },
  favorites: {
    overview: () => invoke(IPC.favOverview),
    recent: () => invoke(IPC.favRecent),
    favlists: () => invoke(IPC.favFavlists),
    favlistItems: (favlistId, offset) => invoke(IPC.favFavlistItems, favlistId, offset),
    localList: () => invoke(IPC.favLocalList),
    localAdd: (draft) => invoke(IPC.favLocalAdd, draft),
    localRemove: (idOrUrl) => invoke(IPC.favLocalRemove, idOrUrl),
    savedKeys: () => invoke(IPC.favSavedKeys),
    importLater: () => invoke(IPC.favImportLater),
    onChanged: (cb) => listen(IPC.favChanged, () => cb()),
    clearLocal: () => invoke(IPC.favClearLocal),
    chatContext: (question) => invoke(IPC.favChatContext, question),
    personalKeyStatus: () => invoke(IPC.favKeyStatus),
    savePersonalKey: (secret) => invoke(IPC.favKeySave, secret),
    clearPersonalKey: () => invoke(IPC.favKeyClear),
  },
  companion: {
    recall: (offset) => invoke(IPC.companionRecall, offset),
    discover: (seeds, mode) => invoke(IPC.companionDiscover, seeds, mode),
    nudge: (id) => invoke(IPC.companionNudge, id),
    feedback: (id, action) => invoke(IPC.companionFeedback, id, action),
    triggerNow: () => invoke(IPC.companionTrigger),
  },
  memory: {
    list: () => invoke(IPC.memoryList),
    create: (draft) => invoke(IPC.memoryCreate, draft),
    update: (id, patch) => invoke(IPC.memoryUpdate, id, patch),
    remove: (id) => invoke(IPC.memoryRemove, id),
    clearAll: () => invoke(IPC.memoryClear),
  },
};

contextBridge.exposeInMainWorld('kanshan', bridge);
