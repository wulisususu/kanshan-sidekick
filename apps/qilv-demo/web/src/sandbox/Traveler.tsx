import {useEffect, useRef, useState} from 'react';
import {headingAt, pointAt, type Route} from './routes';
import {PetPlaceholder} from '../stage/PetPlaceholder';

type Props = {
  route: Route;
  /** 行进进度 0–1，越界会被 pointAt 夹紧 */
  progress: number;
  onArrive?: () => void;
};

/** 三级降级：walk.gif → wander.gif → 可见的中性占位角色（D7） */
const SOURCES = ['/pet/walk.gif', '/pet/wander.gif'];

export function Traveler({route, progress, onArrive}: Props) {
  const [level, setLevel] = useState(0);
  const arrived = useRef(false);

  const p = pointAt(route, progress);
  const heading = headingAt(route, progress);
  // 朝向：往左走时镜像，避免角色倒着走
  const facing = Math.abs(heading) > 90 ? -1 : 1;

  useEffect(() => {
    if (progress >= 1 && !arrived.current) {
      arrived.current = true;
      onArrive?.();
    }
    if (progress < 1) arrived.current = false;
  }, [progress, onArrive]);

  return (
    <span
      className="traveler"
      data-testid="traveler"
      data-level={level}
      style={{left: `${p.x * 100}%`, top: `${p.y * 100}%`, ['--facing' as string]: facing}}
    >
      {level < SOURCES.length ? (
        <img
          key={SOURCES[level]}
          src={SOURCES[level]}
          alt="旅行中的刘看山"
          draggable={false}
          onError={() => setLevel((l) => l + 1)}
        />
      ) : (
        // 两个 GIF 都没有：也要看得见一个人在走，不能只剩影子
        <PetPlaceholder label={null} className="traveler-placeholder" />
      )}
      <span className="traveler-shadow" aria-hidden />
    </span>
  );
}
