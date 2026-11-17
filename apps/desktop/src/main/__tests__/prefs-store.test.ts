import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PrefsStore } from '../store/prefs';

describe('PrefsStore 兼容旧偏好文件（任务 2）', () => {
  it('旧版 prefs.json 没有 highVoteLeans / theme：读取时补默认值，不丢已有字段', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-prefs-'));
    writeFileSync(join(dir, 'prefs.json'), JSON.stringify({ juggleBest: 12, playedQuestionIds: ['q1'], animation: 'reduced' }));
    const p = new PrefsStore(dir);
    expect(p.get().highVoteLeans).toEqual({});
    expect(p.get().theme).toBe('winter');
    expect(p.get().juggleBest).toBe(12);
    expect(p.get().playedQuestionIds).toEqual(['q1']);
  });

  it('按题保存的“我更认同”重开后仍在，不同题互不覆盖；清除游戏记录时一并清空', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kanshan-prefs-'));
    const a = new PrefsStore(dir);
    a.update({ highVoteLeans: { q1: 'A' } });
    a.update({ highVoteLeans: { ...a.get().highVoteLeans, q2: 'B' } });
    const b = new PrefsStore(dir);
    expect(b.get().highVoteLeans).toEqual({ q1: 'A', q2: 'B' });
    b.update({ playedQuestionIds: [], highVoteLeans: {} });
    expect(JSON.parse(readFileSync(join(dir, 'prefs.json'), 'utf8')).highVoteLeans).toEqual({});
  });
});
