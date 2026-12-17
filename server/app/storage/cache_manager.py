from __future__ import annotations

import hashlib
import re
import shutil
from pathlib import Path
from typing import Any, Optional

from app.config import SettingsManager
from app.db import Database
from app.models import StorageStats

_SAFE_SLUG_RE = re.compile(r"[^A-Za-z0-9._-]+")


def _slugify_song_id(song_id: str) -> str:
    slug = _SAFE_SLUG_RE.sub("_", song_id).strip("._-")
    if not slug:
        slug = hashlib.sha256(song_id.encode("utf-8")).hexdigest()[:16]
    return slug[:120]


class CacheManager:
    def __init__(self, db: Database, settings_manager: SettingsManager) -> None:
        self.db = db
        self.settings_manager = settings_manager

    def get_cache_root(self) -> Path:
        settings = self.settings_manager.get_settings()
        root = Path(settings.storage.cache_dir).expanduser()
        root.mkdir(parents=True, exist_ok=True)
        return root

    def get_song_dir(self, song_id: str) -> Path:
        root = self.get_cache_root()
        song_dir = root / _slugify_song_id(song_id)
        song_dir.mkdir(parents=True, exist_ok=True)
        return song_dir

    def compute_dir_size(self, path: Path) -> int:
        if not path.exists():
            return 0
        total = 0
        for item in path.rglob("*"):
            if item.is_file():
                try:
                    total += item.stat().st_size
                except OSError:
                    pass
        return total

    async def get_stats(self) -> StorageStats:
        settings = self.settings_manager.get_settings()
        root = self.get_cache_root()
        songs = await self.db.list_songs(limit=100_000)

        used_bytes = 0
        pinned_bytes = 0
        evictable_bytes = 0
        song_count = 0
        pinned_count = 0

        for song in songs:
            if song.size_bytes > 0:
                song_count += 1
                used_bytes += song.size_bytes
                if song.is_favorite:
                    pinned_bytes += song.size_bytes
                    pinned_count += 1
                else:
                    evictable_bytes += song.size_bytes

        disk_free_bytes = shutil.disk_usage(root).free
        return StorageStats(
            cache_dir=str(root),
            used_bytes=used_bytes,
            pinned_bytes=pinned_bytes,
            evictable_bytes=evictable_bytes,
            max_cache_gb=settings.storage.max_cache_gb,
            song_count=song_count,
            pinned_count=pinned_count,
            disk_free_bytes=disk_free_bytes,
        )

    async def enforce_quota(
        self,
        protected_song_ids: Optional[set[str]] = None,
    ) -> dict[str, Any]:
        settings = self.settings_manager.get_settings()
        max_gb = settings.storage.max_cache_gb
        if max_gb <= 0:
            return {"evicted_song_ids": [], "freed_bytes": 0}

        max_bytes = int(max_gb * (1024**3))
        stats = await self.get_stats()
        used_bytes = stats.used_bytes

        if used_bytes <= max_bytes:
            return {"evicted_song_ids": [], "freed_bytes": 0}

        evictable = await self.db.list_evictable_songs()
        protected = protected_song_ids or set()
        evicted_song_ids: list[str] = []
        freed_bytes = 0
        root = self.get_cache_root()

        for song in evictable:
            if used_bytes <= max_bytes:
                break
            if song.id in protected:
                continue
            song_dir = root / _slugify_song_id(song.id)
            disk_bytes = self.compute_dir_size(song_dir)
            if song_dir.exists():
                shutil.rmtree(song_dir, ignore_errors=True)

            freed = max(song.size_bytes, disk_bytes)
            await self.db.clear_song_media(song.id)
            used_bytes = max(0, used_bytes - song.size_bytes)
            freed_bytes += freed
            evicted_song_ids.append(song.id)

        return {"evicted_song_ids": evicted_song_ids, "freed_bytes": freed_bytes}

    async def clear_song_cache(self, song_id: str) -> bool:
        song = await self.db.get_song(song_id)
        root = self.get_cache_root()
        song_dir = root / _slugify_song_id(song_id)
        existed = song is not None or song_dir.exists()
        if song_dir.exists():
            shutil.rmtree(song_dir, ignore_errors=True)
        if song is not None:
            await self.db.clear_song_media(song_id)
        return existed
