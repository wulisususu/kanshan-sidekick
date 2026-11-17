/**
 * 定时用官方 quota 校准自建计数（V1.2 §5.1 / §5.3：quota 显示有延迟，只用于校准，且只会调高本地计数）。
 * 查询 quota 不消耗业务额度。鉴权失败时停止本轮，不重试。
 */
import { UpstreamError } from '../core/errors.js';
import type { QuotaManager, QuotaResource } from '../core/quota.js';
import type { ZhihuPort } from '../core/zhihu/port.js';

/** 知乎 APIID → 本地额度资源。 */
export const QUOTA_API_IDS: Record<string, QuotaResource> = {
  zhihu_search: 'zhihuSearch',
  hot_list: 'hotList',
  question_discovery: 'questionDiscovery',
  zhida_openai: 'zhihuDirect',
};

export async function calibrateQuota(zhihu: ZhihuPort, quota: QuotaManager, signal?: AbortSignal): Promise<{ calibrated: string[]; failed: string[] }> {
  const calibrated: string[] = [];
  const failed: string[] = [];
  for (const [apiId, resource] of Object.entries(QUOTA_API_IDS)) {
    try {
      const info = await zhihu.quota(apiId, signal);
      if (info.totalUsed !== null) {
        quota.calibrate(resource, info.totalUsed);
        calibrated.push(apiId);
      }
    } catch (err) {
      failed.push(apiId);
      if (err instanceof UpstreamError && (err.kind === 'auth' || err.kind === 'rate_limit' || err.kind === 'not_configured')) break;
    }
  }
  return { calibrated, failed };
}

export class QuotaCalibrationJob {
  private timer: NodeJS.Timeout | null = null;
  constructor(
    private readonly zhihu: ZhihuPort,
    private readonly quota: QuotaManager,
    private readonly everyMs: number,
    private readonly log?: { warn(obj: object, msg: string): void },
  ) {}

  start(): void {
    if (this.timer || this.everyMs <= 0) return;
    const tick = () =>
      calibrateQuota(this.zhihu, this.quota).then(
        (r) => {
          if (r.failed.length) this.log?.warn({ failed: r.failed }, 'quota calibration incomplete');
        },
        () => undefined,
      );
    void tick();
    this.timer = setInterval(() => void tick(), this.everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
