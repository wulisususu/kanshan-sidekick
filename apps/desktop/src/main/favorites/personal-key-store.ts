/**
 * 个人知乎 Access Secret（BYOK，与官方 Zhihu CLI 同源）：只在主进程，用系统安全存储加密存到 userData/zhihu-personal-key.bin。
 *
 * - 安全存储不可用时只在本次运行的内存里保留，绝不明文落盘，并如实告诉用户（storage: 'session'）；
 * - 不读任何环境变量、不内置任何开发者密钥；
 * - 渲染进程只拿到 PersonalKeyStatus（是否配置、存储方式、末 4 位掩码、验证时间、最近一次错误），拿不到密钥本身；
 * - 密钥不写日志、不进异常文本、不发给看山后端。
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { PersonalKeyStatus } from '../../shared/companion/types';
import type { Cipher } from '../store/memory';
import { readBuffer, writeBuffer } from '../store/json-file';

/** 可见 ASCII、不含空白，16–256 位（知乎开放平台 Access Secret 的保守格式校验）。 */
export const PERSONAL_KEY_RE = /^[\x21-\x7e]{16,256}$/;

interface Sealed {
  secret: string;
  verifiedAt: string | null;
}

export class PersonalZhihuKeyStore {
  private readonly file: string;
  private loaded = false;
  private secret: string | null = null;
  private verifiedAt: string | null = null;
  private lastError: string | null = null;
  private sessionOnly = false;

  constructor(userData: string, private readonly cipher: Cipher) {
    this.file = join(userData, 'zhihu-personal-key.bin');
  }

  private ensure(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.cipher.available()) return;
    const buf = readBuffer(this.file);
    if (!buf) return;
    try {
      const v = JSON.parse(this.cipher.decrypt(buf)) as Partial<Sealed>;
      if (typeof v.secret === 'string' && PERSONAL_KEY_RE.test(v.secret)) {
        this.secret = v.secret;
        this.verifiedAt = typeof v.verifiedAt === 'string' ? v.verifiedAt : null;
      }
    } catch {
      this.removeFile();
    }
  }

  /** 只给主进程里的直连客户端用。 */
  reveal(): string | null {
    this.ensure();
    return this.secret;
  }

  status(): PersonalKeyStatus {
    this.ensure();
    if (!this.secret) return { configured: false, storage: 'none', maskedHint: null, verifiedAt: null, lastError: this.lastError };
    return {
      configured: true,
      storage: this.sessionOnly ? 'session' : 'encrypted',
      maskedHint: `••••${this.secret.slice(-4)}`,
      verifiedAt: this.verifiedAt,
      lastError: this.lastError,
    };
  }

  /** 验证通过后保存；返回存储方式。格式不对抛错（错误文本不含密钥）。 */
  save(secret: string, verifiedAt: string): PersonalKeyStatus['storage'] {
    if (!PERSONAL_KEY_RE.test(secret)) throw new Error('密钥格式不对');
    this.ensure();
    this.secret = secret;
    this.verifiedAt = verifiedAt;
    this.lastError = null;
    if (!this.cipher.available()) {
      this.sessionOnly = true;
      this.removeFile();
      return 'session';
    }
    this.sessionOnly = false;
    const sealed: Sealed = { secret, verifiedAt };
    writeBuffer(this.file, this.cipher.encrypt(JSON.stringify(sealed)));
    return 'encrypted';
  }

  /** 记录最近一次直连失败（只存翻译后的中文说明，不含密钥和上游原文）。 */
  setError(message: string | null): void {
    this.lastError = message;
  }

  clear(): void {
    this.loaded = true;
    this.secret = null;
    this.verifiedAt = null;
    this.lastError = null;
    this.sessionOnly = false;
    this.removeFile();
  }

  private removeFile(): void {
    try {
      rmSync(this.file, { force: true });
    } catch {
      /* 忽略 */
    }
  }
}
