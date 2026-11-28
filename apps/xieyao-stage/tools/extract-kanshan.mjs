// 把本地刘看山官方 GIF 转成序列帧精灵图（public/kanshan/，已 gitignore，不进仓库）。
// 用法：npm run kanshan  （素材目录可用 KANSHAN_ASSETS_DIR 覆盖）
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const src = resolve(process.env.KANSHAN_ASSETS_DIR ?? '../../刘看山素材/刘看山动态');
const out = resolve('public/kanshan');
if (!existsSync(src)) { console.error(`找不到素材目录：${src}`); process.exit(1); }
mkdirSync(out, { recursive: true });

const want = { idle: '待机', greet: '打招呼', sleepy: '瞌睡' };
const FPS = 10, CELL = 256, COLS = 10;
const files = readdirSync(src);
const meta = {};
for (const [name, key] of Object.entries(want)) {
  const f = files.find((x) => x.startsWith(key) && x.endsWith('.gif'));
  if (!f) { console.warn(`缺少 ${key}*.gif，跳过`); continue; }
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(src, f)], { encoding: 'utf8' }).trim());
  const frames = Math.max(1, Math.floor(dur * FPS));
  const rows = Math.ceil(frames / COLS);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(src, f), '-vf', `fps=${FPS},scale=${CELL}:${CELL}:flags=lanczos,format=rgba,tile=${COLS}x${rows}`, '-frames:v', '1', join(out, `${name}.png`)]);
  meta[name] = { file: `${name}.png`, cols: COLS, rows, frames, fps: FPS };
  console.log(`${name}: ${f} → ${frames} 帧`);
}
writeFileSync(join(out, 'sheets.json'), JSON.stringify(meta, null, 2));
