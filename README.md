<div align="center">

<img src="web/public/logo.png" alt="UtaBox Logo" width="96" height="96" />

# UtaBox — Self-Hosted AI Karaoke Studio & Home KTV

**Turn YouTube, Bilibili, Nicokara, or local songs into synced karaoke with Furigana above Kanji, Pinyin above Hanzi, local AI vocal removal, and a browser-based phone remote control.**

English | [日本語](README.ja.md) | [中文](README.zh.md)

[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%2F%20Intel-000000?logo=apple&logoColor=white)](#option-a-macos-desktop-app-recommended)
[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](#option-b-run-from-source-macos--linux)
[![React](https://img.shields.io/badge/React-18%20%2B%20Vite-61DAFB?logo=react&logoColor=black)](#tech-stack)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

Free, local-first, no-subscription alternative to **KaraFun** and **Youka** for macOS and Linux.

[Download macOS App](#option-a-macos-desktop-app-recommended) · [Why UtaBox?](#why-utabox) · [Features](#features) · [Quick Start](#quick-start) · [FAQ](#faq) · [Credits](#credits)

</div>

<p align="center">
  <img src="docs/screenshots/tv-stage.png" alt="UtaBox TV Stage showing Furigana above Kanji lyrics over Music Video" width="840" />
</p>

### Phone Remote Control (Mobile Browser)

<p align="center">
  <img src="docs/screenshots/mobile-remote.png" alt="UtaBox Phone Remote Control on mobile browser" width="320" />
</p>

### Home & QR Pairing

<p align="center">
  <img src="docs/screenshots/home.png" alt="UtaBox Home with Now Playing and QR code pairing" width="840" />
</p>

### Library & Folder Discovery

<p align="center">
  <img src="docs/screenshots/library.png" alt="UtaBox Library with Studio AI status and folder scan" width="840" />
</p>

---

## Why UtaBox?

I built UtaBox because almost every karaoke app handles Japanese and Chinese lyrics poorly. You usually get either plain Kanji (hard to read at song speed if you are still learning) or a full block of Romaji with the original text stripped out. UtaBox puts synced ruby **Furigana directly above Kanji** and **Pinyin directly above Hanzi**, alongside a full-screen TV stage, a browser-based **phone remote control**, real-time key/pitch shifting, and local AI vocal removal.

Waiting two minutes for AI stem separation before you can sing also kills the mood at a party, so UtaBox splits audio processing into two stages:

| Stage | What it does | Typical wait | Best for |
|---|---|---|---|
| **Stage 1 (Instant)** | Streams the track over HTTP Range and runs real-time Web Audio DSP in the browser (Mid-Side vocal removal, 180Hz bass retention, and `AudioWorklet` key/pitch shifting). | A few seconds | Instant party singing and browsing new songs |
| **Stage 2 (Studio AI)** | Runs local **Demucs** vocal/instrumental stem separation, **faster-whisper** word-level lyric alignment, and pitch guide extraction *(pitch guide & scoring are a work in progress)* in the background. | Background | Clean instrumental tracks and vocal practice |

---

## Features

### Lyrics with Furigana Above Kanji and Pinyin Above Hanzi
- Japanese lyrics render with ruby Furigana above Kanji (plus optional Romaji) using `fugashi` and `unidic_lite`. An optional LLM pass can fix song-specific Kanji readings that standard dictionaries miss.
- Chinese lyrics render with tone-marked Pinyin above Hanzi via `pypinyin`.
- Synced `.lrc` lyrics are fetched automatically, with per-song timing offset controls and optional Whisper word-by-word highlighting.

### TV Stage and Phone Remote Control
- Open `/tv` on a Mac, Linux machine, or living-room display for the full-screen player, synced lyrics, vocal controls, and the pitch guide / score overlay *(work in progress)*.
- Open `/remote` on any phone on the same Wi-Fi by scanning the QR code (advertised over local mDNS as `_karaoke._tcp.local.`). Guests can search songs, edit the queue, change key, and control playback in Safari or Chrome without installing an app.
- Playback state, queues, key changes, and vocal modes stay in sync across connected screens over WebSockets.

### Multi-Source Search and Region Modes
- **Global mode** searches iTunes + YouTube music videos, YouTube directly, and Nicokara (off-vocal and on-vocal tracks).
- **China mode** switches search to iTunes CN and Bilibili.
- Direct video URLs work out of the box. Settings also include HTTP/SOCKS proxy configuration, Netscape `cookies.txt` upload, and an isolated in-app YouTube sign-in flow for rate-limited videos.

### Vocal Removal, Pitch Shifting, and Mic Recording
- Transpose any track up or down in real time with a custom Web Audio `AudioWorklet`.
- Run **Demucs** locally for clean instrumental and vocal stems with no cloud upload limits.
- Route a live microphone through Web Audio DSP and optionally record and export your performance. Real-time pitch detection and scoring are currently a **work in progress**.

### Local Library and Folder Discovery
- Point **Settings -> Cache directory** at any existing folder and click **Scan folder** (or let UtaBox scan on startup) to import cached UtaBox song folders and loose media files (`.mp4`, `.mkv`, `.webm`, `.mov`, `.m4v`, `.mp3`, `.m4a`, `.wav`, `.flac`, `.ogg`) along with matching `.lrc` sidecars.
- A smart LRU cache enforces your chosen disk quota while keeping pinned favorites intact, and tracks play history and high scores under `/library`.

---

## Quick Start

### Option A: macOS Desktop App (Recommended)

UtaBox packages as a standalone macOS menu-bar app (`UtaBox.app`) and a drag-to-Applications installer (`UtaBox.dmg`) with a bundled static `ffmpeg`.

1. Download `UtaBox.dmg` from [GitHub Releases](https://github.com/12amcoffee/UtaBox/releases/latest) (or build it from source below).
2. Drag **UtaBox** into **Applications** and open it.
3. Open the TV Stage on your display and scan the QR code to use the phone remote control.

> **Note on download size:** The current DMG bundles the local AI stack (Demucs and faster-whisper). A **Lite DMG** without bundled AI dependencies is currently being worked on to keep the installer download much smaller for users who only need Stage 1 real-time vocal removal.

To build the macOS app and DMG yourself:

```bash
./build_mac_app.sh
```

This outputs `dist/UtaBox.app` and `dist/UtaBox.dmg`.

### Option B: Run from Source (macOS / Linux)

You will need **Python 3.11+**, **Node.js 20+**, [uv](https://docs.astral.sh/uv/), `ffmpeg`, and `yt-dlp`:

```bash
brew install ffmpeg yt-dlp
```

Install backend and frontend dependencies:

```bash
cd server && uv sync --dev
cd ../web && npm install
```

Build the web UI and serve everything (`/`, `/tv`, `/remote`, `/library`, `/settings`) from a single port (`8000`):

```bash
cd web && npm run build
cd ../server && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Open `http://127.0.0.1:8000/` locally, or scan the QR code in Settings from your phone.

For development with hot reload:

```bash
# Terminal 1: FastAPI backend (:8000)
cd server && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000

# Terminal 2: Vite dev server (:5173, proxies /api and /ws)
cd web && npm run dev
```

## TV & Karaoke System Setup

You can run UtaBox on a laptop alone or hook it up to a living-room TV, soundbar, or full KTV speaker + microphone setup:

1. **Connect the TV or projector**
   - **HDMI / USB-C (Recommended):** Plug your Mac or Linux machine directly into your TV or AV receiver for zero-lag video and lyrics. Open `http://127.0.0.1:8000/tv` (or click **Open TV player**) and press the fullscreen button in the top-right bar.
   - **AirPlay / Wireless Display:** Mirror or extend your Mac display to an Apple TV or AirPlay 2 TV. *(Wired HDMI is better if you are singing with a live mic, since wireless display adds a slight audio delay.)*
   - **Smart TV or Mini-PC Browser:** If you have another device plugged into the TV on the same Wi-Fi, open `http://<your-computer-lan-ip>:8000/tv` in its browser.
2. **Route the audio**
   - Set your computer's audio output to your TV, soundbar, AV receiver, or PA speaker (via HDMI, 3.5mm line-out, or a USB audio interface).
   - Avoid Bluetooth speakers when singing live with a mic, because Bluetooth latency causes noticeable echo.
3. **Hook up microphones**
   - **External Karaoke Mixer / Wireless Mic Receiver (Best for parties):** Run your computer's audio (HDMI or line-out) and your wireless/wired microphones into your karaoke mixer or PA speaker. Leave the **Mic** toggle muted on the UtaBox TV Stage so the hardware mixer handles zero-latency vocals and echo.
   - **USB Mic or Audio Interface (All-in-One):** Plug a USB mic or audio interface into your computer, click **Mic** on the TV Stage (`/tv`), and adjust mic gain or reverb in **Solo / Settings** so UtaBox mixes your voice with the backing track.
4. **Pair phones**
   - Scan the QR code shown on the TV Stage (or on the Home page) from any phone on the same Wi-Fi to open the phone remote control.

## Tech Stack

| Layer | Stack |
|---|---|
| Backend | Python 3.11+, FastAPI, Uvicorn, WebSockets, SQLite (`aiosqlite`), Zeroconf |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, Web Audio API (`AudioWorklet`) |
| AI & Lyrics | Demucs, faster-whisper, `fugashi` + `unidic_lite`, `pykakasi`, `pypinyin` |
| Media & Packaging | `yt-dlp`, FFmpeg, PyInstaller, `rumps` (macOS menu bar) |

## FAQ

<details>
<summary><strong>macOS says "this app might be dangerous", "Apple could not verify UtaBox.app", or "is damaged" when opening</strong></summary>

UtaBox is an open-source app signed ad-hoc without a paid Apple Developer ID, so macOS Gatekeeper flags downloaded `.dmg` builds on first launch.

To open it:
1. Try opening **UtaBox**, then go to **System Settings -> Privacy & Security** and click **Open Anyway**.
2. Or remove the quarantine attribute in Terminal after dragging **UtaBox.app** into **Applications**:

```bash
xattr -cr /Applications/UtaBox.app
```

</details>

<details>
<summary><strong>The phone remote control cannot connect over Wi-Fi</strong></summary>

1. Make sure your Mac and phone are on the same Wi-Fi network (not a guest network with client isolation).
2. On macOS, open **System Settings -> Privacy & Security -> Local Network** and make sure **UtaBox** is enabled.
3. If your Mac has a firewall enabled, allow incoming connections on port `8000`.

</details>

<details>
<summary><strong>Do guests need to install anything on their phone?</strong></summary>

No. Any phone on the same Wi-Fi network can scan the QR code and use the phone remote control right in Safari or Chrome.

</details>

<details>
<summary><strong>Can I use UtaBox offline with my own MP4 or MP3 files?</strong></summary>

Yes. Songs cached by UtaBox play offline, and the folder scanner in **Library** or **Settings** imports local audio/video files (plus `.lrc` lyrics with the same filename).

</details>

<details>
<summary><strong>Can it remove vocals from regular music videos?</strong></summary>

Yes. Stage 1 strips centered vocals in real time inside the browser while keeping bass below 180Hz. When you want cleaner separation, trigger **Studio AI** to split full instrumental and vocal stems locally with Demucs.

</details>

<details>
<summary><strong>What if YouTube asks to sign in or blocks a download?</strong></summary>

Open **Settings** to upload a Netscape `cookies.txt` file, sign in through the isolated YouTube sign-in helper, or set an HTTP/SOCKS proxy.

</details>

<details>
<summary><strong>Why is the first Studio AI run slow or using high CPU?</strong></summary>

Demucs and faster-whisper download their model weights on the first run and process audio locally on your machine. Stage 1 lets you sing immediately while Studio AI finishes in the background, and you can disable automatic Studio AI processing in **Settings** if you prefer.

</details>

<details>
<summary><strong>Port 8000 is already in use on startup</strong></summary>

Quit any existing UtaBox menu-bar app or background server first (you can also use the **Quit** button in the top header). If running from source, you can specify another port with `--port 8080`.

</details>

## Running Tests

```bash
cd server
uv run pytest -v
```

## Credits

UtaBox builds on a lot of great open-source work:

- **Audio & AI:** [Demucs](https://github.com/facebookresearch/demucs) (MIT), [faster-whisper](https://github.com/SYSTRAN/faster-whisper) (MIT), [FFmpeg](https://ffmpeg.org/) (LGPL/GPL), [imageio-ffmpeg](https://github.com/imageio/imageio-ffmpeg) (BSD-2-Clause), [yt-dlp](https://github.com/yt-dlp/yt-dlp) (Unlicense), and [ytmusicapi](https://github.com/sigma67/ytmusicapi) (MIT).
- **Lyrics & Language:** [LRCLIB](https://lrclib.net/) (open synced lyrics database), [fugashi](https://github.com/polm/fugashi) (MIT), [unidic-lite](https://github.com/polm/unidic-lite), [pykakasi](https://codeberg.org/miurahr/pykakasi) (GPL-3.0), and [pypinyin](https://github.com/mozillazg/python-pinyin) (MIT).
- **Server & Web UI:** [FastAPI](https://github.com/fastapi/fastapi) (MIT), [Uvicorn](https://github.com/encode/uvicorn) (BSD-3-Clause), [aiosqlite](https://github.com/omnilib/aiosqlite) (MIT), [python-zeroconf](https://github.com/python-zeroconf/python-zeroconf) (LGPL-2.1), [React](https://github.com/facebook/react) (MIT), [Vite](https://github.com/vitejs/vite) (MIT), [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) (MIT), [Lucide](https://github.com/lucide-icons/lucide) (ISC), and [node-qrcode](https://github.com/soldair/node-qrcode) (MIT).
- **macOS Packaging:** [PyInstaller](https://github.com/pyinstaller/pyinstaller) and [rumps](https://github.com/jaredks/rumps) (BSD-3-Clause).

## License

UtaBox is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE) for details.
