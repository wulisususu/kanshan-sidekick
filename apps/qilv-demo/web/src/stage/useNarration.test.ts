import {act, renderHook} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {useNarration} from './useNarration';

type FakeAudio = {
  src: string;
  muted: boolean;
  currentTime: number;
  onended: (() => void) | null;
  play: () => Promise<void>;
  pause: () => void;
};

let audios: FakeAudio[] = [];
let playResult: 'ok' | 'reject' = 'ok';

const line = {id: 'L1', text: '一二三四五六七八九十'};
const timeline = {L1: {duration: 1000, words: [[0, 1000, '一二三四五六七八九十'] as [number, number, string]]}};

beforeEach(() => {
  audios = [];
  playResult = 'ok';
  vi.stubGlobal(
    'Audio',
    class {
      src = '';
      muted = false;
      currentTime = 0;
      onended: (() => void) | null = null;
      constructor() {
        audios.push(this as unknown as FakeAudio);
      }
      play() {
        return playResult === 'ok' ? Promise.resolve() : Promise.reject(new Error('no audio'));
      }
      pause() {}
    },
  );
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useNarration', () => {
  it('speak 后进入 speaking 态并加载对应配音', async () => {
    const {result} = renderHook(() => useNarration({muted: false, timeline}));
    await act(async () => {
      result.current.speak(line, false);
    });
    expect(result.current.talk?.line.id).toBe('L1');
    expect(result.current.talk?.state).toBe('speaking');
    expect(audios[0].src).toContain('L1.mp3');
  });

  it('配音播完转 done 并显示完整文本', async () => {
    const {result} = renderHook(() => useNarration({muted: false, timeline}));
    await act(async () => {
      result.current.speak(line, false);
    });
    await act(async () => {
      audios[0].onended?.();
    });
    expect(result.current.talk?.state).toBe('done');
    expect(result.current.shown).toBe(line.text);
  });

  it('配音不可用时降级为纯文字播放，仍能走到 done', async () => {
    playResult = 'reject';
    const {result} = renderHook(() => useNarration({muted: false, timeline}));
    await act(async () => {
      result.current.speak(line, false);
    });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.talk?.state).toBe('done');
    expect(result.current.shown).toBe(line.text);
  });

  it('finishLine 立刻补全当前句（点"跳过这句"）', async () => {
    const {result} = renderHook(() => useNarration({muted: false, timeline}));
    await act(async () => {
      result.current.speak(line, false);
    });
    await act(async () => {
      result.current.finishLine();
    });
    expect(result.current.talk?.state).toBe('done');
    expect(result.current.shown).toBe(line.text);
  });

  it('连续 finishLine 幂等，不会把 talk 弄丢', async () => {
    const {result} = renderHook(() => useNarration({muted: false, timeline}));
    await act(async () => {
      result.current.speak(line, false);
    });
    await act(async () => {
      result.current.finishLine();
      result.current.finishLine();
      result.current.finishLine();
    });
    expect(result.current.talk?.state).toBe('done');
  });

  it('快速切句：旧句播完的回调不会覆盖新句状态（异步过期）', async () => {
    const {result} = renderHook(() => useNarration({muted: false, timeline}));
    await act(async () => {
      result.current.speak(line, false);
    });
    const staleEnded = audios[0].onended;
    const line2 = {id: 'L2', text: '新的一句'};
    await act(async () => {
      result.current.speak(line2, false);
    });
    await act(async () => {
      staleEnded?.();
    });
    expect(result.current.talk?.line.id).toBe('L2');
    expect(result.current.shown).not.toBe(line.text);
  });

  it('clearTalk 关掉追问气泡', async () => {
    const {result} = renderHook(() => useNarration({muted: false, timeline}));
    await act(async () => {
      result.current.speak(line, true);
    });
    expect(result.current.talk?.isFollowup).toBe(true);
    await act(async () => {
      result.current.clearTalk();
    });
    expect(result.current.talk).toBeNull();
  });

  it('muted 透传到 audio 元素', async () => {
    const {result} = renderHook(() => useNarration({muted: true, timeline}));
    await act(async () => {
      result.current.speak(line, false);
    });
    expect(audios[0].muted).toBe(true);
  });

  it('没有时间轴的句子（素材缺失）也能完成播放', async () => {
    playResult = 'reject';
    const {result} = renderHook(() => useNarration({muted: false, timeline: {}}));
    await act(async () => {
      result.current.speak(line, false);
    });
    await act(async () => {
      vi.advanceTimersByTime(60000);
    });
    expect(result.current.talk?.state).toBe('done');
    expect(result.current.shown).toBe(line.text);
  });
});
