// 把本地刘看山官方 GIF 转成序列帧精灵图（public/kanshan/，已 gitignore，不进仓库）。
// 用法：npm run kanshan
//
// 素材目录按顺序找第一个存在的：
//   1. 环境变量 KANSHAN_ASSETS_DIR
//   2. ../../release/materials/刘看山素材/刘看山动态   （Windows 协作机上的位置）
//   3. ../../刘看山素材/刘看山动态                     （仓库根目录）
// 转换工具：优先 ffmpeg + ffprobe；没有就用 Python 3 + Pillow 兜底（pip install pillow）。
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const candidates = [
  process.env.KANSHAN_ASSETS_DIR,
  '../../release/materials/刘看山素材/刘看山动态',
  '../../刘看山素材/刘看山动态',
].filter(Boolean).map((p) => resolve(p));
const src = candidates.find((p) => existsSync(p));
if (process.env.KANSHAN_ASSETS_DIR && !existsSync(resolve(process.env.KANSHAN_ASSETS_DIR))) {
  console.warn(`KANSHAN_ASSETS_DIR 指向的目录不存在：${resolve(process.env.KANSHAN_ASSETS_DIR)}，改找默认位置。`);
}
if (!src) {
  console.error('找不到刘看山动态素材目录。找过这些位置：');
  for (const p of candidates) console.error(`  - ${p}`);
  console.error('把素材放到其中一处，或者设置 KANSHAN_ASSETS_DIR 指向"刘看山动态"文件夹。');
  console.error('（不跑这一步也能打开页面，刘看山会显示成占位轮廓。）');
  process.exit(1);
}
console.log(`素材目录：${src}`);
const out = resolve('public/kanshan');
mkdirSync(out, { recursive: true });

// 名字 → [文件名前缀, 帧率]。晃悠（sway）给运动副岛的跑动用：步子细，按 20 fps 抽帧。
// 注意：故意不转「运球」——那张 GIF 里画着一颗粘在肚子上的假球，颠球改用无球素材做纸偶驱动。
const want = { idle: ['待机', 10], greet: ['打招呼', 10], sleepy: ['瞌睡', 10], sway: ['晃悠', 20] };
const CELL = 256, COLS = 10;

const has = (cmd, args = ['-version']) => {
  try { return spawnSync(cmd, args, { stdio: 'ignore' }).status === 0; } catch { return false; }
};
const python = ['python3', 'python', 'py'].find((p) => has(p, ['-c', 'import PIL']));
const useFfmpeg = has('ffmpeg') && has('ffprobe');
if (!useFfmpeg && !python) {
  console.error('需要 ffmpeg（含 ffprobe），或者 Python 3 + Pillow，二选一：');
  console.error('  - ffmpeg：Windows 可用 `winget install Gyan.FFmpeg`，装完重开终端；');
  console.error('  - Pillow：`pip install pillow`。');
  process.exit(1);
}
console.log(`转换工具：${useFfmpeg ? 'ffmpeg' : `Pillow（${python}）`}`);

// Pillow 兜底：按 GIF 每帧的时长重采样到 FPS，缩放到 CELL 见方，排成 COLS 列的精灵图。打印帧数。
const PIL_SCRIPT = `
import sys
from PIL import Image, ImageSequence
src, dst, fps, cell, cols = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
im = Image.open(src)
frames, durs = [], []
for f in ImageSequence.Iterator(im):
    frames.append(f.convert('RGBA').resize((cell, cell), Image.LANCZOS))
    durs.append(max(20, f.info.get('duration', 100)))
total = sum(durs) / 1000.0
n = max(1, int(total * fps))
picked, acc, i = [], 0.0, 0
for k in range(n):
    t = k / fps * 1000.0
    while i < len(frames) - 1 and acc + durs[i] <= t:
        acc += durs[i]; i += 1
    picked.append(frames[i])
rows = (n + cols - 1) // cols
sheet = Image.new('RGBA', (cols * cell, rows * cell), (0, 0, 0, 0))
for k, f in enumerate(picked):
    sheet.paste(f, ((k % cols) * cell, (k // cols) * cell))
sheet.save(dst)
print(n)
`;

const files = readdirSync(src);
const meta = {};
for (const [name, [key, FPS]] of Object.entries(want)) {
  const f = files.find((x) => x.startsWith(key) && x.toLowerCase().endsWith('.gif'));
  if (!f) { console.warn(`缺少 ${key}*.gif，跳过`); continue; }
  const inFile = join(src, f), outFile = join(out, `${name}.png`);
  let frames;
  if (useFfmpeg) {
    const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', inFile], { encoding: 'utf8' }).trim());
    frames = Math.max(1, Math.floor(dur * FPS));
    const rows = Math.ceil(frames / COLS);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', inFile, '-vf', `fps=${FPS},scale=${CELL}:${CELL}:flags=lanczos,format=rgba,tile=${COLS}x${rows}`, '-frames:v', '1', outFile]);
  } else {
    frames = Number(execFileSync(python, ['-c', PIL_SCRIPT, inFile, outFile, String(FPS), String(CELL), String(COLS)], { encoding: 'utf8' }).trim());
  }
  meta[name] = { file: `${name}.png`, cols: COLS, rows: Math.ceil(frames / COLS), frames, fps: FPS };
  console.log(`${name}: ${f} → ${frames} 帧`);
}
writeFileSync(join(out, 'sheets.json'), JSON.stringify(meta, null, 2));
console.log(`完成：${out}`);
