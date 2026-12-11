// live2d-recorder 共享逻辑（ESM）
// record.mjs / verify.mjs / preview.mjs 三个命令行入口共用。
//
// 关键机制：录制脚本自己起一个本地静态服务器（127.0.0.1），
//   - 根目录 serving Studio 构建产物（--studio，即 dist/）
//   - 把用户模型目录（--model，含 rig.json + parts/*.png）覆盖到 /model/ 路径上
// 因为 Studio 默认角色的 assetBase 就是 ./model，rig 由 fetch('./model/rig.json')
// 加载，所以这样一覆盖，Studio 就会把任意 langcore 格式模型当作默认角色加载，
// 不用改 Studio 代码，也不用写死任何示例角色。

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

// ---------------------------------------------------------------------------
// 参数预设：langcore rig 的参数名方案（与仓库自带示例模型一致）。
// 由 langcore 流程（scripts/process_rig.mjs）生成的 rig 都用同一套参数名，
// 所以预设对任何该流程产出的模型都适用。自定义动作可用 keyframes 直接给参数。
// ---------------------------------------------------------------------------
export const NEUTRAL = {
  ParamEyeLOpen: 1, ParamEyeROpen: 1,
  ParamEyeLSmile: 0, ParamEyeRSmile: 0, ParamEyeStarry: 0,
  ParamBrowLY: 0, ParamBrowRY: 0, ParamBrowLAngle: 0, ParamBrowRAngle: 0,
  ParamBrowLForm: 0, ParamBrowRForm: 0,
  ParamMouthOpenY: 0, ParamMouthForm: 0.25, ParamMouthFunnel: 0, ParamMouthPucker: 0,
  ParamMouthX: 0, ParamCheekPuff: 0, ParamCheek: 0.22, ParamCatEarGlow: 0.9,
  ParamAngleX: 0, ParamAngleY: 0, ParamAngleZ: 0,
  ParamBodyAngleX: 0, ParamBodyAngleY: 0, ParamBodyAngleZ: 0,
};

export const HAPPY = {
  ...NEUTRAL,
  ParamEyeLOpen: 0.94, ParamEyeROpen: 0.94,
  ParamEyeLSmile: 0.72, ParamEyeRSmile: 0.72, ParamEyeStarry: 0.35,
  ParamBrowLY: 0.45, ParamBrowRY: 0.45, ParamBrowLAngle: 0.22, ParamBrowRAngle: 0.22,
  ParamBrowLForm: 0.35, ParamBrowRForm: 0.35,
  ParamMouthOpenY: 0.86, ParamMouthForm: 1.0, ParamMouthFunnel: 0.1,
  ParamCheek: 0.85, ParamCatEarGlow: 1.38,
};

export const PRESETS = { happy: HAPPY };

export const VISEMES = {
  REST: { ParamMouthOpenY: 0, ParamMouthForm: 0.25, ParamMouthFunnel: 0, ParamMouthPucker: 0 },
  A: { ParamMouthOpenY: 0.95, ParamMouthForm: 0.45, ParamMouthFunnel: 0.15, ParamMouthPucker: 0 },
  I: { ParamMouthOpenY: 0.34, ParamMouthForm: 1.0, ParamMouthFunnel: 0, ParamMouthPucker: 0 },
  U: { ParamMouthOpenY: 0.42, ParamMouthForm: -0.45, ParamMouthFunnel: 0.55, ParamMouthPucker: 0.92 },
  E: { ParamMouthOpenY: 0.62, ParamMouthForm: 0.65, ParamMouthFunnel: 0.05, ParamMouthPucker: 0 },
  O: { ParamMouthOpenY: 0.82, ParamMouthForm: -0.35, ParamMouthFunnel: 0.95, ParamMouthPucker: 0.48 },
};

const DEFAULT_DURATIONS = { idle: 3.6, talk: 4.8, expression: 3.0, blink: 1.2 };

// ---------------------------------------------------------------------------
// 命令行参数解析：--key value / --flag
// ---------------------------------------------------------------------------
export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    if (key === 'no-preview') { args['no-preview'] = true; continue; }
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = val;
      i++;
    }
  }
  return args;
}

// ---------------------------------------------------------------------------
// 配置：默认值 < config.json < 命令行
// config.json 字段见 config.example.json（studio/model/out/fps/width/height/
// zoom/port/chrome/motions/preview）。
// ---------------------------------------------------------------------------
export function loadConfig(cli) {
  const cfg = {
    studio: '', model: '', out: './output',
    fps: 12, width: 864, height: 1152,
    zoom: 0.72, port: 8080, chrome: '',
    motions: ['idle', 'talk', 'happy', 'blink'],
    preview: { enabled: true, crf: 20 },
  };
  if (cli.config) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(cli.config), 'utf8'));
    Object.assign(cfg, raw);
    if (raw.preview) cfg.preview = { enabled: true, crf: 20, ...raw.preview };
  }
  if (cli.studio) cfg.studio = cli.studio;
  if (cli.model) cfg.model = cli.model;
  if (cli.out) cfg.out = cli.out;
  if (cli.fps) cfg.fps = Number(cli.fps);
  if (cli.chrome) cfg.chrome = cli.chrome;
  if (cli.port) cfg.port = Number(cli.port);
  if (cli.zoom) cfg.zoom = Number(cli.zoom);
  if (cli.size) {
    const [w, h] = cli.size.split('x').map(Number);
    if (w > 0 && h > 0) { cfg.width = w; cfg.height = h; }
  }
  if (cli.motions) cfg.motions = cli.motions.split(',').map((s) => s.trim()).filter(Boolean);
  if (cli['motions-file']) {
    cfg.motions = JSON.parse(fs.readFileSync(path.resolve(cli['motions-file']), 'utf8'));
  }
  if (cli['no-preview']) cfg.preview.enabled = false;
  return cfg;
}

// 动作定义归一化：字符串名字 -> 默认定义；对象 -> 补齐 name/duration。
export function normalizeMotion(m) {
  if (typeof m === 'string') {
    const type = m === 'happy' ? 'expression' : m;
    return { name: m, type, duration: DEFAULT_DURATIONS[type] ?? 3, ...(type === 'expression' ? { preset: 'happy' } : {}) };
  }
  const type = m.type ?? 'custom';
  return {
    name: m.name ?? (type === 'expression' ? (m.preset ?? 'happy') : type),
    type,
    duration: m.duration ?? DEFAULT_DURATIONS[type] ?? 3,
    ...m,
  };
}

// ---------------------------------------------------------------------------
// 模型校验：rig.json 能解析、有 parts 数组、parts/*.png 文件都在。
// 返回缺失文件列表（空 = 通过）。
// ---------------------------------------------------------------------------
export function validateModel(modelDir) {
  const missing = [];
  const rigPath = path.join(modelDir, 'rig.json');
  if (!fs.existsSync(rigPath)) return ['rig.json'];
  let rig;
  try {
    rig = JSON.parse(fs.readFileSync(rigPath, 'utf8'));
  } catch (e) {
    throw new Error(`rig.json 解析失败: ${e.message}`);
  }
  if (!Array.isArray(rig.parts) || rig.parts.length === 0) {
    throw new Error('rig.json 里没有 parts 数组（不是 langcore 格式模型）');
  }
  for (const part of rig.parts) {
    if (typeof part.src !== 'string') continue;
    // src 是相对 rig 所在目录的路径，如 ./model/parts/xxx.png；
    // 实际文件在模型目录的 parts/ 下。
    const rel = part.src.replace(/^\.\/model\//, '').replace(/^\.\//, '');
    const file = path.join(modelDir, rel);
    if (!fs.existsSync(file)) missing.push(rel);
  }
  if (!fs.existsSync(path.join(modelDir, 'parts'))) missing.push('parts/ 目录');
  return missing;
}

// ---------------------------------------------------------------------------
// 本地静态服务器：dist 作根目录，/model/* 覆盖为用户模型目录。
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.map': 'application/json',
};

export function createServer({ studioDir, modelDir, port }) {
  const server = http.createServer((req, res) => {
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const p = decodeURIComponent(u.pathname);
      // Studio 会请求这两个接口，静态服务器没有实现，与渲染无关，直接回错误码。
      if (p === '/api/presence') { res.writeHead(501, { 'Content-Type': 'application/json' }); res.end('{"error":"not implemented"}'); return; }
      if (p === '/api/iphone/status') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"not found"}'); return; }
      let file;
      if (p === '/model' || p.startsWith('/model/')) {
        file = path.join(modelDir, p.replace(/^\/model\/?/, ''));
      } else {
        file = path.join(studioDir, p === '/' ? 'index.html' : p);
      }
      const base = p.startsWith('/model/') || p === '/model' ? path.resolve(modelDir) : path.resolve(studioDir);
      if (!path.resolve(file).startsWith(base)) { res.writeHead(403); res.end('forbidden'); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
        res.end(data);
      });
    } catch {
      res.writeHead(500); res.end('server error');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${port}` }));
  });
}

// ---------------------------------------------------------------------------
// 浏览器：Playwright + 无头 Chrome（软件 WebGL，SwiftShader）。
// --chrome 未指定时用 Playwright 自带的 Chromium；指定时用给定可执行文件
// （如 Chrome for Testing 的 chrome-headless-shell）。
// ---------------------------------------------------------------------------
export async function launchBrowser({ chrome, width, height }) {
  const browser = await chromium.launch({
    ...(chrome ? { executablePath: chrome } : {}),
    headless: true,
    args: [
      '--no-sandbox', '--disable-gpu-sandbox', '--disable-dev-shm-usage',
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--hide-scrollbars',
    ],
  });
  const page = await browser.newPage({ viewport: { width, height } });
  return { browser, page };
}

// ---------------------------------------------------------------------------
// 画布分析：在 216x288 缩略图上统计不透明像素占比 + 中心区域占比。
// ---------------------------------------------------------------------------
export async function analyzeCanvas(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return { canvas: false, opaquePct: 0, centerOpaquePct: 0, dataUrlLen: 0 };
    const dataUrl = canvas.toDataURL('image/png');
    const off = document.createElement('canvas');
    off.width = 216; off.height = 288;
    const ctx = off.getContext('2d');
    ctx.drawImage(canvas, 0, 0, 216, 288);
    const d = ctx.getImageData(0, 0, 216, 288).data;
    let opaque = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 10) opaque++;
    let centerOpaque = 0, centerTotal = 0;
    for (let y = 100; y < 200; y++) for (let x = 70; x < 150; x++) {
      centerTotal++;
      if (d[(y * 216 + x) * 4 + 3] > 10) centerOpaque++;
    }
    return {
      canvas: true,
      width: canvas.width, height: canvas.height,
      dataUrlLen: dataUrl.length,
      opaquePct: +(opaque / (216 * 288) * 100).toFixed(1),
      centerOpaquePct: +(centerOpaque / centerTotal * 100).toFixed(1),
    };
  });
}

// 等模型真正渲染出来：等 __studioDemo 出现，再轮询到中心区域有内容为止。
export async function waitForRender(page, { timeoutMs = 90000 } = {}) {
  await page.waitForFunction(() => !!window.__studioDemo, null, { timeout: 60000 });
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeoutMs) {
    last = await analyzeCanvas(page);
    if (last.centerOpaquePct > 2 || last.dataUrlLen > 500000) return last;
    await page.waitForTimeout(1000);
  }
  throw new Error(`model did not render in time (last: ${JSON.stringify(last)})`);
}

// 取景：视口窄于 1024 时 Studio 按手机布局默认放大，只拍到半身，
// 所以录制前用演示桥把取景拉远（zoom < 1），让全身居中。
export async function frameCharacter(page, zoom) {
  await page.evaluate((z) => window.__studioDemo.setRenderView(z, 0, 0.02), zoom);
  await page.evaluate(() => window.__studioDemo.setCursorTarget(0, 0));
  await page.waitForTimeout(1200);
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const off = document.createElement('canvas');
    off.width = 216; off.height = 288;
    const ctx = off.getContext('2d');
    ctx.drawImage(canvas, 0, 0, 216, 288);
    const d = ctx.getImageData(0, 0, 216, 288).data;
    let minX = 216, maxX = -1, minY = 288, maxY = -1, opaque = 0;
    for (let y = 0; y < 288; y++) for (let x = 0; x < 216; x++) {
      if (d[(y * 216 + x) * 4 + 3] > 10) {
        opaque++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    return { minX, maxX, minY, maxY, opaquePct: (opaque / (216 * 288) * 100).toFixed(1) };
  });
}

// ---------------------------------------------------------------------------
// 关键帧与插值
// ---------------------------------------------------------------------------
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (t) => t * t * (3 - 2 * t); // smoothstep

function mixParams(a, b, t) {
  const out = {};
  for (const k of Object.keys(a)) out[k] = lerp(a[k], b[k] ?? a[k], t);
  return out;
}

// 一次眨眼：睁 -> 闭（0.12s 后）-> 睁（0.28s 后）
function blinkKeys(t0) {
  return [
    { at: t0, params: { ...NEUTRAL, ParamEyeLOpen: 1, ParamEyeROpen: 1 } },
    { at: t0 + 0.12, params: { ...NEUTRAL, ParamEyeLOpen: 0, ParamEyeROpen: 0 } },
    { at: t0 + 0.28, params: { ...NEUTRAL, ParamEyeLOpen: 1, ParamEyeROpen: 1 } },
  ];
}

// 按动作定义生成关键帧 [{at: 秒, params: 完整参数快照}]
export function buildKeyframes(motion) {
  const D = motion.duration;
  switch (motion.type) {
    case 'idle': {
      const blinkAt = Math.min(motion.blinkAt ?? 1.6, D - 0.3);
      return [
        { at: 0, params: { ...NEUTRAL, ParamAngleY: 0.06, ParamBodyAngleY: 0.03 } },
        ...blinkKeys(blinkAt).map((k) => ({ at: k.at, params: { ...k.params, ParamAngleY: 0.02, ParamBodyAngleY: 0.01 } })),
        { at: D, params: { ...NEUTRAL, ParamAngleY: -0.05, ParamBodyAngleY: -0.02 } },
      ];
    }
    case 'talk': {
      const visemes = motion.visemes ?? ['A', 'I', 'U', 'E', 'O'];
      const slot = (D - 0.3) / visemes.length;
      const keys = [{ at: 0, params: { ...NEUTRAL, ...VISEMES.REST } }];
      visemes.forEach((v, i) => {
        const t0 = 0.3 + i * slot;
        const vis = VISEMES[v] ?? VISEMES.REST;
        keys.push({ at: t0, params: { ...NEUTRAL, ...vis } });
        keys.push({ at: t0 + slot * 0.6, params: { ...NEUTRAL, ...vis } });
        keys.push({ at: t0 + slot * 0.83, params: { ...NEUTRAL, ...VISEMES.REST } });
      });
      keys.push({ at: D, params: { ...NEUTRAL, ...VISEMES.REST } });
      return keys;
    }
    case 'expression': {
      const preset = PRESETS[motion.preset] ?? PRESETS.happy;
      const target = { ...NEUTRAL, ...(motion.params ?? preset) };
      const rise = Math.min(0.5, D * 0.25);
      const fall = D - Math.min(0.4, D * 0.2);
      return [
        { at: 0, params: { ...NEUTRAL } },
        { at: rise, params: target },
        { at: fall, params: target },
        { at: D, params: { ...NEUTRAL } },
      ];
    }
    case 'blink': {
      return [
        { at: 0, params: { ...NEUTRAL, ParamEyeLOpen: 1, ParamEyeROpen: 1 } },
        { at: D * 0.29, params: { ...NEUTRAL, ParamEyeLOpen: 0, ParamEyeROpen: 0 } },
        { at: D * 0.5, params: { ...NEUTRAL, ParamEyeLOpen: 1, ParamEyeROpen: 1 } },
        { at: D, params: { ...NEUTRAL, ParamEyeLOpen: 1, ParamEyeROpen: 1 } },
      ];
    }
    case 'custom': {
      return (motion.keyframes ?? []).map((k) => ({ at: k.at, params: { ...NEUTRAL, ...(k.params ?? {}) } }));
    }
    default:
      throw new Error(`unknown motion type: ${motion.type}`);
  }
}

// ---------------------------------------------------------------------------
// 逐帧抓取：按帧率采样关键帧插值，驱动演示桥，抓 canvas 透明 PNG。
// ---------------------------------------------------------------------------
export async function captureFrame(page, outDir, name, idx) {
  const dataUrl = await page.evaluate(() => document.querySelector('canvas').toDataURL('image/png'));
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
  const file = path.join(outDir, `${name}_${String(idx).padStart(4, '0')}.png`);
  fs.writeFileSync(file, buf);
  return buf.length;
}

export async function runSegment(page, { name, duration, fps, keyframes, outDir }) {
  const total = Math.round(duration * fps);
  const frameMs = 1000 / fps;
  console.log(`--- ${name}: ${total} frames (${duration}s @ ${fps}fps) ---`);
  const sizes = [];
  for (let i = 0; i < total; i++) {
    const t = i / fps;
    let k0 = keyframes[0], k1 = keyframes[keyframes.length - 1];
    for (let j = 0; j < keyframes.length - 1; j++) {
      if (t >= keyframes[j].at && t <= keyframes[j + 1].at) { k0 = keyframes[j]; k1 = keyframes[j + 1]; break; }
    }
    const span = (k1.at - k0.at) || 1;
    const params = mixParams(k0.params, k1.params, smooth(clamp01((t - k0.at) / span)));
    await page.evaluate((p) => window.__studioDemo.setMockTracking({ enabled: true, params: p }), params);
    await page.waitForTimeout(frameMs);
    sizes.push(await captureFrame(page, outDir, name, i));
  }
  console.log(`  ${name} done, ${total} frames, avg ${(sizes.reduce((a, b) => a + b, 0) / sizes.length / 1024).toFixed(0)} KB/frame`);
  return total;
}

// ---------------------------------------------------------------------------
// ffmpeg：逐帧 PNG -> MP4 预览。
// 透明帧合成在 #2A2B42 深色底上（与 2026-12-11 原样本预览一致），H.264 + faststart。
// ---------------------------------------------------------------------------
function runCmd(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${err.slice(-800)}`))));
  });
}

export async function makeMotionMp4({ framesDir, name, fps, crf, width, height, outFile }) {
  const files = fs.readdirSync(framesDir).filter((f) => f.startsWith(`${name}_`) && f.endsWith('.png')).sort();
  if (files.length === 0) return null;
  const dur = (files.length / fps).toFixed(3);
  const pattern = path.join(framesDir, `${name}_%04d.png`);
  await runCmd('ffmpeg', [
    '-y', '-v', 'error',
    '-framerate', String(fps), '-i', pattern,
    '-f', 'lavfi', '-t', dur, '-i', `color=c=0x2a2b42:s=${width}x${height}:r=${fps}`,
    '-filter_complex', '[1:v][0:v]overlay=0:0,format=yuv420p',
    '-c:v', 'libx264', '-crf', String(crf), '-movflags', '+faststart',
    '-t', dur, outFile,
  ]);
  return { name, frames: files.length, outFile };
}

export async function concatPreview(mp4s, outFile) {
  const listFile = path.join(path.dirname(outFile), 'concat.txt');
  fs.writeFileSync(listFile, mp4s.map((f) => `file '${f}'`).join('\n') + '\n');
  await runCmd('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', outFile]);
}

// 从帧文件名自动识别动作名：<动作>_<4 位序号>.png
export function detectMotions(framesDir) {
  const names = new Set();
  for (const f of fs.readdirSync(framesDir)) {
    const m = f.match(/^(.+)_\d{4}\.png$/);
    if (m) names.add(m[1]);
  }
  return [...names].sort();
}
