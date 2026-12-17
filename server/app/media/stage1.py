from __future__ import annotations

import asyncio
import inspect
import json
import logging
import shutil
import subprocess
from pathlib import Path
from typing import Any, Awaitable, Callable, Optional

import yt_dlp

from app.media.ytdlp_opts import apply_ytdlp_auth_and_proxy, strip_ansi
from app.models import LyricsDocument, SearchResult, SongRecord

logger = logging.getLogger(__name__)

ProgressCallback = Callable[[str, int, str], Any]


async def enqueue_stage2_hd(song_id: str) -> None:
    """Phase 3 integration hook for background HD stem separation & Whisper alignment."""
    logger.debug("Stage 2 HD hook called for song_id=%s (Phase 1 stub)", song_id)


class Stage1Preparer:
    """Prepares a song for immediate karaoke playback (Stage 1):
    downloads <=1080p H.264/MP4 MV with faststart and fetches/annotates lyrics concurrently.
    """

    def __init__(
        self,
        db: Any,
        cache_manager: Any,
        lyrics_service: Any,
        search_service: Any,
        settings_manager: Any,
        on_progress: Optional[ProgressCallback] = None,
        stage2_worker: Any = None,
        furigana_polisher: Any = None,
    ) -> None:
        self.db = db
        self.cache_manager = cache_manager
        self.lyrics_service = lyrics_service
        self.search_service = search_service
        self.settings_manager = settings_manager
        self.on_progress = on_progress
        self.stage2_worker = stage2_worker
        self.furigana_polisher = furigana_polisher
        self._inflight: dict[str, asyncio.Task[SongRecord]] = {}

    async def _emit_progress(self, song_id: str, pct: int, message: str) -> None:
        cb = self.on_progress
        if cb is None:
            return
        try:
            res = cb(song_id, pct, message)
            if inspect.isawaitable(res):
                await res
        except Exception:
            logger.exception("Progress callback failed for song_id=%s", song_id)

    async def enqueue_stage2_hd(self, song_id: str) -> None:
        """Enqueue background Stage 2 HD processing if a Stage2Worker is attached.

        Automatic Stage 2 is opt-in via the persisted ai_scoring_enabled setting;
        manual HD upgrades go through RoomManager.trigger_hd_upgrade instead.
        """
        settings = self.settings_manager.get_settings()
        if not getattr(settings, "ai_scoring_enabled", False):
            logger.debug(
                "AI scoring disabled; skipping automatic Stage 2 enqueue for song_id=%s",
                song_id,
            )
            return
        if self.stage2_worker is not None:
            await self.stage2_worker.enqueue(song_id)
            return
        await enqueue_stage2_hd(song_id)

    async def prepare_song(
        self,
        song: SongRecord,
        force_redownload: bool = False,
    ) -> SongRecord:
        existing_task = self._inflight.get(song.id)
        if existing_task is not None and not existing_task.done():
            if not force_redownload:
                return await asyncio.shield(existing_task)
            existing_task.cancel()
            try:
                await existing_task
            except (asyncio.CancelledError, Exception):
                pass

        task = asyncio.create_task(self._prepare_song_impl(song, force_redownload=force_redownload))
        self._inflight[song.id] = task
        try:
            return await task
        finally:
            if self._inflight.get(song.id) is task:
                self._inflight.pop(song.id, None)

    async def _prepare_song_impl(
        self,
        song: SongRecord,
        force_redownload: bool = False,
    ) -> SongRecord:
        db_song = await self.db.get_song(song.id)
        current = db_song or song

        song_dir = self.cache_manager.get_song_dir(current.id)
        video_path = song_dir / "video.mp4"
        lyrics_path = song_dir / "lyrics.json"

        # Fast-path: already ready and files exist on disk
        if not force_redownload and current.stage in ("stage1_ready", "stage2_processing", "hd_ready"):
            existing_video = Path(current.video_path) if current.video_path else video_path
            if existing_video.is_file() and existing_video.stat().st_size > 0:
                if not (song_dir / "meta.json").is_file():
                    self._write_meta_json(song_dir, current)
                if current.stage == "stage1_ready":
                    await self.enqueue_stage2_hd(current.id)
                await self._emit_progress(current.id, 100, "Ready to sing")
                return current

        await self._emit_progress(current.id, 5, "Finding video...")
        await self.db.update_song_stage(current.id, "preparing", error_message=None)

        try:
            # Step 1: Ensure video_url is resolved
            video_url = current.video_url
            if not video_url:
                search_item = SearchResult(
                    id=current.id,
                    source=current.source,
                    title=current.title,
                    artist=current.artist,
                    duration_sec=current.duration_sec,
                    thumbnail_url=current.thumbnail_url,
                    video_url=current.video_url,
                    vocal_type=current.vocal_type,
                    default_hide_overlay=current.default_hide_overlay,
                )
                resolved = await self.search_service.ensure_video_url(search_item)
                video_url = resolved.video_url
                if not video_url:
                    raise RuntimeError(f"Could not resolve video URL for '{current.title}'")
                updated = await self.db.update_song_video_url(
                    current.id, video_url, resolved.thumbnail_url
                )
                if updated is not None:
                    current = updated

            song_dir.mkdir(parents=True, exist_ok=True)
            if force_redownload:
                for p in (video_path,):
                    if p.exists():
                        p.unlink(missing_ok=True)

            settings = self.settings_manager.get_settings()
            max_height = max(360, int(getattr(settings, "video_max_height", 1080) or 1080))
            proxy = (
                self.settings_manager.get_effective_proxy()
                if hasattr(self.settings_manager, "get_effective_proxy")
                else (getattr(settings, "network_proxy", "") or "").strip() or None
            )
            if hasattr(self.settings_manager, "get_effective_ytdlp_cookies"):
                cookies_browser, cookies_file = self.settings_manager.get_effective_ytdlp_cookies()
            else:
                cookies_browser = (getattr(settings, "ytdlp_cookies_browser", "") or "").strip() or None
                cookies_file = (getattr(settings, "ytdlp_cookies_file", "") or "").strip() or None

            await self._emit_progress(current.id, 15, "Downloading MV & syncing lyrics...")

            # Step 2: Concurrently download MV and fetch/annotate lyrics
            video_coro = self._download_video(
                song_id=current.id,
                video_url=video_url,
                song_dir=song_dir,
                target_path=video_path,
                max_height=max_height,
                proxy=proxy,
                cookies_browser=cookies_browser,
                cookies_file=cookies_file,
            )
            lyrics_coro = self._fetch_and_save_lyrics(
                song=current,
                lyrics_path=lyrics_path,
                force_fetch=force_redownload,
            )

            video_result, lyrics_doc = await asyncio.gather(video_coro, lyrics_coro)
            resolved_duration = video_result.get("duration") or current.duration_sec
            detected_language = (
                lyrics_doc.language
                if lyrics_doc is not None and lyrics_doc.language
                else current.language
            )
            saved_lyrics_path = str(lyrics_path) if lyrics_path.is_file() else None

            size_bytes = self.cache_manager.compute_dir_size(song_dir)
            updated_song = await self.db.update_song_stage(
                current.id,
                "stage1_ready",
                video_path=str(video_path),
                lyrics_path=saved_lyrics_path,
                size_bytes=size_bytes,
                duration_sec=resolved_duration,
                language=detected_language,
                error_message=None,
            )

            final_song = updated_song or await self.db.get_song(current.id) or current.model_copy(
                update={
                    "stage": "stage1_ready",
                    "video_path": str(video_path),
                    "lyrics_path": saved_lyrics_path,
                    "size_bytes": size_bytes,
                    "duration_sec": resolved_duration,
                    "language": detected_language,
                }
            )
            self._write_meta_json(song_dir, final_song)

            await self.cache_manager.enforce_quota(protected_song_ids={song.id})
            await self.enqueue_stage2_hd(current.id)
            await self._emit_progress(current.id, 100, "Ready to sing")
            return final_song
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("Stage 1 preparation failed for song_id=%s", current.id)
            clean_error = strip_ansi(str(exc))
            await self.db.update_song_stage(
                current.id,
                "error",
                error_message=clean_error,
            )
            await self._emit_progress(current.id, 0, f"Preparation failed: {clean_error}")
            raise

    @staticmethod
    def _write_meta_json(song_dir: Path, song: SongRecord) -> None:
        meta = {
            "song_id": song.id,
            "title": song.title,
            "artist": song.artist,
            "source": song.source,
            "duration_sec": song.duration_sec,
            "thumbnail_url": song.thumbnail_url,
            "video_url": song.video_url,
            "vocal_type": song.vocal_type,
            "language": song.language,
        }
        try:
            (song_dir / "meta.json").write_text(
                json.dumps(meta, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except OSError:
            logger.debug("Could not write meta.json in %s", song_dir, exc_info=True)

    async def _fetch_and_save_lyrics(
        self,
        song: SongRecord,
        lyrics_path: Path,
        force_fetch: bool = False,
    ) -> Optional[LyricsDocument]:
        if song.default_hide_overlay and not force_fetch:
            logger.debug("Skipping lyrics fetch for off-vocal/burned-in video song_id=%s", song.id)
            return None

        if lyrics_path.is_file() and not force_fetch:
            try:
                return LyricsDocument.model_validate_json(lyrics_path.read_text(encoding="utf-8"))
            except Exception:
                pass

        try:
            doc = await self.lyrics_service.fetch_and_annotate(
                song_id=song.id,
                title=song.title,
                artist=song.artist,
                duration_sec=song.duration_sec,
            )
            if doc is not None:
                if (
                    self.furigana_polisher is not None
                    and doc.language in ("ja", "mixed")
                    and doc.lines
                ):
                    try:
                        polished = await self.furigana_polisher.polish(
                            doc, song.title, song.artist
                        )
                        if polished is not None and polished.lines:
                            doc = polished
                    except Exception:
                        logger.warning(
                            "Stage 1 furigana polish failed for song_id=%s; keeping baseline",
                            song.id,
                            exc_info=True,
                        )
                lyrics_path.parent.mkdir(parents=True, exist_ok=True)
                lyrics_path.write_text(doc.model_dump_json(indent=2), encoding="utf-8")
            return doc
        except Exception:
            logger.warning("Lyrics fetch failed for song_id=%s; continuing with video only", song.id, exc_info=True)
            return None

    async def _download_video(
        self,
        song_id: str,
        video_url: str,
        song_dir: Path,
        target_path: Path,
        max_height: int,
        proxy: Optional[str] = None,
        cookies_browser: Optional[str] = None,
        cookies_file: Optional[str] = None,
    ) -> dict[str, Any]:
        loop = asyncio.get_running_loop()
        last_pct = 15

        def progress_hook(d: dict[str, Any]) -> None:
            nonlocal last_pct
            if d.get("status") != "downloading":
                return
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            if total > 0:
                pct = 15 + int(min(1.0, downloaded / total) * 75)
                if pct >= last_pct + 5:
                    last_pct = pct
                    asyncio.run_coroutine_threadsafe(
                        self._emit_progress(song_id, pct, "Downloading MV & syncing lyrics..."),
                        loop,
                    )

        def run_download() -> dict[str, Any]:
            temp_stem = song_dir / "video_dl"
            for leftover in song_dir.glob("video_dl*"):
                leftover.unlink(missing_ok=True)

            fmt = (
                f"bestvideo[vcodec^=avc1][height<={max_height}]+bestaudio[ext=m4a]/"
                f"best[ext=mp4][height<={max_height}]/best"
            )
            ydl_opts: dict[str, Any] = {
                "format": fmt,
                "outtmpl": f"{temp_stem}.%(ext)s",
                "merge_output_format": "mp4",
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "overwrites": True,
                "progress_hooks": [progress_hook],
            }
            apply_ytdlp_auth_and_proxy(
                ydl_opts,
                proxy=proxy,
                cookies_browser=cookies_browser,
                cookies_file=cookies_file,
            )

            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(video_url, download=True)

            downloaded_file = self._find_downloaded_file(song_dir, info)
            if downloaded_file is None or not downloaded_file.is_file():
                raise RuntimeError("yt-dlp completed but no output video file was found")

            self._finalize_faststart_mp4(downloaded_file, target_path)
            duration = info.get("duration") if isinstance(info, dict) else None
            return {"duration": float(duration) if duration is not None else None}

        return await asyncio.to_thread(run_download)

    @staticmethod
    def _find_downloaded_file(song_dir: Path, info: Any) -> Optional[Path]:
        candidates = sorted(
            [p for p in song_dir.glob("video_dl*") if p.is_file() and not p.name.endswith(".part")],
            key=lambda p: p.stat().st_size,
            reverse=True,
        )
        if candidates:
            return candidates[0]
        if isinstance(info, dict):
            requested = info.get("requested_downloads")
            if isinstance(requested, list) and requested:
                fp = requested[0].get("filepath")
                if fp and Path(fp).is_file():
                    return Path(fp)
        return None

    @staticmethod
    def _finalize_faststart_mp4(src: Path, dest: Path) -> None:
        ffmpeg_bin = shutil.which("ffmpeg")
        if ffmpeg_bin:
            tmp_faststart = dest.parent / "video.faststart.mp4"
            tmp_faststart.unlink(missing_ok=True)
            # Fast remux first (copy streams, move moov atom to front)
            cmd_copy = [
                ffmpeg_bin,
                "-y",
                "-i",
                str(src),
                "-c",
                "copy",
                "-movflags",
                "+faststart",
                str(tmp_faststart),
            ]
            proc = subprocess.run(cmd_copy, capture_output=True, text=True, check=False)
            if proc.returncode == 0 and tmp_faststart.is_file() and tmp_faststart.stat().st_size > 0:
                src.unlink(missing_ok=True)
                shutil.move(str(tmp_faststart), str(dest))
                return

            # Fallback transcode to H.264/AAC MP4 if stream copy into MP4 container failed (e.g. webm/opus)
            tmp_faststart.unlink(missing_ok=True)
            cmd_transcode = [
                ffmpeg_bin,
                "-y",
                "-i",
                str(src),
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-c:a",
                "aac",
                "-movflags",
                "+faststart",
                str(tmp_faststart),
            ]
            proc2 = subprocess.run(cmd_transcode, capture_output=True, text=True, check=False)
            if proc2.returncode == 0 and tmp_faststart.is_file() and tmp_faststart.stat().st_size > 0:
                src.unlink(missing_ok=True)
                shutil.move(str(tmp_faststart), str(dest))
                return
            tmp_faststart.unlink(missing_ok=True)

        # Fallback if ffmpeg isn't installed or failed
        if src != dest:
            shutil.move(str(src), str(dest))
