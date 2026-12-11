// live2d-recorder 录制入口
// 用法：node src/record.mjs --studio <dist> --model <模型目录> --out ./output
//   或：node src/record.mjs --config config.json
// 全部参数见 README。模型是任意 langcore 格式目录（rig.json + parts/*.png），
// 录制时由本地静态服务器覆盖到 /model/ 路径上，供 Studio 当作默认角色加载。
import fs from 'node:fs';
import path from 'node:path';
import {
  parseArgs, loadConfig, normalizeMotion, validateModel,
  createServer, launchBrowser, waitForRender, frameCharacter,
  buildKeyframes, runSegment, makeMotionMp4, concatPreview,
} from './lib.mjs';

const cli = parseArgs(process.argv.slice(2));
const cfg = loadConfig(cli);

if (!cfg.studio || !cfg.model) {
  console.error('用法: node src/record.mjs --studio <dist> --model <模型目录> [--out ./output] [--config config.json]');
  console.error('  --studio 和 --model 必填（也可在 config.json 里写）。');
  process.exit(2);
}
const studioDir = path.resolve(cfg.studio);
const modelDir = path.resolve(cfg.model);
const outDir = path.resolve(cfg.out);
if (!fs.existsSync(path.join(studioDir, 'index.html'))) {
  console.error(`Studio 构建产物不存在或不完整: ${studioDir}（应含 index.html）`);
  process.exit(2);
}
if (!fs.existsSync(modelDir)) {
  console.error(`模型目录不存在: ${modelDir}`);
  process.exit(2);
}
const missing = validateModel(modelDir);
if (missing.length > 0) {
  console.error(`模型不完整，缺失: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` 等 ${missing.length} 项` : ''}`);
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const motions = cfg.motions.map(normalizeMotion);
console.log(`studio: ${studioDir}`);
console.log(`model:  ${modelDir}`);
console.log(`out:    ${outDir}`);
console.log(`size:   ${cfg.width}x${cfg.height} @ ${cfg.fps}fps, zoom ${cfg.zoom}, port ${cfg.port}`);
console.log(`motions: ${motions.map((m) => `${m.name}(${m.type}, ${m.duration}s)`).join(', ')}`);

let server;
let browser;
try {
  ({ server } = await createServer({ studioDir, modelDir, port: cfg.port }));
  console.log(`static server: http://127.0.0.1:${cfg.port}/ (model overlaid at /model/)`);
  const { browser: b, page } = await launchBrowser({ chrome: cfg.chrome || undefined, width: cfg.width, height: cfg.height });
  browser = b;
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
  await page.goto(`http://127.0.0.1:${cfg.port}/?obs=1&bg=transparent`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const info = await waitForRender(page);
  console.log('model rendered:', JSON.stringify(info));
  const bbox = await frameCharacter(page, cfg.zoom);
  console.log('framing bbox (216x288 grid):', JSON.stringify(bbox));

  const counts = {};
  for (const motion of motions) {
    const keyframes = buildKeyframes(motion);
    counts[motion.name] = await runSegment(page, {
      name: motion.name, duration: motion.duration, fps: cfg.fps,
      keyframes, outDir,
    });
  }
  console.log('page errors:', JSON.stringify(errors));
  console.log('frames:', JSON.stringify(counts), `total ${Object.values(counts).reduce((a, b) => a + b, 0)}`);

  if (cfg.preview.enabled) {
    const mp4s = [];
    for (const motion of motions) {
      const r = await makeMotionMp4({
        framesDir: outDir, name: motion.name, fps: cfg.fps,
        crf: cfg.preview.crf, width: cfg.width, height: cfg.height,
        outFile: path.join(outDir, `${motion.name}.mp4`),
      });
      if (r) { mp4s.push(r.outFile); console.log(`preview: ${motion.name}.mp4 (${r.frames} frames)`); }
    }
    if (mp4s.length > 1) {
      await concatPreview(mp4s, path.join(outDir, 'preview.mp4'));
      console.log('preview: preview.mp4 (all motions concatenated)');
    } else if (mp4s.length === 1) {
      fs.copyFileSync(mp4s[0], path.join(outDir, 'preview.mp4'));
      console.log('preview: preview.mp4 (single motion)');
    }
  }
  console.log('ALL DONE');
} catch (e) {
  console.error('FATAL', e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.close();
}
