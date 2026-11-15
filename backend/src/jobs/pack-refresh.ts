/**
 * 高赞题包每日刷新（统一调度；题包生成见 features/high-vote-game/builder.ts。规范 API-05 / V1.2 §7.4）。
 * - 与实时问答分开调度：GET /game/high-vote/pack 只读存储，游戏点击绝不触发上游请求；
 * - 最新题包超过刷新间隔（默认 24 小时）或还没有题包时生成一次；同一时间只跑一个生成任务；
 * - 新题包没有任何合格题时**不覆盖**旧题包（旧题包带真实 generatedAt / capturedAt，如实标注为快照）；
 * - 只保留最近若干个题包，避免数据库无限增长。
 */
import type { Clock } from '../core/http.js';
import type { PackStore, StoredPack } from '../features/high-vote-game/store.js';

export interface PackRefreshLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface PackRefreshOptions {
  store: PackStore;
  build: () => Promise<StoredPack>;
  clock: Clock;
  /** 刷新间隔（毫秒）。 */
  intervalMs: number;
  /** 检查是否到期的频率（默认每小时，且不超过刷新间隔）。 */
  checkEveryMs?: number;
  keepPacks?: number;
  log?: PackRefreshLog;
}

export type RefreshOutcome =
  | { status: 'saved'; packId: string; questions: number }
  | { status: 'kept-previous'; questions: 0 }
  | { status: 'skipped'; reason: 'running' | 'not-due' }
  | { status: 'failed' };

export class PackRefreshJob {
  private running: Promise<RefreshOutcome> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;

  constructor(private readonly o: PackRefreshOptions) {}

  /** 是否需要生成：没有题包，或最新题包的生成时间早于刷新间隔。 */
  due(): boolean {
    const latest = this.o.store.latest();
    if (!latest) return true;
    const generated = Date.parse(latest.generatedAt);
    return !Number.isFinite(generated) || this.o.clock.now() - generated >= this.o.intervalMs;
  }

  /** 立即生成一次（force=false 时未到期跳过）。并发调用复用同一次生成。 */
  runOnce(force = false): Promise<RefreshOutcome> {
    if (this.running) return Promise.resolve({ status: 'skipped', reason: 'running' });
    if (!force && !this.due()) return Promise.resolve({ status: 'skipped', reason: 'not-due' });
    this.running = this.generate().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async generate(): Promise<RefreshOutcome> {
    const started = this.o.clock.now();
    try {
      const pack = await this.o.build();
      if (!pack.questions.length) {
        this.o.log?.warn({ ms: this.o.clock.now() - started }, 'high-vote pack has no valid questions; keeping previous pack');
        return { status: 'kept-previous', questions: 0 };
      }
      this.o.store.save(pack);
      this.o.store.prune(this.o.keepPacks ?? 7);
      this.o.log?.info({ packId: pack.packId, questions: pack.questions.length, ms: this.o.clock.now() - started }, 'high-vote pack saved');
      return { status: 'saved', packId: pack.packId, questions: pack.questions.length };
    } catch (err) {
      // 只记录错误类型，不记录消息（可能含上游内容）。
      this.o.log?.warn({ err: err instanceof Error ? err.name : typeof err }, 'high-vote pack build failed');
      return { status: 'failed' };
    }
  }

  start(initialDelayMs = 5_000): void {
    if (this.timer) return;
    const every = Math.min(this.o.checkEveryMs ?? 3600_000, this.o.intervalMs);
    this.first = setTimeout(() => void this.runOnce(), initialDelayMs);
    this.timer = setInterval(() => void this.runOnce(), every);
    this.first.unref();
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    this.first = this.timer = null;
    await this.running?.catch(() => undefined);
  }
}
