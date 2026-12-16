# LiveKaraoke Home Studio: handoff for the next AI session

## Intent
A Mac-first, LiveDAM-style home karaoke system. The user searches a song title and the app builds the
karaoke track itself. No music-video import and no subscription. Sing on a TV (Mac to HDMI) and pick
songs from a phone ("denmoku" remote). A native Android TV app is a later Phase 4 (not started).

## How it works
- **Server:** FastAPI on the Mac, `server/app/`, port 8000. SQLite in `server/data/karaoke.db`,
  settings in `server/data/settings.json` (gitignored, holds API keys).
- **Web UI:** React + Vite + Tailwind in `web/`, built to `web/dist` and served by FastAPI.
  - `/tv`: player. Video, lyric sweep with furigana, pitch bar, scoring.
  - `/remote`: phone remote, opened by QR code.
  - `/library`, `/settings`, `/`: library, settings, home.
- **Search tabs:** Songs (YouTube Music, iTunes fallback), YouTube/URL, Nicokara (off-vocal videos).
- **Stage 1 (about 5 s):** `yt-dlp` downloads the MV, LRCLIB supplies synced lyrics, `fugashi`/`pykakasi`
  add furigana. The browser removes vocals with a Mid-Side filter (`web/src/audio/karaokeAudio.ts`).
- **Stage 2 (background, `server/app/pipeline/stage2.py`):**
  - demucs `htdemucs` separates stems into `instrumental.m4a` and `vocals.m4a`.
  - A numpy YIN pass builds `pitch_guide.json`.
  - faster-whisper aligns word timing and corrects any global lyric offset.
  - An optional LLM polishes ateji furigana.
- **Lyrics:** romaji titles are mapped to Japanese titles via iTunes JP, so the lyrics come back in
  Japanese (`server/app/lyrics/fetcher.py`).
- **AI providers (Settings):** local by default. Optional cloud keys for Replicate/fal (stems),
  Groq/OpenAI (ASR), and OpenCode Go/Gemini/OpenAI/custom (LLM). One shared key can be used for all.
- **Proxy:** the user runs Hiddify. Set `network_proxy` to `http://127.0.0.1:12334` in Settings.
  Without it YouTube and OpenAI fail with a TLS error.
- **Cache:** `~/KaraokeLibrary`, with a GB quota and LRU eviction that keeps favorites.
- **Look:** neutral dark with one accent, `#fa3b4f` (from `~/.designlang`, music.apple.com).
  The sung-lyric sweep stays gold-to-cyan. Four lyric fonts are selectable: Noto Sans, Noto Serif,
  Zen Maru, M PLUS Rounded.

## Run
```
cd "server" && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
cd "web" && npm install && npm run build      # rebuild after UI edits
cd "server" && uv run pytest -q               # 22 tests should pass
```
Open `http://localhost:8000/tv` and scan the QR code on `/` with a phone on the same Wi-Fi.

## Known issues / next steps
1. Check that Stage 2 completes (stems, pitch guide, word timing). Watch the server log. Whisper on
   CPU takes about 80 s per song, and the "base" model is rough on singing.
2. Whisper currently runs on the full mix when no stems exist. Fixing stems would improve timing.
3. Test the new Japanese-lyrics path on more songs. Force a lyrics refetch with
   `/api/media/<song_id>/lyrics?force_fetch=true`.
4. Settings, Remote and Library were recoloured only, not redesigned.
5. Phase 4: native Android TV app (Kotlin/Compose TV) that reuses the same server API.

## Rules for the next AI
- Never commit `server/data/` or API keys.
- Tests must override `cache_dir` to a tmp path.
- Make small changes, run `pytest` and `npm run build`, and commit to git after each one.
- Last commit: `d20edda`.
