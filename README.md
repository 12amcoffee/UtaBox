# LiveKaraoke — Home Studio

Local-first Karaoke server & Option 3 Hybrid web UI with 3-tab search (`songs`, `youtube`, `nicokara`), synced LRC + Japanese furigana/romanization and Chinese pinyin, Stage 1 video preparation with HTTP Range streaming, real-time Web Audio DSP (Mid-Side vocal removal + 180Hz bass retention + AudioWorklet pitch shifting), Smart LRU cache, and real-time Room WebSocket sync.

## Prerequisites

- macOS / Linux with Python 3.11+ and Node.js 20+
- [uv](https://docs.astral.sh/uv/)
- `ffmpeg` and `yt-dlp`

```bash
brew install ffmpeg yt-dlp
```

## Setup

### Backend
```bash
cd server
uv sync --dev
```

### Frontend (`web/`)
```bash
cd web
npm install
```

## Build & Run (Production Single-Port Mode)

Build the React SPA so FastAPI serves both the API/WebSocket and `/`, `/tv`, `/remote`, `/library`, `/settings` from port `8000`:

```bash
cd web
npm run build
cd ../server
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Then open `http://127.0.0.1:8000/` (or your LAN URL shown in the UI) for the TV Player (`/tv`), Phone Denmoku Remote (`/remote`), Library (`/library`), and Settings (`/settings`).

## Development Mode (Hot Reload)

Run the backend on `:8000` and the Vite dev server (with `/api` and `/ws` proxies) on `:5173`:

```bash
cd server && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
# In another terminal:
cd web && npm run dev
```

## Run Tests

```bash
cd server
uv run pytest -v
```
