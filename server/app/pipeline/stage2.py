from __future__ import annotations

import asyncio
import inspect
import logging
from pathlib import Path
from typing import Any, Callable, Optional

from app.models import LyricsDocument, MediaStage, SongRecord

logger = logging.getLogger(__name__)

Stage2ProgressCallback = Callable[[str, MediaStage, int, str], Any]
Stage2HdReadyCallback = Callable[[str, bool, bool, bool], Any]


class Stage2Worker:
    """Background consumer queue that upgrades Stage 1 songs with HD stems,
    melody pitch-guide bars, word-level ASR alignment, and LLM furigana polish.
    """

    def __init__(
        self,
        db: Any,
        cache_manager: Any,
        settings_manager: Any,
        stem_separator: Any,
        word_aligner: Any,
        furigana_polisher: Any,
        on_progress: Optional[Stage2ProgressCallback] = None,
        on_hd_ready: Optional[Stage2HdReadyCallback] = None,
    ) -> None:
        self.db = db
        self.cache_manager = cache_manager
        self.settings_manager = settings_manager
        self.stem_separator = stem_separator
        self.word_aligner = word_aligner
        self.furigana_polisher = furigana_polisher
        self.on_progress = on_progress
        self.on_hd_ready = on_hd_ready

        self._queue: asyncio.Queue[str] = asyncio.Queue()
        self._queued_ids: set[str] = set()
        self._processing_id: Optional[str] = None
        self._worker_task: Optional[asyncio.Task[None]] = None

    async def start(self) -> None:
        if self._worker_task is not None and not self._worker_task.done():
            return
        self._worker_task = asyncio.create_task(self._worker_loop(), name="stage2-worker")

    async def stop(self) -> None:
        task = self._worker_task
        self._worker_task = None
        if task is not None and not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

        while not self._queue.empty():
            try:
                self._queue.get_nowait()
                self._queue.task_done()
            except asyncio.QueueEmpty:
                break
        self._queued_ids.clear()
        self._processing_id = None

    async def enqueue(self, song_id: str) -> bool:
        if song_id in self._queued_ids or self._processing_id == song_id:
            return False
        self._queued_ids.add(song_id)
        await self._queue.put(song_id)
        return True

    async def _worker_loop(self) -> None:
        while True:
            song_id = await self._queue.get()
            self._processing_id = song_id
            self._queued_ids.discard(song_id)
            try:
                await self.process_song(song_id)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Unhandled error in Stage2Worker for song_id=%s", song_id)
            finally:
                if self._processing_id == song_id:
                    self._processing_id = None
                self._queue.task_done()

    async def _emit_progress(
        self,
        song_id: str,
        stage: MediaStage,
        pct: int,
        message: str,
    ) -> None:
        cb = self.on_progress
        if cb is None:
            return
        try:
            res = cb(song_id, stage, pct, message)
            if inspect.isawaitable(res):
                await res
        except Exception:
            logger.exception("Stage 2 progress callback failed for song_id=%s", song_id)

    async def _emit_hd_ready(
        self,
        song_id: str,
        stems_ready: bool,
        has_pitch_guide: bool,
        has_word_timing: bool,
    ) -> None:
        cb = self.on_hd_ready
        if cb is None:
            return
        try:
            res = cb(song_id, stems_ready, has_pitch_guide, has_word_timing)
            if inspect.isawaitable(res):
                await res
        except Exception:
            logger.exception("Stage 2 hd_ready callback failed for song_id=%s", song_id)

    async def process_song(self, song_id: str) -> Optional[SongRecord]:
        song = await self.db.get_song(song_id)
        if song is None:
            logger.debug("Stage 2 skipped: song_id=%s not found in DB", song_id)
            return None

        song_dir = self.cache_manager.get_song_dir(song.id)
        video_path = Path(song.video_path) if song.video_path else (song_dir / "video.mp4")
        if not video_path.is_file() or video_path.stat().st_size <= 0:
            logger.warning(
                "Stage 2 skipped for song_id=%s: video file missing at %s",
                song_id,
                video_path,
            )
            return song

        await self.db.update_song_stage(song.id, "stage2_processing", error_message=None)
        await self._emit_progress(
            song.id,
            "stage2_processing",
            10,
            "Separating vocals & instrumental...",
        )

        inst_path: Optional[Path] = None
        vocals_path: Optional[Path] = None
        stems_ready = False
        pitch_guide_path: Optional[Path] = None
        has_pitch_guide = False

        lyrics_file = Path(song.lyrics_path) if song.lyrics_path else (song_dir / "lyrics.json")
        existing_lyrics: Optional[LyricsDocument] = None
        if lyrics_file.is_file():
            try:
                existing_lyrics = LyricsDocument.model_validate_json(
                    lyrics_file.read_text(encoding="utf-8")
                )
            except Exception:
                existing_lyrics = None

        updated_lyrics: Optional[LyricsDocument] = existing_lyrics
        saved_lyrics_path: Optional[str] = (
            str(lyrics_file) if lyrics_file.is_file() else song.lyrics_path
        )
        has_word_timing = (
            bool(existing_lyrics.has_word_timing)
            if existing_lyrics is not None
            else bool(song.has_word_timing)
        )
        lyrics_improved = False

        try:
            # Step 3: Stem separation (skip cleanly for off-vocal Nicokara)
            if song.vocal_type == "off_vocal":
                logger.debug("Skipping stem separation for off_vocal song_id=%s", song.id)
            elif self.stem_separator is not None:
                try:
                    raw_inst, raw_voc = await self.stem_separator.separate(video_path, song_dir)
                    cand_inst = Path(raw_inst)
                    cand_voc = Path(raw_voc)
                    if (
                        cand_inst.is_file()
                        and cand_inst.stat().st_size > 0
                        and cand_voc.is_file()
                        and cand_voc.stat().st_size > 0
                    ):
                        inst_path = cand_inst
                        vocals_path = cand_voc
                        stems_ready = True
                except Exception:
                    logger.warning(
                        "Stem separation failed for song_id=%s; continuing Stage 2",
                        song.id,
                        exc_info=True,
                    )

            # Step 4: Pitch guide extraction
            await self._emit_progress(
                song.id,
                "stage2_processing",
                50,
                "Extracting melody pitch bar...",
            )
            pitch_source = (
                vocals_path
                if vocals_path is not None and vocals_path.is_file()
                else video_path
            )
            try:
                from app.pitch.extractor import extract_pitch_guide

                pitch_doc = await extract_pitch_guide(pitch_source, song.id)
                if pitch_doc is not None:
                    target_pitch = song_dir / "pitch_guide.json"
                    target_pitch.parent.mkdir(parents=True, exist_ok=True)
                    target_pitch.write_text(
                        pitch_doc.model_dump_json(indent=2),
                        encoding="utf-8",
                    )
                    pitch_guide_path = target_pitch
                    has_pitch_guide = True
            except Exception:
                logger.warning(
                    "Pitch guide extraction failed for song_id=%s; continuing Stage 2",
                    song.id,
                    exc_info=True,
                )

            # Step 5: Word-level ASR alignment
            await self._emit_progress(
                song.id,
                "stage2_processing",
                75,
                "Aligning word timestamps...",
            )
            if (
                self.word_aligner is not None
                and not song.default_hide_overlay
            ):
                align_src = vocals_path if vocals_path is not None and vocals_path.is_file() else video_path
                try:
                    aligned = await self.word_aligner.align(
                        align_src, existing_lyrics, song.id
                    )
                    if aligned is not None and aligned.lines:
                        if existing_lyrics is None or aligned != existing_lyrics:
                            lyrics_improved = True
                        updated_lyrics = aligned
                        has_word_timing = bool(aligned.has_word_timing)
                        target_lyrics = song_dir / "lyrics.json"
                        target_lyrics.parent.mkdir(parents=True, exist_ok=True)
                        target_lyrics.write_text(
                            updated_lyrics.model_dump_json(indent=2),
                            encoding="utf-8",
                        )
                        saved_lyrics_path = str(target_lyrics)
                except Exception:
                    logger.warning(
                        "Word timing alignment failed for song_id=%s; continuing Stage 2",
                        song.id,
                        exc_info=True,
                    )

            # Step 6: Furigana LLM polishing
            await self._emit_progress(
                song.id,
                "stage2_processing",
                90,
                "Polishing Japanese furigana...",
            )
            if (
                self.furigana_polisher is not None
                and updated_lyrics is not None
                and updated_lyrics.lines
                and not song.default_hide_overlay
            ):
                try:
                    polished = await self.furigana_polisher.polish(
                        updated_lyrics, song.title, song.artist
                    )
                    if polished is not None and polished.lines:
                        if polished != updated_lyrics:
                            lyrics_improved = True
                        updated_lyrics = polished
                        has_word_timing = bool(updated_lyrics.has_word_timing)
                        target_lyrics = song_dir / "lyrics.json"
                        target_lyrics.parent.mkdir(parents=True, exist_ok=True)
                        target_lyrics.write_text(
                            updated_lyrics.model_dump_json(indent=2),
                            encoding="utf-8",
                        )
                        saved_lyrics_path = str(target_lyrics)
                except Exception:
                    logger.warning(
                        "Furigana polishing failed for song_id=%s; continuing Stage 2",
                        song.id,
                        exc_info=True,
                    )

            # Step 7 & 8: Persist results & enforce cache quota without breaking Stage 1
            size_bytes = self.cache_manager.compute_dir_size(song_dir)
            any_hd_artifact = (
                stems_ready
                or has_pitch_guide
                or has_word_timing
                or lyrics_improved
            )
            final_stage: MediaStage = "hd_ready" if any_hd_artifact else "stage1_ready"
            resolved_language = (
                updated_lyrics.language
                if updated_lyrics is not None
                and updated_lyrics.language
                and updated_lyrics.language != "unknown"
                else None
            )

            updated_song = await self.db.update_song_hd(
                song.id,
                stage=final_stage,
                instrumental_path=str(inst_path) if stems_ready and inst_path else None,
                vocals_path=str(vocals_path) if stems_ready and vocals_path else None,
                pitch_guide_path=(
                    str(pitch_guide_path) if has_pitch_guide and pitch_guide_path else None
                ),
                lyrics_path=saved_lyrics_path,
                stems_ready=stems_ready,
                has_pitch_guide=has_pitch_guide,
                has_word_timing=has_word_timing,
                size_bytes=size_bytes,
                language=resolved_language,
                error_message=None,
            )

            await self.cache_manager.enforce_quota(protected_song_ids={song.id})

            if final_stage == "hd_ready":
                await self._emit_progress(song.id, "hd_ready", 100, "HD Karaoke ready")
                await self._emit_hd_ready(
                    song.id, stems_ready, has_pitch_guide, has_word_timing
                )
            else:
                await self._emit_progress(song.id, "stage1_ready", 100, "Ready to sing")

            if updated_song is not None:
                return updated_song
            return await self.db.get_song(song.id)
        except asyncio.CancelledError:
            try:
                await self.db.update_song_stage(song.id, "stage1_ready", error_message=None)
            except Exception:
                pass
            raise
        except Exception:
            logger.warning(
                "Stage 2 encountered unexpected error for song_id=%s; reverting to stage1_ready",
                song.id,
                exc_info=True,
            )
            try:
                await self.db.update_song_stage(song.id, "stage1_ready", error_message=None)
            except Exception:
                pass
            await self._emit_progress(song.id, "stage1_ready", 100, "Ready to sing")
            return await self.db.get_song(song.id)
