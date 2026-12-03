import { afterEach, expect, it, vi } from 'vitest';
import { MOCK_PACK } from '../../../../../tests/fixtures/mock-fixtures';
import { startGame } from '../../../../shared/game/highVote';
import { HIGHVOTE_PACK_KEY, HIGHVOTE_PROGRESS_KEY, readCachedPack, readHighVoteProgress } from '../highvote-progress';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['pack_mock_20261114', true],
  ['pack_20261114_198c4100', false],
])('只清理旧内置题包及对局，保留真实缓存 (%s)', (packId, legacy) => {
  const pack = { ...MOCK_PACK, packId };
  const state = startGame(pack, new Set());
  const store = new Map([
    [HIGHVOTE_PACK_KEY, JSON.stringify(pack)],
    [HIGHVOTE_PROGRESS_KEY, JSON.stringify({ v: 1, state, results: [] })],
  ]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key),
    removeItem: (key: string) => store.delete(key),
  });

  expect(readCachedPack()?.packId).toBe(legacy ? undefined : packId);
  expect(readHighVoteProgress()?.state.packId).toBe(legacy ? undefined : packId);
  expect(store.size).toBe(legacy ? 0 : 2);
});
