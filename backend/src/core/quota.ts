/**
 * 额度管理（V1.2 §5.3/§5.4，规范 API-03）。
 * - 后端自建每日计数（官方 quota 显示有延迟，只用于 calibrate 校准）；
 * - 全局资源保留 max(reserveMin, ceil(limit × reserveRatio)) 给维护与异常处理；
 * - 设备级上限（直答每设备每天 5 次；公开免码模式下随手问 / 拿主意计划 / 分析每设备每天若干次）按会话的计数主体计
 *   （有体验码按体验码，否则按 deviceId）；deviceId 是客户端自报的，所以再叠一层按出口 IP 的每日上限，防止换 deviceId 绕过；
 * - IP 级计数只用于防刷，不出现在 /usage 里（契约只有 global / device 两种范围）；
 * - 计数日按配置时区切分，不随桌面用户时区变化。
 * 调用上游前先 consume()，拿不到额度抛 QUOTA_EXHAUSTED，由业务决定降级（例如直答 → 通用模型）。
 */
import type { Db } from './db.js';
import { transaction } from './db.js';
import { AppError } from './errors.js';
import type { Clock } from './http.js';
import type { QuotaLimits } from './config.js';
import type { UsageData, UsageResource } from './types.js';

export type QuotaResource = keyof QuotaLimits;

/** 设备级资源 → 对应的全局资源（同时扣减）。 */
const DEVICE_RESOURCES: Partial<Record<QuotaResource, QuotaResource>> = {
  zhihuDirectDevice: 'zhihuDirect',
};

/** 非全局资源的计数范围。没列出的都是全局资源。 */
const SCOPES: Partial<Record<QuotaResource, 'device' | 'ip'>> = {
  zhihuDirectDevice: 'device',
  askDevice: 'device',
  planDevice: 'device',
  decisionDevice: 'device',
  discoverDevice: 'device',
  aiTasksPerIp: 'ip',
};

/** 额度用完时给用户看的话（只说发生了什么、什么时候恢复，不甩锅给用户）。 */
const EXHAUSTED_TEXT: Partial<Record<QuotaResource, string>> = {
  zhihuDirectDevice: '这台设备今天的次数用完了',
  askDevice: '这台设备今天的随手问次数用完了，明天再来吧',
  planDevice: '这台设备今天的「帮我拿主意」次数用完了，明天再来吧',
  decisionDevice: '这台设备今天的「帮我拿主意」次数用完了，明天再来吧',
  aiTasksPerIp: '当前网络今天的使用次数到上限了，明天再来吧',
  discoverDevice: '今天看山帮你翻收藏找延伸的次数用完了，明天再来吧',
};

/** 公开模式下创建一个 AI 任务要扣的配额：单设备（按计数主体）+ 单 IP，同一事务里一起扣。 */
export function aiTaskCharges(resource: 'askDevice' | 'planDevice' | 'decisionDevice', quotaKey: string, ip: string): ConsumeRequest[] {
  return [
    { resource, deviceId: quotaKey },
    { resource: 'aiTasksPerIp', deviceId: ip || 'unknown' },
  ];
}

export interface QuotaOptions {
  timeZone: string;
  reserveRatio: number;
  reserveMin: number;
  limits: QuotaLimits;
}

export interface ConsumeRequest {
  resource: QuotaResource;
  deviceId?: string;
  amount?: number;
}

export class QuotaManager {
  private readonly dayFormat: Intl.DateTimeFormat;

  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly opts: QuotaOptions,
  ) {
    this.dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: opts.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  }

  /** 当前计数日（YYYY-MM-DD，按配置时区）。 */
  day(at = this.clock.now()): string {
    return this.dayFormat.format(new Date(at));
  }

  isDeviceScoped(resource: QuotaResource): boolean {
    return SCOPES[resource] === 'device';
  }

  scopeOf(resource: QuotaResource): 'global' | 'device' | 'ip' {
    return SCOPES[resource] ?? 'global';
  }

  limit(resource: QuotaResource): number {
    return this.opts.limits[resource];
  }

  reserve(resource: QuotaResource): number {
    if (this.scopeOf(resource) !== 'global') return 0;
    const limit = this.limit(resource);
    if (limit === 0) return 0;
    return Math.min(limit, Math.max(this.opts.reserveMin, Math.ceil(limit * this.opts.reserveRatio)));
  }

  used(resource: QuotaResource, deviceId?: string, day = this.day()): number {
    const row = this.db
      .prepare('SELECT used FROM usage_counters WHERE day = ? AND resource = ? AND scope_key = ?')
      .get(day, resource, this.scopeKey(resource, deviceId)) as { used: number } | undefined;
    return row?.used ?? 0;
  }

  /** 普通用户可用的剩余额度（已扣除全局预留）。 */
  available(resource: QuotaResource, deviceId?: string): number {
    return Math.max(0, this.limit(resource) - this.used(resource, deviceId) - this.reserve(resource));
  }

  /**
   * 原子扣减。设备级资源会同时检查并扣减对应全局资源。
   * @throws AppError QUOTA_EXHAUSTED
   */
  consume(req: ConsumeRequest): void {
    this.consumeAll([req]);
  }

  /**
   * 一次扣多项（例如单设备 + 单 IP）：要么全部扣成，要么一项都不扣。
   * deviceId 对 device 范围是计数主体，对 ip 范围是出口 IP。
   * @throws AppError QUOTA_EXHAUSTED
   */
  consumeAll(reqs: ConsumeRequest[]): void {
    const day = this.day();
    const targets: [QuotaResource, string | undefined, number][] = [];
    for (const req of reqs) {
      const amount = req.amount ?? 1;
      if (!Number.isInteger(amount) || amount <= 0) throw new Error('amount 必须是正整数');
      targets.push([req.resource, req.deviceId, amount]);
      const global = DEVICE_RESOURCES[req.resource];
      if (global) targets.push([global, undefined, amount]);
    }
    transaction(this.db, () => {
      for (const [resource, deviceId, amount] of targets) {
        if (this.scopeOf(resource) !== 'global' && !deviceId) throw new Error(`${resource} 需要计数主体`);
        if (this.available(resource, deviceId) < amount) {
          throw new AppError('QUOTA_EXHAUSTED', { message: EXHAUSTED_TEXT[resource] ?? '今天的额度已用完' });
        }
      }
      for (const [resource, deviceId, amount] of targets) this.increment(day, resource, this.scopeKey(resource, deviceId), amount);
    });
  }

  /** 用官方 quota 校准：只会把本地计数调高（官方显示有延迟，不能调低）。 */
  calibrate(resource: QuotaResource, upstreamUsed: number): void {
    const day = this.day();
    const now = this.clock.now();
    this.db
      .prepare(
        `INSERT INTO usage_counters (day, resource, scope_key, used, calibrated_at) VALUES (?, ?, '', ?, ?)
         ON CONFLICT (day, resource, scope_key) DO UPDATE SET used = MAX(used, excluded.used), calibrated_at = excluded.calibrated_at`,
      )
      .run(day, resource, upstreamUsed, now);
  }

  /** API-03 响应体。remaining 为普通用户可用额度（已扣除预留）。 */
  usage(deviceId: string): UsageData {
    const resources: UsageResource[] = (Object.keys(this.opts.limits) as QuotaResource[]).filter((key) => this.scopeOf(key) !== 'ip').map((key) => {
      const device = this.isDeviceScoped(key);
      const limit = this.limit(key);
      const used = this.used(key, device ? deviceId : undefined);
      return { key, limit, used, remaining: this.available(key, device ? deviceId : undefined), scope: device ? 'device' : 'global' };
    });
    return {
      day: this.day(),
      timeZone: this.opts.timeZone,
      resources,
      degraded: this.available('zhihuDirect') === 0 || this.available('zhihuDirectDevice', deviceId) === 0,
    };
  }

  private scopeKey(resource: QuotaResource, subject?: string): string {
    const scope = this.scopeOf(resource);
    return scope === 'global' ? '' : `${scope}:${subject ?? ''}`;
  }

  private increment(day: string, resource: QuotaResource, scopeKey: string, amount: number): void {
    this.db
      .prepare(
        `INSERT INTO usage_counters (day, resource, scope_key, used) VALUES (?, ?, ?, ?)
         ON CONFLICT (day, resource, scope_key) DO UPDATE SET used = used + excluded.used`,
      )
      .run(day, resource, scopeKey, amount);
  }
}
