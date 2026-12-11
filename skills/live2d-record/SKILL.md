---
name: live2d-record
description: 把 langcore-live2d-studio 里的 Live2D 角色录成逐帧透明 PNG + MP4 预览，供 Godot galgame 当 AnimatedSprite2D 素材用。当用户要给游戏角色录待机、眨眼、说话口型、表情动画，或要把一个 langcore 格式模型（rig.json + parts/）转成 Godot 可用的逐帧素材时使用。
---

# Live2D 录制（langcore → Godot 逐帧素材）

## 什么时候用

- 用户有一个 langcore 格式的 Live2D 模型（`rig.json` + `parts/*.png`），想把它录成动画素材放进 Godot 视觉小说。
- 用户要的动画是：待机呼吸、眨眼、说话口型、表情切换，或自定义动作。
- 不适用：实时 Live2D（那是 gd_cubism + `.moc3` 的路子，不在这里）；角色拆件（Nano Banana 3 拆件是另一个流程，不在这里）；没有 langcore 格式模型的角色（先做拆件和绑定）。

## 前置条件

- Node.js ≥ 20，npm 可用；ffmpeg 可用（合成 MP4 预览）。
- 已构建好的 langcore-live2d-studio 产物（`dist/` 目录，含 `index.html`）。
- 模型目录：含 `rig.json` + `parts/*.png`，格式与 langcore 示例模型一致。
- 无头 Chrome / Chromium：优先用 Playwright 自带的；下载失败时改用 Chrome for Testing 的 `chrome-headless-shell`，路径传给 `--chrome`。
- 模型必须是用户自己的或有使用权的。**不要用 langcore 仓库自带的示例角色美术进游戏**（CC BY-NC-ND 4.0，非商业）；自带示例模型只用来验证流程。

## 输入输出

- 输入：`--studio`（Studio 构建产物目录）、`--model`（模型目录）、动作列表（命令行或 `config.json`）。
- 输出（`--out` 目录）：逐帧透明 PNG（`<动作>_<4 位序号>.png`）+ 各段 MP4 预览 + 总预览 `preview.mp4`。
- 帧率、分辨率、输出目录、取景缩放均可配，见项目 README。

## 步骤

1. **打开项目**：在 Agent 工具里打开 `live2d-recorder/`，确认 `package.json`、`config.example.json`、`README.md` 都在。
2. **装依赖**：终端跑 `npm install`。装完确认 `node_modules/playwright` 存在。
3. **准备输入**：确认 Studio 构建产物目录和模型目录的路径；复制 `config.example.json` 为 `config.json`，把 `studio`、`model`、`out` 改成实际路径，按需改 `motions`（动作名、类型、时长）。
4. **先验证再录制**：跑 `node src/verify.mjs --config config.json`。验证只确认一件事：模型加载后画布里确实渲染出了角色（中心区域不透明），并保存一张截图。不通过时先检查模型目录（`rig.json`、`parts/` 是否齐全）和 Studio 产物，再看截图定位问题。
5. **录制**：跑 `node src/record.mjs --config config.json`。脚本会在本地 127.0.0.1 起一个静态服务器 serving Studio 产物，用无头 Chrome 打开，通过 Studio 的演示桥按动作定义驱动表情、口型、视线，逐帧抓取画布保存透明 PNG，跑完再用 ffmpeg 合成 MP4 预览。软件 WebGL 渲染比较慢，151 帧约 5 分钟，按这个速度估算，不要中途打断。
6. **核对产出**：检查 `out/` 目录——每个动作的帧数是否与 `时长 × 帧率` 相符；抽查几帧（待机、口型张开、表情、闭眼）确认角色完整、背景透明；播一下 `preview.mp4` 看整体效果。
7. **导进 Godot**：逐帧 PNG → Godot `SpriteFrames` → `AnimatedSprite2D`；对话时播说话循环，待机播待机循环，表情切换就是换动画。对话系统建议用 Dialogic 插件。

## 注意事项

- **逐帧 PNG 才是进游戏的素材**，MP4 只是预览。Godot 原生视频只支持 Ogg Theora，不要拿 MP4 直接当游戏内视频。
- 视口窄于 1024 时 Studio 会按手机布局放大，只拍到半身——录制前要把取景拉远（默认 `--zoom 0.72`），确认全身居中再录。
- 静态服务器返回的 `/api/presence`（501）、`/api/iphone/status`（404）报错与渲染无关，可忽略。
- 录制时控制分辨率和帧数（立绘 864×1152、12–15fps、循环 2–3 秒即可），逐帧 PNG 体积较大，进 Godot 前可压成 WebP 或打纹理图集。
- 录制脚本不要写死任何模型路径或角色名；新角色只换 `--model` 和配置文件即可。
- 遇到 Playwright 浏览器下载失败，改用 Chrome for Testing 的 `chrome-headless-shell`（curl 断点续传），不要反复重试下载。
- 安全红线：不要把仓库自带的示例角色美术打包进任何交付物；不要动用户的 Google / Gemini 账号；不要联网调用图像生成服务。

## 常用命令

```bash
npm install
node src/verify.mjs --config config.json
node src/record.mjs --config config.json
# 临时改参数不用改配置文件：
node src/record.mjs --studio <dist> --model <模型目录> --out ./output --fps 12 --size 864x1152
```
