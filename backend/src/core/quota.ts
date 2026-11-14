/**
 * 额度管理（V1.2 §5.3/§5.4，规范 API-03）。
 * - 后端自建每日计数（官方 quota 显示有延迟，只用于 calibrate 校准）；
 * - 全局资源保留 max(reserveMin, ceil(limit × reserveRatio)) 给开发、演示与异常；
 * - 设备软上限（如直答每设备每天 5 次）只是体验辅助，不是防刷手段；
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
    return resource in DEVICE_RESOURCES;
  }

  limit(resource: QuotaResource): number {
    return this.opts.limits[resource];
  }

  reserve(resource: QuotaResource): number {
    if (this.isDeviceScoped(resource)) return 0;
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
    const amount = req.amount ?? 1;
    if (!Number.isInteger(amount) || amount <= 0) throw new Error('amount 必须是正整数');
    const day = this.day();
    const targets: [QuotaResource, string | undefined][] = [[req.resource, req.deviceId]];
    const global = DEVICE_RESOURCES[req.resource];
    if (global) targets.push([global, undefined]);
    transaction(this.db, () => {
      for (const [resource, deviceId] of targets) {
        if (this.isDeviceScoped(resource) && !deviceId) throw new Error(`${resource} 需要 deviceId`);
        if (this.available(resource, deviceId) < amount) {
          throw new AppError('QUOTA_EXHAUSTED', { message: this.isDeviceScoped(resource) ? '这台设备今天的次数用完了' : '今天的额度已用完' });
        }
      }
      for (const [resource, deviceId] of targets) this.increment(day, resource, this.scopeKey(resource, deviceId), amount);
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
    const resources: UsageResource[] = (Object.keys(this.opts.limits) as QuotaResource[]).map((key) => {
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

  private scopeKey(resource: QuotaResource, deviceId?: string): string {
    return this.isDeviceScoped(resource) ? `device:${deviceId ?? ''}` : '';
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
