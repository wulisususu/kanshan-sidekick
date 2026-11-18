/**
 * 画卷上旅行者的来回节奏（F8）。
 *
 * 一个周期 = 去程 + 回程。每程两端各停 DWELL（“到站歇一下”），
 * 中段用 smoothstep 缓入缓出，避免匀速折返的机械感。
 * phase 为周期内相位，超出 0–1 按周期取模。
 */
const DWELL = 0.08; // 每程两端各停留的相位比例（相对整周期）

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** 单程：0→1 的相位映射到 0→1 的进度，两端停留、中段缓动 */
function leg(t: number): number {
  const d = DWELL * 2; // 单程占半周期，故单程内的停留比例翻倍
  if (t <= d) return 0;
  if (t >= 1 - d) return 1;
  return smoothstep((t - d) / (1 - 2 * d));
}

export function tourProgress(phase: number): number {
  const p = ((phase % 1) + 1) % 1;
  return p < 0.5 ? leg(p * 2) : leg(2 - p * 2);
}
