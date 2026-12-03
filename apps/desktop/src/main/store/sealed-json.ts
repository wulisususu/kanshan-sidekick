/**
 * 小体积加密 JSON 文件（与 memories.bin / qa-history.bin 同策略）：
 * safeStorage 整体加密、原子写；安全存储不可用时只留在本次运行的内存里，绝不降级为明文落盘。
 */
import { rmSync } from 'node:fs';
import type { Cipher } from './memory';
import { readBuffer, writeBuffer } from './json-file';

export class SealedJson<T> {
  private value: T | null = null;

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher,
    private readonly sanitize: (raw: unknown) => T,
    private readonly empty: () => T,
  ) {}

  /** 能否跨重启保存。 */
  persistent(): boolean {
    return this.cipher.available();
  }

  load(): T {
    if (this.value !== null) return this.value;
    let v = this.empty();
    if (this.cipher.available()) {
      const buf = readBuffer(this.file);
      if (buf) {
        try {
          v = this.sanitize(JSON.parse(this.cipher.decrypt(buf)));
        } catch {
          // 解不开（换了系统账户 / 文件损坏）：当作空数据，下次保存时覆盖
          v = this.empty();
        }
      }
    }
    this.value = v;
    return v;
  }

  /** 保存；返回是否写入了加密文件（false = 只在内存）。 */
  save(v: T): boolean {
    this.value = v;
    if (!this.cipher.available()) return false;
    writeBuffer(this.file, this.cipher.encrypt(JSON.stringify(v)));
    return true;
  }

  clear(): void {
    this.value = this.empty();
    try {
      rmSync(this.file, { force: true });
    } catch {
      /* 忽略 */
    }
  }
}
