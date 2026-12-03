/**
 * 主动陪伴引擎（主进程，只做 I/O、定时与门控；选材、节奏、差分都在 shared/companion 的纯函数里）。
 *
 * - 挂在主进程既有的 30 秒心跳上，但每 60 秒才看一眼内存里的 nextTriggerAt：没到点直接返回，零 I/O、零网络；
 * - 到点后同时满足门控（开关、勿扰、次数、轻度空闲、界面不忙、无进行中任务、服务在线）才巡检一次（≤3 次请求）并冒泡；
 * - 「现在让看山来找我」跳过时间窗与空闲门控，走同一条真实链路，不占每日次数；
 * - 本地零模型推理；相似内容只在真正要冒泡时按需请求一次。
 * 状态文件 companion-state.json 只有计数和时间；「聊过的收藏」用链接的哈希记录，不在明文里留收藏链接。
 */
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Prefs } from '../../shared/ipc';
import { normalizeFavUrl } from '../../shared/companion/favorites';
import { pickRecallCards, planNudge, templateOpener, templatePrompt, templateReason } from '../../shared/companion/pick';
import { gate, nextTriggerAt, recordFeedback, recordManual, recordSent, refreshPlan, sanitizeState, type CompanionState, type GateReason } from '../../shared/companion/schedule';
import { markNotified, updateCandidates } from '../../shared/companion/snapshot';
import type { CompanionNudge, DiscoverResult, NudgeFeedback, RecallCard, TriggerResult } from '../../shared/companion/types';
import { readJson, writeJson } from '../store/json-file';
import type { FavoritesService } from '../favorites/service';
import type { DiscoverInput } from './discover';

export const CHECK_EVERY_MS = 60_000;
const KEEP_NUDGES = 10;

export interface CompanionEnv {
  busyUi: boolean;
  taskRunning: boolean;
  serviceDown: boolean;
  idleSec: number;
}

export interface CompanionDeps {
  userData: string;
  prefs: () => Prefs;
  favorites: FavoritesService;
  discover: (input: DiscoverInput) => Promise<DiscoverResult>;
  /** 读一次当前环境（powerMonitor 空闲秒数、窗口与任务状态）；只在到点后调用。 */
  env: () => CompanionEnv;
  sendNudge: (n: CompanionNudge) => void;
  now?: () => number;
  rng?: () => number;
}

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 16);

export class CompanionEngine {
  private state: CompanionState;
  private readonly file: string;
  private readonly nudges = new Map<string, CompanionNudge>();
  private nextCheckAt = 0;
  private running: Promise<TriggerResult> | null = null;
  private readonly now: () => number;
  private readonly rng: () => number;
  /** 最近一次门控结果（诊断用）。 */
  lastGate: GateReason | 'ok' | null = null;

  constructor(private readonly d: CompanionDeps) {
    this.now = d.now ?? Date.now;
    this.rng = d.rng ?? Math.random;
    this.file = join(d.userData, 'companion-state.json');
    this.state = sanitizeState(readJson<unknown>(this.file, null));
  }

  private save(): void {
    try {
      writeJson(this.file, this.state);
    } catch {
      /* 写不进去不影响本次运行 */
    }
  }

  /** 心跳：每 60 秒最多看一次；没到点零 I/O。 */
  tick(): void {
    const now = this.now();
    if (now < this.nextCheckAt) return;
    this.nextCheckAt = now + CHECK_EVERY_MS;
    const p = this.d.prefs();
    const planned = refreshPlan(this.state, now, p.companion, this.rng);
    if (planned !== this.state) {
      this.state = planned;
      this.save();
    }
    const due = nextTriggerAt(this.state);
    if (due === null || now < due || !p.companion.enabled || !p.reminderBubbles) return;
    const g = gate({ now, prefs: p.companion, reminderBubbles: p.reminderBubbles, state: this.state, ...this.d.env() });
    this.lastGate = g.ok ? 'ok' : g.reason;
    if (g.ok) void this.run(false);
  }

  /** 设置页「现在让看山主动来找我聊一次」：跳过时间窗与空闲门控，走完整真实链路。 */
  triggerNow(): Promise<TriggerResult> {
    return this.run(true);
  }

  private run(manual: boolean): Promise<TriggerResult> {
    if (this.running) return Promise.resolve({ status: 'busy', message: '看山正在翻收藏，稍等一下' });
    this.running = this.compose(manual).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async compose(manual: boolean): Promise<TriggerResult> {
    const p = this.d.prefs();
    if (!manual && (!p.companion.enabled || !p.reminderBubbles)) return { status: 'disabled', message: '主动陪伴已关闭' };
    await this.d.favorites.patrol(p.companion.watchedFavlistIds).catch(() => null);
    const now = this.now();
    let snapshot = this.d.favorites.snapshot();
    const entries = Object.values(snapshot);
    if (!entries.length) return { status: 'no-favorites', message: '还没有任何收藏，先在随手问的来源卡上点「收藏」，或在「我的收藏」里手动添一条吧' };

    // 「聊过的收藏」只存哈希：还原成按去重键的查找表给纯函数用
    const recommended: Record<string, number> = {};
    for (const e of entries) {
      const at = this.state.recommended[hashKey(e.key)];
      if (at !== undefined) recommended[e.key] = at;
    }
    const plan =
      planNudge({ snapshot, updates: p.companion.monitorUpdates ? updateCandidates(snapshot, now) : [], prefs: p.companion, now, recommended, rng: this.rng }) ??
      // 手动体验时所有收藏都在冷却里：仍然挑一篇回顾，保证链路可演示
      (manual ? planNudge({ snapshot, updates: [], prefs: { ...p.companion, monitorUpdates: false }, now, recommended: {}, rng: this.rng }) : null);
    if (!plan) return { status: 'no-favorites', message: '收藏都刚聊过，过几天再来找你' };

    let nudge: CompanionNudge;
    const id = `nudge_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    if (plan.kind === 'update') {
      const c = plan.candidate;
      const delta = { comments: c.deltaComments, likes: c.deltaLikes };
      nudge = {
        id,
        kind: 'update',
        text: templateOpener({ kind: 'update', title: c.title, delta }, this.rng),
        seed: { title: c.title, url: c.url, summary: c.summary, favlistTitle: c.favlistTitle, source: c.source },
        delta,
        items: [],
        reason: templateReason('update', 0),
        suggestedPrompt: templatePrompt('update', c.title, delta),
        via: 'recall',
        createdAt: now,
      };
      snapshot = markNotified(snapshot, c.key, now);
      this.d.favorites.saveSnapshot(snapshot);
    } else {
      const e = plan.entry;
      const seed = { title: e.title, url: e.url, summary: e.summary, favlistTitle: e.favlists[0] ?? null, source: e.source };
      let result: DiscoverResult | null = null;
      if (plan.kind === 'similar') {
        const exclude = entries.map((x) => normalizeFavUrl(x.url)).filter((u): u is string => !!u).slice(0, 50);
        result = await this.d
          .discover({ seeds: [{ title: e.title, url: e.url, ...(e.summary ? { summary: e.summary } : {}), ...(seed.favlistTitle ? { favlistTitle: seed.favlistTitle } : {}) }], focusKeywords: p.companion.focusKeywords, excludeUrls: exclude, mode: 'proactive' })
          .catch(() => null);
      }
      const found = result?.items.length ?? 0;
      const kind = found > 0 ? 'similar' : 'recall';
      nudge = {
        id,
        kind,
        text: found > 0 && result ? result.opener : templateOpener({ kind: 'recall', title: e.title }, this.rng),
        seed,
        delta: null,
        items: result?.items ?? [],
        reason: found > 0 && result ? result.reason : templateReason('recall', 0),
        suggestedPrompt: found > 0 && result ? result.suggestedPrompt : templatePrompt('recall', e.title),
        via: result?.via ?? 'recall',
        createdAt: now,
      };
    }

    const seedKey = hashKey(plan.kind === 'update' ? plan.candidate.key : plan.entry.key);
    this.state = manual ? recordManual(this.state, now, seedKey) : recordSent(this.state, now, seedKey);
    this.save();
    this.nudges.set(id, nudge);
    while (this.nudges.size > KEEP_NUDGES) this.nudges.delete(this.nudges.keys().next().value!);
    this.d.sendNudge(nudge);
    return { status: 'sent', message: nudge.kind === 'update' ? '看山发现收藏有新动态，已经去桌宠那儿找你了' : '已发出一条主动提醒，看看桌宠那边' };
  }

  nudge(id: string): CompanionNudge | null {
    return this.nudges.get(id) ?? null;
  }

  feedback(id: string, action: NudgeFeedback): CompanionNudge | null {
    const n = this.nudges.get(id) ?? null;
    if (!n) return null;
    this.state = recordFeedback(this.state, action);
    this.save();
    return n;
  }

  /** 「随手问」空态的回忆卡：只读本地快照（含本地收藏），不发任何请求。 */
  recall(offset: number): RecallCard[] {
    const local = this.d.favorites;
    const snap = local.snapshot();
    return pickRecallCards(snap, { keywords: this.d.prefs().companion.focusKeywords, offset });
  }

  /** 诊断 / 测试：当前节奏状态（不含收藏链接）。 */
  debugState(): { sentToday: number; windows: number[]; dismissStreak: number; lastGate: CompanionEngine['lastGate'] } {
    return { sentToday: this.state.sentToday, windows: this.state.windows, dismissStreak: this.state.dismissStreak, lastGate: this.lastGate };
  }
}
