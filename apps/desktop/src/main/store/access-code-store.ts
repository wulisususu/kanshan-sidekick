/**
 * 体验码（公网部署的访问控制，契约 V1.2）：只在主进程，用系统安全存储加密保存；不可用时只在本次运行内存里保留，绝不明文落盘。
 * 环境变量 KANSHAN_ACCESS_CODE 优先（评委版 / 开发联调）。
 */
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Cipher } from './memory';
import { readBuffer, writeBuffer } from './json-file';

export const ACCESS_CODE_RE = /^[A-Za-z0-9_-]{16,128}$/;

export class AccessCodeStore {
  private readonly file: string;
  private memoryOnly: string | null = null;

  constructor(userData: string, private readonly cipher: Cipher) {
    this.file = join(userData, 'access-code.bin');
  }

  load(): string | null {
    if (this.memoryOnly) return this.memoryOnly;
    if (!this.cipher.available()) return null;
    const buf = readBuffer(this.file);
    if (!buf) return null;
    try {
      const v = this.cipher.decrypt(buf);
      return ACCESS_CODE_RE.test(v) ? v : null;
    } catch {
      this.clear();
      return null;
    }
  }

  /** 保存；返回是否写入了加密文件（false = 安全存储不可用，只在本次运行有效）。 */
  save(code: string): boolean {
    if (!ACCESS_CODE_RE.test(code)) throw new Error('体验码格式不对');
    if (!this.cipher.available()) {
      this.memoryOnly = code;
      return false;
    }
    this.memoryOnly = null;
    writeBuffer(this.file, this.cipher.encrypt(code));
    return true;
  }

  clear(): void {
    this.memoryOnly = null;
    try {
      rmSync(this.file, { force: true });
    } catch {
      /* 忽略 */
    }
  }
}
