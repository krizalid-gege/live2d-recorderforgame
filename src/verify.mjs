// live2d-recorder 渲染验证入口
// 用法：node src/verify.mjs --studio <dist> --model <模型目录> [--out ./output] [--shot verify.png]
// 只做一件事：把模型加载起来，确认画布里确实渲染出了角色（中心区域不透明），
// 保存一张截图。不通过时退出码为 1，先检查模型目录和 Studio 构建产物。
import fs from 'node:fs';
import path from 'node:path';
import {
  parseArgs, loadConfig, validateModel,
  createServer, launchBrowser, waitForRender, frameCharacter, analyzeCanvas,
} from './lib.mjs';

const cli = parseArgs(process.argv.slice(2));
const cfg = loadConfig(cli);

if (!cfg.studio || !cfg.model) {
  console.error('用法: node src/verify.mjs --studio <dist> --model <模型目录> [--out ./output]');
  process.exit(2);
}
const studioDir = path.resolve(cfg.studio);
const modelDir = path.resolve(cfg.model);
const outDir = path.resolve(cfg.out);
if (!fs.existsSync(path.join(studioDir, 'index.html'))) {
  console.error(`Studio 构建产物不存在或不完整: ${studioDir}（应含 index.html）`);
  process.exit(2);
}
const missing = validateModel(modelDir);
if (missing.length > 0) {
  console.error(`模型不完整，缺失: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` 等 ${missing.length} 项` : ''}`);
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });
const shotPath = cli.shot ? path.resolve(cli.shot) : path.join(outDir, 'verify.png');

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
  const final = await analyzeCanvas(page);
  console.log('canvas info:', JSON.stringify(final));
  await page.screenshot({ path: shotPath });
  console.log('screenshot saved:', shotPath);
  console.log('page errors:', JSON.stringify(errors.slice(0, 10)));

  // 判定：中心区域（角色应出现的位置）必须有内容，否则就是空帧。
  const ok = final.canvas && final.centerOpaquePct >= 5 && final.opaquePct >= 1;
  if (ok) {
    console.log(`VERIFY PASS: center opaque ${final.centerOpaquePct}%, overall ${final.opaquePct}%`);
  } else {
    console.error(`VERIFY FAIL: center opaque ${final.centerOpaquePct}%, overall ${final.opaquePct}% — 角色没有渲染出来，先检查模型目录（rig.json、parts/ 是否齐全）和 Studio 构建产物，再看截图定位问题。`);
    process.exitCode = 1;
  }
} catch (e) {
  console.error('FATAL', e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.close();
}
