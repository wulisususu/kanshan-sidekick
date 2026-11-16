/**
 * 何时把会话记录写进 SessionStore（计划任务 7；评审回归：“清除恢复记录”后不能被自动保存写回）。
 *
 * - 任务变化时防抖保存，领到新 token 和退出时立即保存。
 * - 用户清除记录（forget）：取消等待中的保存，删掉文件；清除那一刻还在进行的任务继续在本次运行里显示和更新，
 *   但不再写进恢复记录（重启后不会恢复）。之后会话续期也不写 token。
 * - 清除之后用户又发起了新任务：从那时起恢复正常保存（新任务 + 当前 token），因为这是清除之后新产生的记录。
 */
import type { PersistedTask, SessionState, SessionStore } from './session-store';

interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as NodeJS.Timeout),
};

export class SessionRecorder {
  private token: string | null;
  private timer: unknown = null;
  /** 清除时还在进行的任务：本次运行内不再写入恢复记录。 */
  private readonly forgotten = new Set<string>();
  /** 清除之后还没有新任务：什么都不写（包括续期得到的 token）。 */
  private cleared = false;

  constructor(
    private readonly store: Pick<SessionStore, 'save' | 'clear'>,
    initial: SessionState,
    private readonly tasks: () => PersistedTask[],
    private readonly delayMs = 800,
    private readonly timers: Timers = realTimers,
  ) {
    this.token = initial.token;
  }

  /** 领到新会话 token：立即保存（清除之后、还没有新任务时只记在内存里）。 */
  setToken(token: string | null): void {
    this.token = token;
    this.persist(true);
  }

  persist(immediate = false): void {
    this.cancel();
    if (immediate) this.write();
    else this.timer = this.timers.set(() => this.write(), this.delayMs);
  }

  /** 用户清除本地恢复记录。 */
  forget(): void {
    this.cancel();
    for (const t of this.tasks()) this.forgotten.add(t.taskId);
    this.cleared = true;
    this.store.clear();
  }

  private cancel(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  private write(): void {
    this.timer = null;
    const tasks = this.tasks().filter((t) => !this.forgotten.has(t.taskId));
    if (this.cleared) {
      if (!tasks.length) return;
      this.cleared = false;
    }
    this.store.save({ token: this.token, tasks });
  }
}
