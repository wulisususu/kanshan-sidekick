/** 服务状态（INTERACTION_MAP 8.1）：只影响入口、提示和动作显示，不改变任何任务。 */
import type { ApiResult, UsageData } from '../../shared/api/types';
import type { ServiceStatus } from '../../shared/pet/animation';

export class ServiceMonitor {
  private status: ServiceStatus = 'available';
  private degraded = false;

  constructor(private readonly onChange: (s: ServiceStatus) => void) {}

  get current(): ServiceStatus {
    return this.status;
  }

  private set(s: ServiceStatus): void {
    if (s !== this.status) {
      this.status = s;
      this.onChange(s);
    }
  }

  observe<T>(r: ApiResult<T>): ApiResult<T> {
    if (r.ok) {
      if (this.status === 'offline' || this.status === 'unavailable') this.set(this.degraded ? 'degraded' : 'available');
      return r;
    }
    switch (r.error.code) {
      case 'NETWORK_ERROR':
        this.set('offline');
        break;
      case 'QUOTA_EXHAUSTED':
        this.set('quota_exhausted');
        break;
      case 'UPSTREAM_UNAVAILABLE':
        this.set('unavailable');
        break;
      default:
        break;
    }
    return r;
  }

  observeUsage(u: ApiResult<UsageData>): void {
    this.observe(u);
    if (!u.ok) return;
    this.degraded = u.data.degraded;
    const deviceOrGlobalLeft = u.data.resources.filter((x) => x.key.startsWith('zhihuDirect')).every((x) => x.remaining === null || x.remaining > 0);
    if (!deviceOrGlobalLeft && !u.data.degraded) this.set('quota_exhausted');
    else if (this.status === 'quota_exhausted' && deviceOrGlobalLeft) this.set(this.degraded ? 'degraded' : 'available');
    else if (this.status === 'available' || this.status === 'degraded') this.set(this.degraded ? 'degraded' : 'available');
  }

  markDegraded(): void {
    this.degraded = true;
    if (this.status === 'available') this.set('degraded');
  }
}
