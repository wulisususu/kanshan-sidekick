/**
 * 何时把会话记录写进 SessionStore（计划任务 7；评审回归：“清除恢复记录”后不能被自动保存写回）。
 *
 * - 任务变化时防抖保存，领到新 token 和退出时立即保存。
 * - 用户清除记录（forget）：取消等待中的保存，删掉文件；清除那一刻还在进行的任务继续在本次运行里显示和更新，
 *   但不再写进恢复记录（重启后不会恢复）。之后会话续期也不写 token。
 * - 清除之后用户又发起了新任务：从那时起恢复正常保存（新任务 + 当前 token），因为这是清除之后新产生的记录。
 * - 清除边界按“请求什么时候发起”算，不按“任务什么时候登记”算（评审回归）：清除前已经提交、清除后服务端才返回
 *   任务编号的任务，以及启动时还在恢复中的任务，都属于清除前的记录。调用方在发请求前取 stamp()，
 *   拿到任务编号后、登记之前调用 adopt(stamp, taskId)。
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
  /** 每清除一次加 1；请求发起时记下，返回时对不上就说明中间清除过。 */
  private generation = 0;
  /** 启动时从记录里读出、交给恢复流程的任务（恢复是异步的，清除时可能还没登记）。 */
  private readonly initialTasks: string[];

  constructor(
    private readonly store: Pick<SessionStore, 'save' | 'clear'>,
    initial: SessionState,
    private readonly tasks: () => PersistedTask[],
    private readonly delayMs = 800,
    private readonly timers: Timers = realTimers,
  ) {
    this.token = initial.token;
    this.initialTasks = initial.tasks.map((t) => t.taskId);
  }

  /** 发起会创建任务的请求前调用。 */
  stamp(): number {
    return this.generation;
  }

  /** 拿到任务编号后、登记任务之前调用：请求发起后清除过，这个任务就属于清除前的记录，不写入。 */
  adopt(stamp: number, taskId: string): void {
    if (stamp !== this.generation) this.forgotten.add(taskId);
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
    for (const id of this.initialTasks) this.forgotten.add(id);
    this.generation++;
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
