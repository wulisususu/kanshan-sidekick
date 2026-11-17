/**
 * 用户 OAuth token 落库加密：AES-256-GCM，附加数据绑定归属（换了归属解不开）。
 * 密钥来自 ZHIHU_OAUTH_TOKEN_KEY，只在加解密时取出。
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Secret } from '../../core/config.js';

export class TokenCipher {
  constructor(private readonly key: Secret) {}

  private keyBytes(): Buffer {
    return Buffer.from(this.key.reveal(), 'base64');
  }

  encrypt(token: string, ownerKey: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.keyBytes(), iv);
    c.setAAD(Buffer.from(ownerKey, 'utf8'));
    const body = Buffer.concat([c.update(token, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  }

  /** 解不开（被改动、换了密钥或归属）返回 null，调用方按“授权失效”处理。 */
  decrypt(blob: string, ownerKey: string): string | null {
    try {
      const buf = Buffer.from(blob, 'base64');
      const d = createDecipheriv('aes-256-gcm', this.keyBytes(), buf.subarray(0, 12));
      d.setAAD(Buffer.from(ownerKey, 'utf8'));
      d.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}
