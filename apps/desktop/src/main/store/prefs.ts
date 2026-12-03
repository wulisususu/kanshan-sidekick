import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_PREFS, type Prefs, type PrefsPatch } from '../../shared/ipc';
import { readJson, writeJson } from './json-file';
import { sanitizeCompanion } from '../validate';

/** 本地偏好（非敏感）。看山记得等敏感数据走 memory.ts 的加密存储。 */
export class PrefsStore {
  private prefs: Prefs;
  private readonly file: string;
  private readonly listeners = new Set<(p: Prefs) => void>();

  constructor(userData: string) {
    this.file = join(userData, 'prefs.json');
    const saved = readJson<Partial<Prefs>>(this.file, {});
    const laterCards = Array.isArray(saved.laterCards) ? saved.laterCards.filter((card) => typeof card?.title === 'string' && !/^［示意］/.test(card.title)) : DEFAULT_PREFS.laterCards;
    this.prefs = { ...DEFAULT_PREFS, ...saved, laterCards, topics: { ...DEFAULT_PREFS.topics, ...(saved.topics ?? {}) }, companion: sanitizeCompanion(saved.companion) };
  }

  get(): Prefs {
    return this.prefs;
  }

  update(patch: PrefsPatch | Partial<Prefs>): Prefs {
    this.prefs = { ...this.prefs, ...patch };
    writeJson(this.file, this.prefs);
    for (const l of this.listeners) l(this.prefs);
    return this.prefs;
  }

  onChange(l: (p: Prefs) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

/** 本机生成并持久化的 deviceId（只用于体验与软额度，接口规范 0.8）。 */
export function loadDeviceId(userData: string): string {
  const file = join(userData, 'device.json');
  const saved = readJson<{ deviceId?: string }>(file, {});
  if (saved.deviceId) return saved.deviceId;
  const deviceId = randomUUID();
  writeJson(file, { deviceId });
  return deviceId;
}
