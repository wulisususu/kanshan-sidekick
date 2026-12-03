/** 从本地授权素材组装 Windows 便携包。 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const root = resolve(desktop, '../..');
const stageApp = join(root, 'apps/xieyao-stage');
const prefixes = ['待机', '打招呼', '晃悠', '电脑', '瞌睡', '运球'];
const stageActions = ['idle', 'greet', 'sleepy', 'sway'];

function requireFile(file) {
  if (!existsSync(file) || !statSync(file).isFile() || statSync(file).size === 0) {
    throw new Error(`缺少或为空的打包文件：${file}`);
  }
}

function sourceDir(variable, defaults) {
  const override = process.env[variable]?.trim();
  const candidates = override ? [resolve(override)] : defaults;
  const dir = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isDirectory());
  if (!dir) throw new Error(`${variable} 素材目录不存在（${candidates.join('、')}）`);
  return dir;
}

function outfitFiles(dir, extension) {
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((file) => file.isFile() && extname(file.name).toLowerCase() === extension)
    .map((file) => file.name)
    .sort((a, b) => a.localeCompare(b));
  return prefixes.map((prefix) => {
    const name = files.find((file) => file.startsWith(prefix));
    if (!name) throw new Error(`${dir} 缺少 ${prefix}*${extension}`);
    const path = join(dir, name);
    requireFile(path);
    return path;
  });
}

function stageFiles(classic) {
  const override = process.env.KANSHAN_STAGE_DIR?.trim();
  const dir = override ? resolve(override) : join(stageApp, 'public/kanshan');
  const manifest = join(dir, 'sheets.json');
  if (!override && !existsSync(manifest)) {
    execFileSync(process.execPath, ['tools/extract-kanshan.mjs'], {
      cwd: stageApp,
      env: { ...process.env, KANSHAN_ASSETS_DIR: classic },
      stdio: 'inherit',
    });
  }

  requireFile(manifest);
  const sheets = JSON.parse(readFileSync(manifest, 'utf8'));
  if (!sheets || Object.keys(sheets).length !== stageActions.length) {
    throw new Error(`小岛素材清单必须包含四套动画：${manifest}`);
  }
  const files = stageActions.map((action) => {
    const sheet = sheets?.[action];
    const valid = sheet?.file === `${action}.png`
      && ['cols', 'rows', 'frames', 'fps'].every((field) => Number.isInteger(sheet[field]) && sheet[field] > 0)
      && sheet.frames <= sheet.cols * sheet.rows;
    if (!valid) throw new Error(`小岛素材清单缺少有效的 ${action} 动画：${manifest}`);
    const file = join(dir, sheet.file);
    requireFile(file);
    return file;
  });
  return [manifest, ...files];
}

function copyFiles(files, directory) {
  mkdirSync(directory, { recursive: true });
  for (const file of files) copyFileSync(file, join(directory, basename(file)));
}

function packageWindows() {
  if (process.platform !== 'win32') throw new Error('请在 Windows 上运行 package:win');
  const classic = sourceDir('KANSHAN_ASSETS_DIR', [
    join(root, '刘看山素材/刘看山动态'),
    join(root, 'release/materials/刘看山素材/刘看山动态'),
  ]);
  const aurora = sourceDir('KANSHAN_AURORA_DIR', [join(root, 'assets/aurora')]);
  const assets = [
    ['kanshan-assets', outfitFiles(classic, '.gif')],
    ['kanshan-aurora', outfitFiles(aurora, '.webp')],
    ['kanshan-stage', stageFiles(classic)],
  ];
  const app = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
  const electron = join(desktop, 'node_modules/electron/dist');
  const appOut = join(desktop, 'out');
  requireFile(join(electron, 'electron.exe'));
  requireFile(join(desktop, app.main));
  const tray = ['tray.png', 'tray@2x.png'].map((file) => join(desktop, 'resources', file));
  for (const file of tray) requireFile(file);

  const release = join(root, 'release/desktop-packages');
  mkdirSync(release, { recursive: true });
  const releasePath = realpathSync(release);
  const staging = mkdtempSync(join(releasePath, '.kanshan-win-'));
  const target = join(releasePath, basename(staging).slice(1));
  try {
    cpSync(electron, staging, {
      recursive: true,
      filter: (file) => file !== join(electron, 'resources/default_app.asar'),
    });
    renameSync(join(staging, 'electron.exe'), join(staging, 'Kanshan.exe'));
    const resources = join(staging, 'resources');
    const packagedApp = join(resources, 'app');
    cpSync(appOut, join(packagedApp, 'out'), { recursive: true });
    copyFiles(tray, join(packagedApp, 'resources'));
    const { name, version, description, main, type } = app;
    writeFileSync(join(packagedApp, 'package.json'), JSON.stringify({ name, version, description, main, type }));
    for (const [dir, files] of assets) copyFiles(files, join(resources, dir));
    renameSync(staging, target);
  } catch (error) {
    if (existsSync(staging) && dirname(realpathSync(staging)) === releasePath) {
      rmSync(staging, { recursive: true });
    }
    throw error;
  }
  console.log(`Windows 便携包：${target}`);
}

try {
  packageWindows();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
