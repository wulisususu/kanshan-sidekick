/** 面板窗口的共享状态。任务本体在主进程，这里只是订阅到的快照。 */
import { create } from 'zustand';
import type { AppInfo, Prefs, PrefsPatch } from '../../../shared/ipc';
import { DEFAULT_PREFS } from '../../../shared/ipc';
import type { ServiceStatus } from '../../../shared/pet/animation';
import type { TaskView } from '../../../shared/task/model';
import { bridge } from '../lib/bridge';

interface PanelState {
  info: AppInfo | null;
  /** 重新读取主进程信息（例如体验码变化后）。 */
  refreshInfo: () => Promise<void>;
  prefs: Prefs;
  service: ServiceStatus;
  tasks: Record<string, TaskView>;
  now: number;
  init(): () => void;
  refreshTasks(): Promise<void>;
  setPrefs(patch: PrefsPatch): Promise<string | null>;
}

export const usePanel = create<PanelState>((set) => ({
  info: null,
  refreshInfo: async () => set({ info: await bridge.app.info() }),
  prefs: DEFAULT_PREFS,
  service: 'available',
  tasks: {},
  now: Date.now(),
  async refreshTasks() {
    const list = await bridge.tasks.list();
    set({ tasks: Object.fromEntries(list.map((t) => [t.taskId, t])) });
  },
  init() {
    void bridge.app.info().then((info) => set({ info }));
    void bridge.prefs.get().then((prefs) => set({ prefs }));
    void bridge.service.status().then((service) => set({ service }));
    void bridge.tasks.list().then((list) => set({ tasks: Object.fromEntries(list.map((t) => [t.taskId, t])) }));
    const offs = [
      // 偏好变化也可能影响 AppInfo（useRealService 切换后 apiMode 变了）：一并刷新，全局演示提示条不滞留。
      bridge.prefs.onChange((prefs) => {
        set({ prefs });
        void bridge.app.info().then((info) => set({ info }));
      }),
      bridge.service.onStatus((service) => set({ service })),
      bridge.tasks.onUpdate((v) => set((s) => ({ tasks: { ...s.tasks, [v.taskId]: v } }))),
    ];
    const tick = window.setInterval(() => set({ now: Date.now() }), 1000);
    return () => {
      offs.forEach((o) => o());
      window.clearInterval(tick);
    };
  },
  async setPrefs(patch) {
    const r = await bridge.prefs.set(patch);
    set({ prefs: r.prefs });
    return r.ok ? null : r.message;
  },
}));

export const useTask = (taskId: string | null): TaskView | null => usePanel((s) => (taskId ? s.tasks[taskId] ?? null : null));

/** 最近的某类任务（用于重新打开面板时按 task_id 恢复）。 */
export function latestTask(tasks: Record<string, TaskView>, kind: TaskView['kind']): TaskView | null {
  let best: TaskView | null = null;
  for (const t of Object.values(tasks)) if (t.kind === kind && (!best || t.createdAt > best.createdAt)) best = t;
  return best;
}

export const openUrl = (url: string) => void bridge.app.openExternal(url);
