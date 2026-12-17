from __future__ import annotations

import asyncio
import inspect
import logging
import math
import time
import uuid
from typing import Any, Callable, Optional

from app.models import (
    MediaStage,
    PlaybackState,
    QueueItem,
    RoomState,
    SearchResult,
    SongRecord,
)

logger = logging.getLogger(__name__)

BroadcastCallback = Callable[[str, Any], Any]


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _parse_finite_float(value: Any, field_name: str) -> float:
    """Parse a finite float from user input, rejecting bools, non-numbers, NaN, and Inf."""
    if isinstance(value, bool):
        raise ValueError(f"{field_name} must be a number, not bool")
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be a valid number") from exc
    if not math.isfinite(num):
        raise ValueError(f"{field_name} must be finite")
    return num


class RoomManager:
    """Manages the live karaoke room queue, playback state, Stage 1 pre-warming, and WS broadcasts."""

    def __init__(
        self,
        db: Any,
        cache_manager: Any,
        stage1_preparer: Any,
        settings_manager: Any = None,
        on_broadcast: Optional[BroadcastCallback] = None,
        stage2_worker: Any = None,
    ) -> None:
        self.db = db
        self.cache_manager = cache_manager
        self.stage1_preparer = stage1_preparer
        self.settings_manager = settings_manager
        self.stage2_worker = stage2_worker
        self._broadcasters: list[BroadcastCallback] = []
        if on_broadcast is not None:
            self._broadcasters.append(on_broadcast)

        # Wire Stage 1 & Stage 2 progress callbacks if none attached yet
        if getattr(self.stage1_preparer, "on_progress", None) is None:
            self.stage1_preparer.on_progress = self.handle_stage1_progress
        if self.stage2_worker is not None:
            if getattr(self.stage2_worker, "on_progress", None) is None:
                self.stage2_worker.on_progress = self.handle_stage2_progress
            if getattr(self.stage2_worker, "on_hd_ready", None) is None:
                self.stage2_worker.on_hd_ready = self.handle_hd_ready

        default_mic_mode = "direct"
        default_mic_latency = 0
        default_lyric_font = "noto_sans"
        if settings_manager is not None:
            try:
                settings = settings_manager.get_settings()
                default_mic_mode = settings.default_mic_mode
                default_mic_latency = int(_clamp(settings.default_mic_latency_ms, 0, 500))
                default_lyric_font = getattr(settings, "lyric_font", "noto_sans")
            except Exception:
                pass

        self._now_playing: Optional[QueueItem] = None
        self._queue: list[QueueItem] = []
        self._playback = PlaybackState(
            mic_mode=default_mic_mode,
            mic_latency_ms=default_mic_latency,
            lyric_font=default_lyric_font,
            updated_at=time.time(),
        )
        self._connected_clients: int = 0
        self._prep_tasks: dict[str, asyncio.Task[None]] = {}
        self._pending_hd_songs: set[str] = set()

    def set_broadcaster(self, callback: BroadcastCallback) -> None:
        if callback not in self._broadcasters:
            self._broadcasters.append(callback)

    def set_connected_clients(self, count: int) -> None:
        self._connected_clients = max(0, int(count))

    def get_state(self) -> RoomState:
        return RoomState(
            room_id="main",
            now_playing=self._now_playing,
            queue=list(self._queue),
            playback=self._playback,
            connected_clients=self._connected_clients,
        )

    async def _broadcast(self, event_type: str, payload: Any) -> None:
        for cb in list(self._broadcasters):
            try:
                res = cb(event_type, payload)
                if inspect.isawaitable(res):
                    await res
            except Exception:
                logger.exception("Broadcast hook failed for event=%s", event_type)

    async def _broadcast_room_state(self) -> None:
        await self._broadcast("room:state", self.get_state().model_dump(mode="json"))

    async def handle_stage1_progress(self, song_id: str, pct: int, message: str) -> None:
        changed = False
        for item in self._iter_matching_items(song_id):
            item.progress_pct = max(0, min(100, int(pct)))
            item.status_message = message
            if pct < 100 and item.stage not in (
                "stage1_ready",
                "stage2_processing",
                "hd_ready",
                "error",
            ):
                item.stage = "preparing"
            changed = True

        await self._broadcast(
            "song:progress",
            {
                "song_id": song_id,
                "progress_pct": max(0, min(100, int(pct))),
                "message": message,
            },
        )
        if changed and pct in (0, 5, 100):
            await self._broadcast_room_state()

    async def handle_stage2_progress(
        self, song_id: str, stage: MediaStage, pct: int, message: str
    ) -> None:
        clamped_pct = max(0, min(100, int(pct)))
        for item in self._iter_matching_items(song_id):
            item.stage = stage
            item.progress_pct = clamped_pct
            item.status_message = message

        await self._broadcast(
            "song:stage2_progress",
            {
                "song_id": song_id,
                "stage": stage,
                "progress_pct": clamped_pct,
                "message": message,
            },
        )

    async def handle_hd_ready(
        self,
        song_id: str,
        stems_ready: bool,
        has_pitch_guide: bool,
        has_word_timing: bool,
    ) -> None:
        for item in self._iter_matching_items(song_id):
            item.stage = "hd_ready"
            item.progress_pct = 100
            item.status_message = "HD Karaoke ready"
            item.stems_ready = bool(stems_ready)
            item.has_pitch_guide = bool(has_pitch_guide)

        await self._broadcast(
            "song:hd_ready",
            {
                "song_id": song_id,
                "stems_ready": bool(stems_ready),
                "has_pitch_guide": bool(has_pitch_guide),
                "has_word_timing": bool(has_word_timing),
            },
        )
        await self._broadcast_room_state()

    def _iter_matching_items(self, song_id: str) -> list[QueueItem]:
        items: list[QueueItem] = []
        if self._now_playing is not None and self._now_playing.song_id == song_id:
            items.append(self._now_playing)
        for q_item in self._queue:
            if q_item.song_id == song_id:
                items.append(q_item)
        return items

    async def _upsert_from_result(self, result: SearchResult) -> SongRecord:
        existing = await self.db.get_song(result.id)
        if existing is not None:
            record = existing.model_copy(
                update={
                    "title": result.title,
                    "artist": result.artist,
                    "source": result.source,
                    "duration_sec": result.duration_sec or existing.duration_sec,
                    "thumbnail_url": result.thumbnail_url or existing.thumbnail_url,
                    "video_url": result.video_url or existing.video_url,
                    "vocal_type": result.vocal_type,
                    "default_hide_overlay": result.default_hide_overlay,
                    "language": result.language_hint or existing.language,
                }
            )
        else:
            record = SongRecord(
                id=result.id,
                title=result.title,
                artist=result.artist,
                source=result.source,
                video_url=result.video_url,
                duration_sec=result.duration_sec,
                thumbnail_url=result.thumbnail_url,
                vocal_type=result.vocal_type,
                default_hide_overlay=result.default_hide_overlay,
                language=result.language_hint or "unknown",
            )
        return await self.db.upsert_song(record)

    @staticmethod
    def _song_to_queue_item(song: SongRecord, requested_by: str) -> QueueItem:
        is_ready = song.stage in ("stage1_ready", "stage2_processing", "hd_ready")
        return QueueItem(
            queue_id=uuid.uuid4().hex[:12],
            song_id=song.id,
            title=song.title,
            artist=song.artist,
            thumbnail_url=song.thumbnail_url,
            source=song.source,
            video_url=song.video_url,
            vocal_type=song.vocal_type,
            default_hide_overlay=song.default_hide_overlay,
            requested_by=requested_by or "Guest",
            stage=song.stage,
            progress_pct=100 if is_ready else 0,
            status_message="Ready to sing" if is_ready else "",
            stems_ready=song.stems_ready,
            has_pitch_guide=song.has_pitch_guide,
        )

    def _schedule_prep(
        self,
        song_id: str,
        *,
        force_redownload: bool = False,
        auto_play_when_ready: bool = False,
    ) -> None:
        existing = self._prep_tasks.get(song_id)
        if existing is not None and not existing.done():
            if not force_redownload:
                return
            existing.cancel()

        async def _runner() -> None:
            try:
                song = await self.db.get_song(song_id)
                if song is None:
                    return
                for item in self._iter_matching_items(song_id):
                    if item.stage not in ("stage1_ready", "hd_ready") or force_redownload:
                        item.stage = "preparing"
                        item.status_message = "Preparing..."

                prepared = await self.stage1_preparer.prepare_song(
                    song, force_redownload=force_redownload
                )
                for item in self._iter_matching_items(song_id):
                    item.stage = prepared.stage
                    item.progress_pct = 100
                    item.status_message = "Ready to sing"
                    item.video_url = prepared.video_url
                    item.thumbnail_url = prepared.thumbnail_url or item.thumbnail_url
                    item.stems_ready = prepared.stems_ready
                    item.has_pitch_guide = prepared.has_pitch_guide

                if self._now_playing is not None and self._now_playing.song_id == song_id:
                    if prepared.duration_sec:
                        self._playback.duration_sec = prepared.duration_sec
                    if auto_play_when_ready:
                        self._playback.is_playing = True
                    self._playback.updated_at = time.time()

                await self._broadcast(
                    "song:ready",
                    {
                        "song_id": song_id,
                        "song": prepared.model_dump(mode="json"),
                    },
                )
                if song_id in self._pending_hd_songs:
                    self._pending_hd_songs.discard(song_id)
                    if prepared.stage == "stage1_ready":
                        await self.trigger_hd_upgrade(song_id)
                await self._broadcast_room_state()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("Background Stage 1 prep failed for song_id=%s", song_id)
                for item in self._iter_matching_items(song_id):
                    item.stage = "error"
                    item.status_message = str(exc)
                if self._now_playing is not None and self._now_playing.song_id == song_id:
                    self._playback = self._playback.model_copy(
                        update={"is_playing": False, "updated_at": time.time()}
                    )
                await self._broadcast_room_state()

        task = asyncio.create_task(_runner())
        self._prep_tasks[song_id] = task
        task.add_done_callback(
            lambda t, sid=song_id: self._prep_tasks.pop(sid, None)
            if self._prep_tasks.get(sid) is t
            else None
        )

    def _prewarm_next(self) -> None:
        if not self._queue:
            return
        next_item = self._queue[0]
        if next_item.stage not in ("stage1_ready", "stage2_processing", "hd_ready"):
            self._schedule_prep(next_item.song_id, auto_play_when_ready=False)

    async def enqueue(
        self,
        result: SearchResult,
        requested_by: str = "Guest",
        play_next: bool = False,
        upgrade_hd: bool = False,
    ) -> QueueItem:
        song = await self._upsert_from_result(result)
        item = self._song_to_queue_item(song, requested_by=requested_by)

        if self._now_playing is None:
            self._now_playing = item
            is_ready = song.stage in ("stage1_ready", "stage2_processing", "hd_ready")
            self._playback = self._playback.model_copy(
                update={
                    "is_playing": is_ready,
                    "position_sec": 0.0,
                    "duration_sec": song.duration_sec or 0.0,
                    "hide_overlay": song.default_hide_overlay,
                    "updated_at": time.time(),
                }
            )
            if not is_ready:
                if upgrade_hd:
                    self._pending_hd_songs.add(song.id)
                self._schedule_prep(song.id, auto_play_when_ready=True)
            elif upgrade_hd and song.stage == "stage1_ready":
                await self.trigger_hd_upgrade(song.id)
        else:
            if play_next:
                self._queue.insert(0, item)
            else:
                self._queue.append(item)
            if upgrade_hd:
                if song.stage == "stage1_ready":
                    await self.trigger_hd_upgrade(song.id)
                elif song.stage not in ("stage2_processing", "hd_ready"):
                    self._pending_hd_songs.add(song.id)
            self._prewarm_next()

        await self._broadcast_room_state()
        return item

    async def remove_from_queue(self, queue_id: str) -> RoomState:
        self._queue = [item for item in self._queue if item.queue_id != queue_id]
        self._prewarm_next()
        await self._broadcast_room_state()
        return self.get_state()

    async def reorder_queue(self, queue_ids: list[str]) -> RoomState:
        by_id = {item.queue_id: item for item in self._queue}
        new_queue: list[QueueItem] = []
        seen: set[str] = set()
        for qid in queue_ids:
            if qid in by_id and qid not in seen:
                new_queue.append(by_id[qid])
                seen.add(qid)
        for item in self._queue:
            if item.queue_id not in seen:
                new_queue.append(item)
        self._queue = new_queue
        self._prewarm_next()
        await self._broadcast_room_state()
        return self.get_state()

    async def skip(self) -> RoomState:
        if self._queue:
            next_item = self._queue.pop(0)
            self._now_playing = next_item
            song = await self.db.get_song(next_item.song_id)
            if song is not None:
                next_item.stage = song.stage
                next_item.stems_ready = song.stems_ready
                next_item.has_pitch_guide = song.has_pitch_guide
                if song.stage in ("stage1_ready", "stage2_processing", "hd_ready"):
                    next_item.progress_pct = 100
                    next_item.status_message = "Ready to sing"
            is_ready = next_item.stage in ("stage1_ready", "stage2_processing", "hd_ready")
            self._playback = self._playback.model_copy(
                update={
                    "is_playing": is_ready,
                    "position_sec": 0.0,
                    "duration_sec": (song.duration_sec if song and song.duration_sec else 0.0),
                    "hide_overlay": next_item.default_hide_overlay,
                    "updated_at": time.time(),
                }
            )
            if not is_ready:
                self._schedule_prep(next_item.song_id, auto_play_when_ready=True)
            self._prewarm_next()
        else:
            self._now_playing = None
            self._playback = self._playback.model_copy(
                update={
                    "is_playing": False,
                    "position_sec": 0.0,
                    "duration_sec": 0.0,
                    "hide_overlay": False,
                    "updated_at": time.time(),
                }
            )

        await self._broadcast_room_state()
        return self.get_state()

    async def update_playback(self, patch: dict[str, Any]) -> PlaybackState:
        updates: dict[str, Any] = {}
        if "is_playing" in patch and patch["is_playing"] is not None:
            updates["is_playing"] = bool(patch["is_playing"])
        if "position_sec" in patch and patch["position_sec"] is not None:
            updates["position_sec"] = max(0.0, _parse_finite_float(patch["position_sec"], "position_sec"))
        if "duration_sec" in patch and patch["duration_sec"] is not None:
            updates["duration_sec"] = max(0.0, _parse_finite_float(patch["duration_sec"], "duration_sec"))
        if "key_shift" in patch and patch["key_shift"] is not None:
            updates["key_shift"] = int(_clamp(round(_parse_finite_float(patch["key_shift"], "key_shift")), -6, 6))
        if "tempo" in patch and patch["tempo"] is not None:
            updates["tempo"] = round(float(_clamp(_parse_finite_float(patch["tempo"], "tempo"), 0.75, 1.25)), 4)
        if "guide_vocal" in patch and patch["guide_vocal"] is not None:
            updates["guide_vocal"] = round(float(_clamp(_parse_finite_float(patch["guide_vocal"], "guide_vocal"), 0.0, 1.0)), 4)
        if "hide_overlay" in patch and patch["hide_overlay"] is not None:
            updates["hide_overlay"] = bool(patch["hide_overlay"])
        if "show_roman" in patch and patch["show_roman"] is not None:
            updates["show_roman"] = bool(patch["show_roman"])
        if "show_album_cover" in patch and patch["show_album_cover"] is not None:
            updates["show_album_cover"] = bool(patch["show_album_cover"])
        if "mic_mode" in patch and patch["mic_mode"] is not None:
            mode = str(patch["mic_mode"])
            if mode not in ("direct", "mixer"):
                raise ValueError(f"Invalid mic_mode: {mode!r}")
            updates["mic_mode"] = mode
        if "mic_latency_ms" in patch and patch["mic_latency_ms"] is not None:
            updates["mic_latency_ms"] = int(_clamp(round(_parse_finite_float(patch["mic_latency_ms"], "mic_latency_ms")), 0, 500))
        if "lyric_font" in patch and patch["lyric_font"] is not None:
            font = str(patch["lyric_font"])
            if font not in ("noto_sans", "noto_serif", "zen_maru", "m_plus_rounded"):
                raise ValueError(f"Invalid lyric_font: {font!r}")
            updates["lyric_font"] = font

        updates["updated_at"] = time.time()
        self._playback = self._playback.model_copy(update=updates)

        await self._broadcast("playback:update", self._playback.model_dump(mode="json"))
        return self._playback

    async def switch_video(
        self,
        song_id: str,
        new_video_url: str,
        thumbnail_url: Optional[str] = None,
    ) -> SongRecord:
        updated = await self.db.update_song_video_url(song_id, new_video_url, thumbnail_url)
        if updated is None:
            raise KeyError(f"Song not found: {song_id}")

        for item in self._iter_matching_items(song_id):
            item.video_url = new_video_url
            if thumbnail_url:
                item.thumbnail_url = thumbnail_url
            item.stage = "preparing"
            item.progress_pct = 0
            item.status_message = "Switching video..."

        auto_play = self._now_playing is not None and self._now_playing.song_id == song_id
        self._schedule_prep(song_id, force_redownload=True, auto_play_when_ready=auto_play)
        await self._broadcast_room_state()
        return updated

    async def retry_now_playing(self) -> RoomState:
        if self._now_playing is None:
            raise KeyError("No active song to retry")

        item = self._now_playing
        item.stage = "preparing"
        item.progress_pct = 0
        item.status_message = "Retrying..."
        self._playback = self._playback.model_copy(
            update={"is_playing": False, "position_sec": 0.0, "updated_at": time.time()}
        )
        self._schedule_prep(
            item.song_id, force_redownload=True, auto_play_when_ready=True
        )
        await self._broadcast_room_state()
        return self.get_state()

    async def trigger_hd_upgrade(self, song_id: str) -> bool:
        song = await self.db.get_song(song_id)
        if song is None:
            raise KeyError(f"Song not found: {song_id}")
        if song.stage not in ("stage1_ready", "stage2_processing", "hd_ready"):
            self._pending_hd_songs.add(song_id)
            return True
        if self.stage2_worker is None:
            return False
        return bool(await self.stage2_worker.enqueue(song_id))

    async def shutdown(self) -> None:
        tasks = list(self._prep_tasks.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._prep_tasks.clear()
        if self.stage2_worker is not None and hasattr(self.stage2_worker, "stop"):
            await self.stage2_worker.stop()
