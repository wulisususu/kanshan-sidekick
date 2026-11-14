import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** 不可预测的短 ID：前缀 + 128 位随机数（base64url）。 */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('base64url')}`;
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export const newRequestId = () => `req_${randomUUID()}`;
