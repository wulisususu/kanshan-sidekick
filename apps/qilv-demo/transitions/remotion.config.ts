import {Config} from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(92);
Config.setCodec('h264');
Config.setCrf(18);
Config.setPixelFormat('yuv420p');
// Windows 上 Remotion 自带的 Chrome Headless Shell 下载地址不通，改用本机 Chrome；可用 REMOTION_CHROME 覆盖，设为空则让 Remotion 自己下载
const chrome = process.env.REMOTION_CHROME ?? (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '');
if (chrome) Config.setBrowserExecutable(chrome);
Config.setConcurrency(12);
// 静景与前端共用同一份文件（web/public/bg/*.jpg），过场末帧与前端显示的静景逐像素同源
Config.setPublicDir('../web/public');
