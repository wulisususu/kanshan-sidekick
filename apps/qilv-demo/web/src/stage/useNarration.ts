import {useCallback, useEffect, useRef, useState} from 'react';
import {revealText, type RevealLine, type RevealTimeline} from './reveal';

export type NarrationLine = RevealLine & {[key: string]: unknown};
export type Talk<L extends RevealLine> = {line: L; state: 'speaking' | 'done'; isFollowup: boolean};

type Options = {muted: boolean; timeline: Record<string, RevealTimeline>};

/**
 * 配音 + 逐字揭示。F1 只是把 App.tsx 里原有的 speak/stopAudio/revealed 搬出来，
 * 行为保持一致：优先放 /audio/<id>.mp3，播放失败则按时间轴时长纯文字播放。
 * 额外加了"句子代号"守卫，避免旧句的异步回调覆盖新句状态。
 */
export function useNarration<L extends RevealLine>({muted, timeline}: Options) {
  const [talk, setTalk] = useState<Talk<L> | null>(null);
  const [shown, setShown] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef(0);
  const autoTimer = useRef<number | undefined>(undefined);
  /** 自增代号：每次 speak +1，异步回调只在代号一致时生效 */
  const tokenRef = useRef(0);

  const stopAudio = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    window.clearTimeout(autoTimer.current);
    const a = audioRef.current;
    if (a) {
      a.pause();
      a.onended = null;
    }
  }, []);

  const speak = useCallback(
    (line: L, isFollowup: boolean) => {
      stopAudio();
      const token = ++tokenRef.current;
      setTalk({line, state: 'speaking', isFollowup});
      setShown('');

      const a = audioRef.current ?? new Audio();
      audioRef.current = a;
      a.src = `/audio/${line.id}.mp3`;
      a.muted = muted;

      const finish = () => {
        if (tokenRef.current !== token) return;
        cancelAnimationFrame(rafRef.current);
        setShown(line.text);
        setTalk((t) => (t && t.line.id === line.id ? {...t, state: 'done'} : t));
      };
      const tick = () => {
        if (tokenRef.current !== token) return;
        setShown(revealText(line, a.currentTime * 1000, timeline[line.id]));
        rafRef.current = requestAnimationFrame(tick);
      };

      a.onended = finish;
      a.play()
        .then(() => {
          if (tokenRef.current !== token) return;
          rafRef.current = requestAnimationFrame(tick);
        })
        .catch(() => {
          if (tokenRef.current !== token) return;
          // 音频不可用：按时间轴时长纯文字播放
          const start = performance.now();
          const dur = timeline[line.id]?.duration ?? line.text.length * 220;
          const textTick = () => {
            if (tokenRef.current !== token) return;
            const ms = performance.now() - start;
            setShown(revealText(line, ms, timeline[line.id]));
            if (ms >= dur) finish();
            else rafRef.current = requestAnimationFrame(textTick);
          };
          rafRef.current = requestAnimationFrame(textTick);
        });
    },
    [muted, stopAudio, timeline],
  );

  /** 点"跳过这句"：停掉播放并立刻补全 */
  const finishLine = useCallback(() => {
    stopAudio();
    setTalk((t) => {
      if (!t) return t;
      setShown(t.line.text);
      return t.state === 'done' ? t : {...t, state: 'done'};
    });
  }, [stopAudio]);

  const clearTalk = useCallback(() => {
    setTalk(null);
  }, []);

  /** 自动播放：一句说完停顿一下执行回调 */
  const scheduleAuto = useCallback((fn: () => void, delay: number) => {
    window.clearTimeout(autoTimer.current);
    autoTimer.current = window.setTimeout(fn, delay);
    return () => window.clearTimeout(autoTimer.current);
  }, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  return {talk, setTalk, shown, setShown, speak, stopAudio, finishLine, clearTalk, scheduleAuto};
}
