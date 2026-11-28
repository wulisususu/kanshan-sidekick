/**
 * 纸：暖色底 + 淡渍 + 纤维；颗粒（纸面起伏）单独一张，用于颜料沉积。
 * 改自 painted-animation core.js 的 makePaper / makeGrain（MIT），改成可平铺的 1024² 贴图。
 */
import * as THREE from 'three';
import { PAL } from './palette';

const SIZE = 1024;

function lcg(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** 在四周补画一遍，保证平铺无缝 */
function wrapDraw(draw: (dx: number, dy: number) => void) {
  for (const dx of [-SIZE, 0, SIZE]) for (const dy of [-SIZE, 0, SIZE]) draw(dx, dy);
}

export function makePaperTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = SIZE;
  const c = cv.getContext('2d')!;
  const rnd = lcg(11);
  // 底色归一到接近白：合成时"乘"在画面上，只留下纸的暖意和斑驳
  c.fillStyle = '#FFFBF4';
  c.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 46; i++) {
    const x = rnd() * SIZE, y = rnd() * SIZE, r = 80 + rnd() * 260, a = 0.075 * rnd();
    wrapDraw((dx, dy) => {
      const g = c.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, `rgba(160,125,80,${a})`);
      g.addColorStop(1, 'rgba(160,125,80,0)');
      c.fillStyle = g;
      c.fillRect(x + dx - r, y + dy - r, 2 * r, 2 * r);
    });
  }
  c.lineWidth = 1;
  for (let i = 0; i < 900; i++) {
    const x = rnd() * SIZE, y = rnd() * SIZE, l = 6 + rnd() * 26, a = rnd() * Math.PI * 2, op = 0.06 + rnd() * 0.09;
    wrapDraw((dx, dy) => {
      c.strokeStyle = `rgba(110,88,60,${op})`;
      c.beginPath();
      c.moveTo(x + dx, y + dy);
      c.quadraticCurveTo(x + dx + Math.cos(a + 0.6) * l * 0.5, y + dy + Math.sin(a + 0.6) * l * 0.5, x + dx + Math.cos(a) * l, y + dy + Math.sin(a) * l);
      c.stroke();
    });
  }
  return finish(cv);
}

export function makeGrainTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = SIZE;
  const c = cv.getContext('2d')!;
  const rnd = lcg(5);
  const id = c.createImageData(SIZE, SIZE);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 255 - (rnd() < 0.55 ? rnd() * rnd() * 90 : 0);
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  c.putImageData(id, 0, 0);
  return finish(cv);
}

function finish(cv: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  return t;
}

/** 辉光贴图：径向渐隐，加法混合用。 */
export function makeGlowTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const c = cv.getContext('2d')!;
  const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
  [[0, 1], [0.18, 0.8], [0.45, 0.32], [0.75, 0.08], [1, 0]].forEach(([s, a]) => g.addColorStop(s, `rgba(255,255,255,${a})`));
  c.fillStyle = g;
  c.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export const PAPER_RGB = new THREE.Color(PAL.paper);
