/**
 * 刘看山静帧（空态 / 错误 / 离线插图）。素材经 kanshan:// 协议读取；
 * 官方素材不可用时显示中性占位，不重绘角色（DESIGN_SPEC 第 5 节）。
 */
import { useEffect, useRef, useState } from 'react';
import type { PetAction } from '../../../shared/pet/animation';
import { assetUrl } from '../../../shared/pet/outfit';
import { useOutfit } from '../lib/outfit';

export function PetStill({ action, size = 96 }: { action: PetAction; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [missing, setMissing] = useState(false);
  const outfit = useOutfit();
  useEffect(() => {
    if (outfit === undefined) return;
    if (outfit === null) {
      setMissing(true);
      return;
    }
    setMissing(false);
    const img = new Image();
    img.onload = () => {
      const c = ref.current;
      if (!c) return;
      const dpr = window.devicePixelRatio || 1;
      c.width = size * dpr;
      c.height = size * dpr;
      const ctx = c.getContext('2d');
      ctx?.drawImage(img, 0, 0, c.width, c.height);
    };
    img.onerror = () => setMissing(true);
    img.src = assetUrl(action, outfit);
  }, [action, size, outfit]);
  if (missing) return <PetPlaceholder size={size} />;
  return <canvas ref={ref} style={{ width: size, height: size }} aria-hidden="true" />;
}

/** 中性占位：素材未配置时使用，不模仿角色造型。 */
export function PetPlaceholder({ size = 96 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <ellipse cx="50" cy="92" rx="26" ry="5" fill="#e3e6eb" />
      <rect x="26" y="22" width="48" height="64" rx="24" fill="#f1f3f6" stroke="#d5d9e0" strokeWidth="2" />
      <text x="50" y="60" textAnchor="middle" fontSize="12" fill="#6b7280">素材未配置</text>
    </svg>
  );
}
