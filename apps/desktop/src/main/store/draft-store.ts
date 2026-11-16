/**
 * 未提交输入的本地草稿（P1 连续性）：随手问 / 帮我拿主意 / 记忆表单的未发送文字。
 * 与 memories.bin 同策略：safeStorage 整体加密、原子写、不可用时不降级明文只留内存
 * （INTERACTION_MAP 13）。内容是页面自定义 JSON 串，这里只管存取与 30 天保留期。
 */
import { join } from 'node:path';
import type { Cipher } from './memory';
import { readBuffer, writeBuffer } from './json-file';

export type { Cipher };

/** 草稿保留期：30 天没有更新就在加载时清掉。 */
export const DRAFT_RETENTION_MS = 30 * 24 * 3600 * 1000;
/** 单条草稿上限（字符）：输入框们远小于这个值，防异常写入。 */
const MAX_CONTENT = 8192;
const KEY_RE = /^[a-z][a-z0-9-]{0,31}$/;

export const isDraftKey = (v: unknown): v is string => typeof v === 'string' && KEY_RE.test(v);

interface Entry {
  c: string;
  t: number;
}

export class DraftStore {
  private readonly file: string;
  private items = new Map<string, Entry>();
  private loaded = false;

  constructor(userData: string, private readonly cipher: Cipher, private readonly now: () => number = Date.now) {
    this.file = join(userData, 'drafts.bin');
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.cipher.available()) return;
    const buf = readBuffer(this.file);
    if (!buf) return;
    try {
      const raw = JSON.parse(this.cipher.decrypt(buf)) as Record<string, Entry>;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      const cutoff = this.now() - DRAFT_RETENTION_MS;
      for (const [k, v] of Object.entries(raw)) {
        if (isDraftKey(k) && v && typeof v.c === 'string' && v.c.length <= MAX_CONTENT && typeof v.t === 'number' && v.t > cutoff) this.items.set(k, v);
      }
    } catch {
      // 解不开就当没有草稿（坏文件不阻塞功能）
    }
  }

  private persist(): void {
    if (!this.cipher.available()) return;
    try {
      writeBuffer(this.file, this.cipher.encrypt(JSON.stringify(Object.fromEntries(this.items))));
    } catch {
      // 写不进去只影响跨重启恢复，本会话仍在
    }
  }

  get(key: string): string | null {
    if (!isDraftKey(key)) return null;
    this.ensureLoaded();
    return this.items.get(key)?.c ?? null;
  }

  set(key: string, content: string): void {
    if (!isDraftKey(key)) return;
    this.ensureLoaded();
    const c = content.length <= MAX_CONTENT ? content : null;
    if (c === null || !c.trim()) {
      // 空内容等同清除，避免“清空输入”留下一份空草稿
      if (this.items.delete(key)) this.persist();
      return;
    }
    this.items.set(key, { c, t: this.now() });
    this.persist();
  }

  clear(key: string): void {
    if (!isDraftKey(key)) return;
    this.ensureLoaded();
    if (this.items.delete(key)) this.persist();
  }

  clearAll(): number {
    this.ensureLoaded();
    const n = this.items.size;
    this.items.clear();
    if (n > 0) this.persist();
    return n;
  }
}
