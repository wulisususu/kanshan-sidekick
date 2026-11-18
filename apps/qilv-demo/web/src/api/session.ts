import {QilvApiError, errorFromResponse, networkError} from './types';

/**
 * 匿名应用会话（契约 POST /api/v1/sessions）。
 *
 * - 会话 token 由服务端签发，前端不内置任何 token，也不在 VITE_* 里放密钥；
 * - deviceId 只是客户端自报的设备标识（不是身份凭证），服务端按自己签发的归属（ownerKey）校验任务与旅程；
 * - 过期后带旧 token 续期以继承归属；续期被拒（401）就丢弃旧 token 重新领取，并通过 renewalLost 告诉上层
 *   “之前的任务 / 旅程已无法访问”，不假装无缝。
 */
export const APP_VERSION = '0.1.0';

export type SessionPlatform = 'windows' | 'macos' | 'linux';

export type StoredSession = {
  token: string;
  expiresAt: string;
  /** 服务端数据模式：mock 服务 / live 服务（界面据此标注数据来源） */
  dataMode: 'live' | 'mock' | null;
  features: Record<string, boolean>;
};

/**
 * 会话存储。Web 与 Electron 的策略不同，必须明确区分：
 * - web：deviceId 放 localStorage（同一浏览器复用），token 只放 sessionStorage（关闭标签即失效，不长期落盘）；
 * - electron：token 交给主进程用系统安全存储（safeStorage）加密保存，渲染进程经 preload 桥读写，
 *   绝不写进 localStorage；桥不存在时不能退回 Web 策略；
 * - memory：测试与无存储环境。
 */
export interface SessionStorageAdapter {
  readonly kind: 'web' | 'electron' | 'memory';
  loadDeviceId(): Promise<string | null>;
  saveDeviceId(id: string): Promise<void>;
  loadSession(): Promise<StoredSession | null>;
  saveSession(s: StoredSession | null): Promise<void>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEVICE_KEY = 'qilv.deviceId';
const SESSION_KEY = 'qilv.session';

const parseSession = (raw: string | null): StoredSession | null => {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<StoredSession>;
    if (typeof s.token !== 'string' || !s.token || typeof s.expiresAt !== 'string') return null;
    return {
      token: s.token,
      expiresAt: s.expiresAt,
      dataMode: s.dataMode === 'live' || s.dataMode === 'mock' ? s.dataMode : null,
      features: s.features && typeof s.features === 'object' ? s.features : {},
    };
  } catch {
    return null;
  }
};

export function webSessionStorage(): SessionStorageAdapter {
  return {
    kind: 'web',
    async loadDeviceId() {
      const v = localStorage.getItem(DEVICE_KEY);
      return v && UUID_RE.test(v) ? v : null;
    },
    async saveDeviceId(id) {
      localStorage.setItem(DEVICE_KEY, id);
    },
    async loadSession() {
      return parseSession(sessionStorage.getItem(SESSION_KEY));
    },
    async saveSession(s) {
      if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else sessionStorage.removeItem(SESSION_KEY);
    },
  };
}

export function memorySessionStorage(): SessionStorageAdapter {
  let device: string | null = null;
  let session: StoredSession | null = null;
  return {
    kind: 'memory',
    async loadDeviceId() {
      return device;
    },
    async saveDeviceId(id) {
      device = id;
    },
    async loadSession() {
      return session;
    },
    async saveSession(s) {
      session = s;
    },
  };
}

/** Electron preload 暴露的安全存储桥（主进程用 safeStorage 加密）。 */
export type SecureStoreBridge = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string | null): Promise<void>;
};

export function electronSessionStorage(bridge: SecureStoreBridge): SessionStorageAdapter {
  return {
    kind: 'electron',
    async loadDeviceId() {
      const v = await bridge.get(DEVICE_KEY);
      return v && UUID_RE.test(v) ? v : null;
    },
    saveDeviceId: (id) => bridge.set(DEVICE_KEY, id),
    loadSession: async () => parseSession(await bridge.get(SESSION_KEY)),
    saveSession: (s) => bridge.set(SESSION_KEY, s ? JSON.stringify(s) : null),
  };
}

/** 有 Electron 安全存储桥就用它；否则是浏览器，用 Web 策略。 */
export function defaultSessionStorage(): SessionStorageAdapter {
  const bridge = (globalThis as {kanshanQilvSecureStore?: SecureStoreBridge}).kanshanQilvSecureStore;
  return bridge ? electronSessionStorage(bridge) : webSessionStorage();
}

export function detectPlatform(raw?: string): SessionPlatform {
  const p = (raw ?? (typeof navigator !== 'undefined' ? navigator.platform : '')).toLowerCase();
  if (p.startsWith('win')) return 'windows';
  if (p.startsWith('mac')) return 'macos';
  return 'linux';
}

const fallbackUuid = (): string => {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** 距过期不到这么久就提前续期，避免请求发出时刚好过期 */
const RENEW_MARGIN_MS = 60_000;

export type SessionOptions = {
  baseUrl?: string;
  storage?: SessionStorageAdapter;
  fetch?: typeof fetch;
  now?: () => number;
  uuid?: () => string;
  platform?: SessionPlatform;
  /** 体验码：服务端开启访问控制时需要；由用户在运行时提供，不打包进前端 */
  accessCode?: () => string | null;
};

export class SessionManager {
  status: 'idle' | 'pending' | 'ready' | 'failed' = 'idle';
  lastError: QilvApiError | null = null;
  /** 续期被服务端拒绝过：之前会话下的任务 / 旅程无法再访问 */
  renewalLost = false;

  private readonly opts: SessionOptions;
  private readonly storage: SessionStorageAdapter;
  private current: StoredSession | null = null;
  /** 被 401 作废的 token：下次领取时拿它续期 */
  private stale: string | null = null;
  private loaded = false;
  private inflight: Promise<string> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(opts: SessionOptions = {}) {
    this.opts = opts;
    this.storage = opts.storage ?? defaultSessionStorage();
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  info(): StoredSession | null {
    return this.current;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }

  /** 拿一个可用的会话 token；必要时领取或续期。失败抛 QilvApiError（scope=session）。 */
  token(): Promise<string> {
    if (this.inflight) return this.inflight;
    this.inflight = this.ensure().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** 业务请求遇到 401：作废这个 token。只作废“当前”token，迟到的 401 不影响已续出的新 token。 */
  invalidate(token: string): void {
    if (this.current?.token !== token) return;
    this.stale = token;
    this.current = null;
    void this.storage.saveSession(null);
    this.status = 'idle';
    this.emit();
  }

  private async ensure(): Promise<string> {
    if (!this.loaded) {
      this.loaded = true;
      this.current = await this.storage.loadSession();
    }
    const cur = this.current;
    if (cur && Date.parse(cur.expiresAt) - RENEW_MARGIN_MS > this.now()) {
      this.status = 'ready';
      return cur.token;
    }
    // 过期（或被 401 作废）的旧 token 用来续期，继承归属
    const previous = cur?.token ?? this.stale;
    this.status = 'pending';
    this.emit();
    try {
      let s: StoredSession;
      try {
        s = await this.request(previous);
      } catch (err) {
        if (previous && err instanceof QilvApiError && err.status === 401) {
          // 续期被拒：旧归属下的任务无法恢复，如实标记后重新领取全新会话
          this.renewalLost = true;
          s = await this.request(null);
        } else throw err;
      }
      this.current = s;
      this.stale = null;
      await this.storage.saveSession(s);
      this.status = 'ready';
      this.lastError = null;
      this.emit();
      return s.token;
    } catch (err) {
      const e = err instanceof QilvApiError ? err : networkError(err, 'session');
      this.status = 'failed';
      this.lastError = e;
      this.emit();
      throw e;
    }
  }

  private async deviceId(): Promise<string> {
    const saved = await this.storage.loadDeviceId();
    if (saved) return saved;
    const id = (this.opts.uuid ?? (() => globalThis.crypto?.randomUUID?.() ?? fallbackUuid()))();
    await this.storage.saveDeviceId(id);
    return id;
  }

  private async request(previous: string | null): Promise<StoredSession> {
    const accessCode = this.opts.accessCode?.() ?? null;
    const body = {
      deviceId: await this.deviceId(),
      appVersion: APP_VERSION,
      platform: this.opts.platform ?? detectPlatform(),
      ...(accessCode ? {accessCode} : {}),
    };
    const headers: Record<string, string> = {'Content-Type': 'application/json'};
    if (previous) headers.Authorization = `Bearer ${previous}`;
    const doFetch = this.opts.fetch ?? globalThis.fetch;
    let res: Response;
    try {
      res = await doFetch(`${this.opts.baseUrl ?? ''}/api/v1/sessions`, {method: 'POST', headers, body: JSON.stringify(body)});
    } catch (err) {
      throw networkError(err, 'session');
    }
    if (!res.ok) throw await errorFromResponse(res, 'session');
    let json: {data?: {sessionToken?: unknown; expiresAt?: unknown; features?: unknown}; meta?: {dataMode?: unknown}};
    try {
      json = (await res.json()) as typeof json;
    } catch {
      throw new QilvApiError('INVALID_SESSION', res.status, '服务返回的会话不完整', {scope: 'session'});
    }
    const d = json.data;
    if (!d || typeof d.sessionToken !== 'string' || !d.sessionToken || typeof d.expiresAt !== 'string') {
      throw new QilvApiError('INVALID_SESSION', res.status, '服务返回的会话不完整', {scope: 'session'});
    }
    const mode = json.meta?.dataMode;
    return {
      token: d.sessionToken,
      expiresAt: d.expiresAt,
      dataMode: mode === 'live' || mode === 'mock' ? mode : null,
      features: d.features && typeof d.features === 'object' ? (d.features as Record<string, boolean>) : {},
    };
  }
}
