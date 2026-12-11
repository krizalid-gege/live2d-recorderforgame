// live2d-recorder 预览合成入口
// 用法：node src/preview.mjs --frames ./output [--out ./output] [--fps 12] [--crf 20] [--size 864x1152]
// 把已录好的逐帧透明 PNG 合成各段 MP4 预览 + 总预览 preview.mp4。
// 供 --no-preview 录制后补做，或单独重出预览。动作列表不指定时自动从文件名识别。
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, loadConfig, makeMotionMp4, concatPreview, detectMotions } from './lib.mjs';

const cli = parseArgs(process.argv.slice(2));
const cfg = loadConfig(cli);
const framesDir = path.resolve(cli.frames || cfg.out || './output');
const outDir = path.resolve(cli.out || framesDir);
if (!fs.existsSync(framesDir)) {
  console.error(`帧目录不存在: ${framesDir}`);
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const motions = cli.motions
  ? cli.motions.split(',').map((s) => s.trim()).filter(Boolean)
  : detectMotions(framesDir);
if (motions.length === 0) {
  console.error(`帧目录里没有 <动作>_<4 位序号>.png 格式的文件: ${framesDir}`);
  process.exit(2);
}
console.log(`frames: ${framesDir}`);
console.log(`motions: ${motions.join(', ')} (${cfg.fps}fps, ${cfg.width}x${cfg.height}, crf ${cfg.preview.crf})`);

const mp4s = [];
for (const name of motions) {
  const r = await makeMotionMp4({
    framesDir, name, fps: cfg.fps, crf: cfg.preview.crf,
    width: cfg.width, height: cfg.height,
    outFile: path.join(outDir, `${name}.mp4`),
  });
  if (r) { mp4s.push(r.outFile); console.log(`preview: ${name}.mp4 (${r.frames} frames)`); }
  else console.log(`skip ${name}: no frames`);
}
if (mp4s.length > 1) {
  await concatPreview(mp4s, path.join(outDir, 'preview.mp4'));
  console.log('preview: preview.mp4 (all motions concatenated)');
} else if (mp4s.length === 1) {
  fs.copyFileSync(mp4s[0], path.join(outDir, 'preview.mp4'));
  console.log('preview: preview.mp4 (single motion)');
}
console.log('ALL DONE');
