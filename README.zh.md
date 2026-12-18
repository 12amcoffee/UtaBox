<div align="center">

<img src="web/public/logo.png" alt="UtaBox Logo" width="96" height="96" />

# UtaBox — 开源本地 AI 卡拉 OK 与家庭 KTV 点歌系统

**支持 YouTube、B 站（Bilibili）、Nicokara 及本地曲库，自带日语汉字上方假名、中文汉字上方拼音、本地 AI 人声消除和手机浏览器远程点歌。**

[English](README.md) | [日本語](README.ja.md) | 中文

[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2F%20Intel-000000?logo=apple&logoColor=white)](#方案-amacos-桌面应用推荐)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](#方案-b从源码运行macos--linux)
[![React](https://img.shields.io/badge/React-18%20%2B%20Vite-61DAFB?logo=react&logoColor=black)](#技术栈)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

适用于 macOS 和 Linux 的免费、本地优先、免订阅 **KaraFun** / **Youka** 开源替代品。

[下载 macOS 应用](#方案-amacos-桌面应用推荐) · [为什么做 UtaBox？](#为什么做-utabox) · [主要功能](#主要功能) · [快速开始](#快速开始) · [常见问题](#常见问题) · [致谢](#致谢)

</div>

<p align="center">
  <img src="docs/screenshots/tv-stage.png" alt="UtaBox 电视播放端（MV 背景与日语汉字上方假名同步歌词）" width="840" />
</p>

### 手机远程点歌遥控器

<p align="center">
  <img src="docs/screenshots/mobile-remote.png" alt="UtaBox 手机浏览器远程遥控器" width="320" />
</p>

### 主页与二维码扫码配对

<p align="center">
  <img src="docs/screenshots/home.png" alt="UtaBox 主页与扫码配对" width="840" />
</p>

### 本地曲库与文件夹扫描

<p align="center">
  <img src="docs/screenshots/library.png" alt="UtaBox 本地曲库与文件夹扫描" width="840" />
</p>

---

## 为什么做 UtaBox？

做这个项目的起因很直接：现在大多数卡拉 OK 软件在日语和中文歌词上都很别扭，要么只给纯汉字（不熟悉日语的话根本跟不上），要么整段替换成罗马音，原来的字都没了。UtaBox 把**日语汉字上方的假名注音（Furigana）**和**中文汉字上方的拼音**做成原生同步字幕，同时配齐了全屏电视端、扫码即用的**手机远程点歌遥控器**、实时升降调和本地 AI 人声消除。

聚会唱 K 时，如果每首歌都要等一两分钟做 AI 伴奏分离会很扫兴，所以 UtaBox 把音频处理拆成了两步：

| 阶段 | 工作方式 | 等待时间 | 适用场景 |
|---|---|---|---|
| **Stage 1（秒开即唱）** | 通过 HTTP Range 流式播放，在浏览器里用 Web Audio DSP 实时消人声（保留 180Hz 以下低频），并支持 `AudioWorklet` 实时升降调。 | 几秒钟 | 聚会即点即唱、快速试歌 |
| **Stage 2（Studio AI）** | 后台在本地运行 **Demucs** 分离干净的伴奏和人声轨道，用 **faster-whisper** 做逐字歌词对齐，并提取音准引导线*（音准检测与评分功能开发中）*。 | 后台静默处理 | 追求干净伴奏、日常练歌 |

---

## 主要功能

### 汉字上方注音与逐字歌词同步
- 日语歌词通过 `fugashi` 和 `unidic_lite` 在汉字正上方显示假名（Furigana），也可以按需打开罗马音；对于歌词里特殊的汉字读法，可以开启可选的 LLM 读音校对。
- 中文歌词通过 `pypinyin` 在汉字上方显示带声调的拼音。
- 自动抓取同步 LRC 歌词，支持单曲歌词时间偏移微调，以及 Whisper 逐字高亮。

### 电视播放端与手机遥控器（免装 App）
- 在电视、投影仪或电脑全屏打开 `/tv`，即可显示同步注音歌词、原唱/伴奏切换，以及音准引导与打分界面*（开发中）*。
- 同一个 Wi-Fi 下的手机扫一下二维码，就能在浏览器里打开 `/remote` 当作手机远程点歌遥控器（局域网内支持 `_karaoke._tcp.local.` mDNS 自动发现），可以搜歌、插队、调音调、切歌，不用装任何手机 App。
- 歌单队列、播放进度、升降调和原伴唱状态通过 WebSocket 在所有设备上实时同步。

### 多平台搜歌与区域模式
- **中国区模式（China）**内置 iTunes CN 和 B 站（Bilibili）搜索与播放。
- **全球模式（Global）**支持 iTunes + YouTube MV、YouTube 直接搜索以及 Nicokara（带/不带人声的卡拉 OK 源）。
- 支持直接粘贴视频链接；设置页里可以配置 HTTP/SOCKS 代理、上传 Netscape 格式的 `cookies.txt`，或者用内置的独立窗口登录 YouTube 解决限流验证。

### 人声消除、实时升降调与麦克风录音
- 基于自定义 Web Audio `AudioWorklet` 实现不变速实时升降调。
- 本地运行 **Demucs** 做高质量伴奏/人声分离，没有云端额度限制，缓存后可离线唱。
- 支持麦克风实时混音 DSP，并可以把演唱录下来导出。实时音准检测和打分功能目前仍在**开发中（WIP）**。

### 本地曲库与文件夹自动扫描
- 在 **Settings -> Cache directory** 指定任意文件夹后，点一下 **Scan folder**（启动时也会自动扫一次），就能把已有的 UtaBox 缓存曲目以及散落的本地文件（`.mp4`、`.mkv`、`.webm`、`.mov`、`.m4v`、`.mp3`、`.m4a`、`.wav`、`.flac`、`.ogg` 和同名 `.lrc` 歌词）直接识别进曲库。
- 内置带容量上限的 LRU 缓存管理，自动清理旧缓存时会保留已收藏的歌曲；`/library` 里会记录历史播放和最高分。

---

## 快速开始

### 方案 A：macOS 桌面应用（推荐）

UtaBox 可以打包成带菜单栏图标的 macOS 应用（`UtaBox.app`）以及内置静态 `ffmpeg` 的拖拽安装包（`UtaBox.dmg`）。

1. 前往 [GitHub Releases](https://github.com/12amcoffee/UtaBox/releases/latest) 下载 `UtaBox.dmg`（或者参考下方命令本地自行编译）。
2. 把 **UtaBox** 拖进 **Applications** 文件夹并打开。
3. 在电视或电脑上打开 TV 播放页，用手机扫码即可开始远程点歌。

> **关于安装包体积：** 目前的 DMG 内置了本地 AI 依赖（Demucs 和 faster-whisper），文件会偏大。我们正在做一个**不含内置 AI 模型的轻量版（Lite）DMG**，如果只需要 Stage 1 实时网页消人声，下载体积会小很多。

在 macOS 上自行打包 `.app` 和 `.dmg`：

```bash
./build_mac_app.sh
```

打包完成后文件会生成在 `dist/UtaBox.app` 和 `dist/UtaBox.dmg`。

### 方案 B：从源码运行（macOS / Linux）

前置依赖：**Python 3.11+**、**Node.js 20+**、[uv](https://docs.astral.sh/uv/)、`ffmpeg` 和 `yt-dlp`：

```bash
brew install ffmpeg yt-dlp
```

安装前后端依赖：

```bash
cd server && uv sync --dev
cd ../web && npm install
```

构建前端并用单端口（`8000`）启动全部页面（`/`、`/tv`、`/remote`、`/library`、`/settings`）：

```bash
cd web && npm run build
cd ../server && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

在本机访问 `http://127.0.0.1:8000/`，或扫设置页的二维码用手机打开遥控器。

开发模式（支持热重载）：

```bash
# 终端 1：FastAPI 后端 (:8000)
cd server && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000

# 终端 2：Vite 前端 (:5173，自动代理 /api 和 /ws)
cd web && npm run dev
```

## 连接电视与家庭 KTV 音响设备

你可以直接在电脑上唱，也可以把 UtaBox 接到客厅电视、回音壁，或者带无线麦克风的家庭 KTV 音响系统上：

1. **把画面投到电视或投影仪**
   - **HDMI / USB-C 有线直连（推荐）：** 用 HDMI 线把 Mac 或 Linux 电脑直接连到电视或功放，画面和歌词零延迟。打开 `http://127.0.0.1:8000/tv`（或点主页的 **Open TV player**），再点右上角全屏按钮即可。
   - **AirPlay / 无线投屏：** 把 Mac 屏幕镜像或扩展到 Apple TV / 支持 AirPlay 2 的电视。*(如果接了麦克风实时唱歌，建议用有线 HDMI，无线投屏会有轻微声音延迟。)*
   - **电视盒子 / 另一台设备浏览器：** 如果电视上接了其他电脑或机顶盒，也可以在同一个 Wi-Fi 下用浏览器打开 `http://<主机局域网IP>:8000/tv`。
2. **连接音响与音频输出**
   - 在系统声音设置里把输出设备选为电视、回音壁、功放或 PA 音箱（走 HDMI、3.5mm 音频线或 USB 声卡）。
   - 用麦克风实时演唱时尽量不要用蓝牙音箱，蓝牙传输延迟会导致人声和伴奏不同步。
3. **接入麦克风**
   - **外接前级效果器 / 无线麦接收机（最适合聚会 K 歌）：** 把电脑的伴奏音频（HDMI 或音频线）和无线/有线麦克风一起接入 KTV 效果器或有源音箱；此时保持 UtaBox 电视端上的 **Mic** 按钮关闭即可，由硬件效果器负责零延迟人声混响与放大。
   - **USB 麦克风 / 声卡直连电脑（极简方案）：** 把 USB 麦或声卡插到电脑上，点亮电视端（`/tv`）右上角的 **Mic** 按钮，并在 **Solo / Settings** 里调好增益和混响，UtaBox 会直接在网页端把你的人声和伴奏混在一起输出。
4. **手机扫码点歌**
   - 同一个 Wi-Fi 下的手机用相机扫电视端或主页上的二维码，就能直接打开手机远程点歌遥控器。

## 技术栈

| 层级 | 技术选型 |
|---|---|
| 后端 | Python 3.11+, FastAPI, Uvicorn, WebSockets, SQLite (`aiosqlite`), Zeroconf |
| 前端 | React 18, TypeScript, Vite, Tailwind CSS, Web Audio API (`AudioWorklet`) |
| AI 与歌词 | Demucs, faster-whisper, `fugashi` + `unidic_lite`, `pykakasi`, `pypinyin` |
| 媒体与打包 | `yt-dlp`, FFmpeg, PyInstaller, `rumps`（macOS 菜单栏） |

## 常见问题

<details>
<summary><strong>macOS 打开时提示“此应用可能存在风险”、“Apple 无法验证是否包含恶意软件”或“已损坏，无法打开”</strong></summary>

由于 UtaBox 是开源项目，安装包采用本地临时签名（ad-hoc），没有购买付费的 Apple Developer ID，因此从网上下载的 `.dmg` 首次打开时会触发 macOS Gatekeeper 拦截。

解决方法：
1. 先尝试打开一次 **UtaBox**，随后打开 **系统设置 -> 隐私与安全性**，点击 **仍要打开**。
2. 或者把 **UtaBox.app** 拖进 **Applications** 后，在终端执行下面这行命令移除隔离标记：

```bash
xattr -cr /Applications/UtaBox.app
```

</details>

<details>
<summary><strong>手机扫码后连不上遥控器怎么办？</strong></summary>

1. 确认手机和电脑连接在同一个 Wi-Fi 下（不要用开启了设备隔离的访客网络）。
2. 在 macOS 的 **系统设置 -> 隐私与安全性 -> 本地网络** 中，确认已允许 **UtaBox** 访问本地网络。
3. 如果电脑开了系统防火墙，请放行 `8000` 端口的入站连接。

</details>

<details>
<summary><strong>朋友点歌需要在手机上装 App 吗？</strong></summary>

不需要。连到同一个 Wi-Fi 后扫一下二维码，手机自带浏览器直接就能点歌和控场。

</details>

<details>
<summary><strong>没有网络或者想唱自己电脑里的 MP4 / MP3 可以吗？</strong></summary>

可以。缓存过的歌支持完全离线播放；你也可以把本地的音视频文件（以及同名的 `.lrc` 歌词文件）放进曲库文件夹，点一下 **Library** 或 **Settings** 里的扫描就会自动导入。

</details>

<details>
<summary><strong>普通的 MV 能消除原唱吗？</strong></summary>

可以。Stage 1 会在浏览器里实时消除居中人声并保留低音；想要更干净的伴奏，点一下 **Studio AI** 就能在本地用 Demucs 拆出独立的伴奏轨和人声轨。

</details>

<details>
<summary><strong>YouTube 提示需要登录或抓取失败怎么办？</strong></summary>

在 **Settings** 上传 Netscape 格式的 `cookies.txt`，或者直接用内置的独立窗口登录 YouTube 账号；需要的话也可以配置 HTTP/SOCKS 代理。

</details>

<details>
<summary><strong>为什么第一次跑 Studio AI 会比较慢或 CPU 占用高？</strong></summary>

Demucs 和 faster-whisper 第一次使用时需要下载模型权重并在本机运算。处理期间不影响你用 Stage 1 直接开唱；如果不需要自动分离，也可以在 **Settings** 里关闭。

</details>

<details>
<summary><strong>启动时提示 8000 端口被占用</strong></summary>

先退出已经在后台运行的 UtaBox（可以通过菜单栏图标或页面右上角的 **Quit** 按钮关闭）。从源码启动时也可以加上 `--port 8080` 换一个端口。

</details>

## 运行测试

```bash
cd server
uv run pytest -v
```

## 致谢

UtaBox 的实现离不开下面这些开源项目：

- **音频与 AI：** [Demucs](https://github.com/facebookresearch/demucs) (MIT)、[faster-whisper](https://github.com/SYSTRAN/faster-whisper) (MIT)、[FFmpeg](https://ffmpeg.org/) (LGPL/GPL)、[imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) (BSD-2-Clause)、[yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense)、[ytmusicapi](https://github.com/sigma67/ytmusicapi) (MIT)
- **歌词与注音：** [LRCLIB](https://lrclib.net/)（开源同步歌词库）、[fugashi](https://github.com/polm/fugashi) (MIT)、[unidic-lite](https://github.com/polm/unidic-lite)、[pykakasi](https://codeberg.org/miurahr/pykakasi) (GPL-3.0)、[pypinyin](https://github.com/mozillazg/python-pinyin) (MIT)
- **服务端与前端：** [FastAPI](https://github.com/fastapi/fastapi) (MIT)、[Uvicorn](https://github.com/encode/uvicorn) (BSD-3-Clause)、[aiosqlite](https://github.com/omnilib/aiosqlite) (MIT)、[python-zeroconf](https://github.com/python-zeroconf/python-zeroconf) (LGPL-2.1)、[React](https://github.com/facebook/react) (MIT)、[Vite](https://github.com/vitejs/vite) (MIT)、[Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) (MIT)、[Lucide](https://github.com/lucide-icons/lucide) (ISC)、[node-qrcode](https://github.com/soldair/node-qrcode) (MIT)
- **macOS 打包：** [PyInstaller](https://github.com/pyinstaller/pyinstaller)、[rumps](https://github.com/jaredks/rumps) (BSD-3-Clause)

## 开源协议

UtaBox 使用 **GNU General Public License v3.0 (GPL-3.0)** 协议开源，完整条款见 [LICENSE](LICENSE)。
