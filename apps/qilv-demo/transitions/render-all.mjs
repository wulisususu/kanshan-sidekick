// 逐段渲染全部过场视频，输出到 ../web/public/transitions/<id>.mp4
// 浏览器与并发在 remotion.config.ts 里配置。
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync} from 'node:fs';

const cfg = JSON.parse(readFileSync('./src/stages.json', 'utf8'));
const only = process.argv.slice(2);
mkdirSync('../web/public/transitions', {recursive: true});

for (const tr of cfg.transitions) {
  if (only.length && !only.includes(tr.id)) continue;
  const out = `../web/public/transitions/${tr.id}.mp4`;
  console.log(`[render] ${tr.id} -> ${out}`);
  const t0 = Date.now();
  execFileSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['remotion', 'render', tr.id, out, '--log=warn'],
    {stdio: 'inherit', shell: process.platform === 'win32'},
  );
  console.log(`[done] ${tr.id} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
