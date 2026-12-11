# live2d-recorder

把 [langcore-live2d-studio](https://github.com/Misakago/langcore-live2d-studio) 里的 Live2D 角色录成**逐帧透明 PNG + MP4 预览**，供 Godot 视觉小说（galgame）当 `AnimatedSprite2D` / `SpriteFrames` 素材用。

原理：用 Playwright 驱动无头 Chrome（软件 WebGL）打开本地构建好的 Studio，通过 Studio 暴露的演示桥（`window.__studioDemo`）按脚本驱动表情、口型、视线和动作，逐帧抓取画布，保存为带 alpha 通道的透明 PNG；再用 ffmpeg 合成一份 MP4 预览。

> **项目状态（2026-12-11）**：已完成。核心录制脚本 `src/record.mjs`、`src/verify.mjs`、`src/preview.mjs` 已写好并用自带示例模型验证通过：151 帧（待机 43 / 说话 58 / 开心 36 / 眨眼 14）与 2026-12-11 原样本一致，逐帧透明 PNG + 各段 MP4 + 总预览均已产出，见下方“验证记录”。

## 能做什么

- 接受任意 **langcore 格式模型**：一个目录里有 `rig.json` + `parts/*.png` 即可，不写死任何示例角色。
- 动作可配置：待机、眨眼、说话口型、表情，支持自定义动作和时长。
- 输出可配置：帧率、分辨率、输出目录；产出逐帧透明 PNG + 合成 MP4 预览。
- 配置文件：常用参数写进 `config.json`，不用每次敲命令行。

## 模型是怎么加载的

录制脚本自己起一个本地静态服务器（127.0.0.1）：根目录 serving Studio 构建产物（`dist/`），同时把 `--model` 指定的模型目录覆盖到 `/model/` 路径上。因为 Studio 默认角色的 `assetBase` 就是 `./model`，rig 由 `fetch('./model/rig.json')` 加载，所以这样一覆盖，Studio 就会把任意 langcore 格式模型当作默认角色加载——不用改 Studio 代码，也不用写死任何示例角色。动作预设（待机/口型/表情用的参数名）按 langcore rig 的参数方案写，凡是由 langcore 流程（`scripts/process_rig.mjs`）生成的 rig 都适用。

## 不能做什么（红线）

- **不附带任何角色美术**。langcore 仓库自带的示例角色是 CC BY-NC-ND 4.0，不能商用、不能放进游戏；本工具只接受用户提供的模型路径，录制前请确认模型是你自己的或有使用权。
- 不碰用户的 Google / Gemini 账号，不联网调用任何图像生成服务。角色拆件（Nano Banana 3）是另一个步骤，不在本项目里。
- 不改动 langcore 仓库本身。本工具只读取已构建好的 Studio 产物（`dist/`）和模型目录。

## 安装前提

| 工具 | 要求 | 说明 |
|---|---|---|
| Node.js | ≥ 20（实测 24.22.1） | 录制脚本运行环境 |
| npm | 随 Node 自带（实测 10.9.4） | 装依赖用 |
| Chrome / Chromium（无头） | Chrome Headless Shell 或 Chromium | 渲染 WebGL2 画面；见下方“浏览器”一节 |
| ffmpeg | 8.x（实测 8.1.2） | 把逐帧 PNG 合成 MP4 预览 |
| langcore-live2d-studio | 已构建的 `dist/` | 渲染引擎；模型通过 `--model` 传入，不依赖仓库里的示例模型 |

### 浏览器

录制脚本优先用 Playwright 自带的 Chromium。如果下载失败（本机曾遇到 Microsoft CDN 大文件流中途断开），改用 [Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/) 的官方 JSON 查准确地址，用 `curl -C -` 断点续传下载 `chrome-headless-shell`，解压后把路径传给 `--chrome`。实测版本：Chrome Headless Shell 160.0.8195.19，约 131 MB。

### 装依赖

```bash
cd live2d-recorder
npm install
```

## 用法

### 最简用法（命令行）

```bash
node src/record.mjs \
  --studio /path/to/langcore-live2d-studio/dist \
  --model /path/to/your-model \
  --out ./output \
  --fps 12 --size 864x1152
```

默认录制 4 个动作：`idle`（待机）、`talk`（说话口型）、`happy`（开心表情）、`blink`（眨眼）。

### 用配置文件

```bash
cp config.example.json config.json
# 按自己的模型路径、动作改 config.json
node src/record.mjs --config config.json
```

命令行参数会覆盖配置文件里的同名项。

### 全部参数

| 参数 | 说明 | 默认值 |
|---|---|---|
| `--studio <dir>` | 已构建的 langcore Studio 产物目录（含 `index.html` 的 `dist/`） | 必填 |
| `--model <dir>` | 模型目录，含 `rig.json` + `parts/*.png` | 必填 |
| `--out <dir>` | 输出目录 | `./output` |
| `--config <file>` | 配置文件（JSON） | 无 |
| `--motions <list>` | 动作列表，逗号分隔，如 `idle,talk,happy,blink`；或用 `--motions-file` 指定动作定义文件 | `idle,talk,happy,blink` |
| `--fps <n>` | 帧率 | `12` |
| `--size <WxH>` | 画布分辨率，如 `864x1152` | `864x1152` |
| `--chrome <path>` | 无头 Chrome / Chromium 可执行文件路径 | Playwright 自带 Chromium |
| `--port <n>` | 本地静态服务器端口（127.0.0.1） | `8080` |
| `--zoom <n>` | 取景缩放（小于 1 为拉远，拍全身） | `0.72` |
| `--no-preview` | 只出逐帧 PNG，不合成 MP4 预览 | 默认合成预览 |

### 动作定义

动作在配置文件 `motions` 数组里定义，每项至少有 `name`（输出文件名前缀）和 `type`：

| type | 含义 | 常用字段 |
|---|---|---|
| `idle` | 待机：呼吸、轻微头部摆动，中途眨一次眼 | `duration`（秒）、`blinkAt`（第几秒眨眼） |
| `talk` | 说话口型：按顺序循环口型 | `duration`、`visemes`（如 `["A","I","U","E","O"]`） |
| `expression` | 表情：从中性渐变到目标表情再回落 | `duration`、`preset`（如 `happy`；也可自定义参数） |
| `blink` | 单独一次完整眨眼 | `duration` |
| `custom` | 自定义：直接给关键帧（时间 → 参数快照），适合特殊动作 | `duration`、`keyframes` |

预设表情（`preset`）目前有 `happy`（开心）。以后加新表情只需在配置里加一项，不用改脚本。

### 输出

```
output/
├── idle_0000.png ... idle_0042.png    # 待机逐帧（透明 PNG）
├── talk_0000.png ... talk_0057.png    # 说话逐帧
├── happy_0000.png ... happy_0035.png  # 表情逐帧
├── blink_0000.png ... blink_0013.png  # 眨眼逐帧
├── idle.mp4  talk.mp4  happy.mp4  blink.mp4   # 各段 MP4 预览
└── preview.mp4                          # 全部拼起来的总预览
```

- 逐帧 PNG：带 alpha 通道的透明图，可直接进 Godot `SpriteFrames`。
- MP4 预览：H.264 + faststart，仅供看效果，不进游戏（Godot 原生视频只支持 Ogg Theora，逐帧更稳）。
- 帧命名：`<动作>_<4 位序号>.png`，序号从 0 开始，按时间顺序。

### 先验证再录制

```bash
node src/verify.mjs --studio <dist> --model <模型目录> --chrome <路径>
```

验证只做一件事：把模型加载起来，确认画布里确实渲染出了角色（中心区域不透明），再截图保存。验证通过再跑录制，省得录一堆空帧。验证不通过时先检查模型目录（`rig.json` 路径、`parts/` 是否齐全）和 Studio 构建产物。

### 录完导进 Godot

1. 把某段动作的逐帧 PNG 导进 Godot：`SpriteFrames` → 新建动画 → 把帧拖进去，帧率按录制帧率设。
2. 挂到 `AnimatedSprite2D` 上播放。对话时播 `talk` 循环，待机播 `idle` 循环，表情切换就是换动画。
3. 对话系统建议用 **Dialogic** 插件（Godot 做视觉小说的标准对话插件）。

文件体积提示：逐帧 PNG 比较大，录制时控制分辨率和帧数（立绘 864×1152、12–15fps、循环 2–3 秒即可）；进 Godot 前可压成 WebP 或打纹理图集。

## 实测参考（2026-12-11，用自带示例模型验证流程时）

- `npm install`：158 个包，约 2 分钟，`node_modules` 约 492 MB。
- 构建 langcore：约 14 秒，`dist` 约 42 MB。
- 录制 151 帧（待机 43 + 说话 58 + 开心 36 + 眨眼 14，12fps，864×1152）：实际耗时约 5 分钟（软件 WebGL 渲染慢，名义 13 秒素材）。录自己的角色也按这个速度估算。
- 逐帧总量约 88 MB；总预览 `preview.mp4` 约 1.4 MB。

已知坑（已解决，写进脚本逻辑里了）：
- 视口窄于 1024 时 Studio 会按手机布局默认放大，只拍到半身——录制前用演示桥的取景接口拉远（默认 `--zoom 0.72`），全身居中。
- 静态服务器不支持的 `/api/presence`（501）、`/api/iphone/status`（404）报错与渲染无关，可忽略。

## 在 Anti-Gravity 里怎么用

Anti-Gravity（或任何 Agent 编码工具）打开这个项目就能用，步骤：

1. **打开项目**：在 Anti-Gravity 里打开 `live2d-recorder/` 文件夹。
2. **装依赖**：终端跑 `npm install`（需要 Node ≥ 20）。
3. **准备模型和 Studio**：准备好两样东西——① 已构建的 langcore Studio（`dist/` 目录）；② 你的模型目录（`rig.json` + `parts/*.png`）。模型目录可以是任何 langcore 格式的模型，不限来源。
4. **改配置**：复制 `config.example.json` 为 `config.json`，把 `studio`、`model`、`out` 改成你的实际路径，按需改动作列表。
5. **先验证**：跑 `npm run verify`（或 `node src/verify.mjs --config config.json`），确认角色渲染正常。
6. **录制**：跑 `npm run record`（或 `node src/record.mjs --config config.json`），等跑完去 `out/` 目录取逐帧 PNG 和 MP4 预览。
7. **导进 Godot**：按上面“录完导进 Godot”一节操作。

也可以让 Agent 直接按 `skills/live2d-record/SKILL.md` 跑完整流程——那份 Skill 就是写给 Agent 看的操作手册。

## 验证记录（2026-12-11，用自带示例模型，仅验证流程）

- `npm run verify` 通过：模型正常渲染，中心区域不透明 88.3%，取景全身居中。
- `npm run record` 产出 151 帧，与 2026-12-11 原样本完全一致：待机 43、说话 58、开心 36、眨眼 14，均为 864×1152 透明 PNG；各段 MP4 + 总预览 `preview.mp4`（12.6s，H.264）均已合成。
- 动画抽查通过：眨眼开合眼部区域 19.4% 像素变化、说话口型嘴部 41.9% 变化、开心表情脸颊 33.8% 变化；抽查帧角落全透明、中心不透明。
- 耗时：151 帧约 5 分钟（软件 WebGL 渲染慢，名义 13 秒素材）。

## 许可证

- 本项目代码：MIT（工具本身）。
- 注意：langcore-live2d-studio 的代码是 AGPL-3.0，仓库自带的示例角色美术是 CC BY-NC-ND 4.0——本项目不包含、不分发这些内容，只调用你提供的 Studio 构建产物和模型。商用前请自行核对 langcore 的授权条款。
