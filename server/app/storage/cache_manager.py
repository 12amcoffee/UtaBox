from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Optional

from app.config import SettingsManager
from app.db import Database
from app.models import SongRecord, StorageStats

_SAFE_SLUG_RE = re.compile(r"[^A-Za-z0-9._-]+")
_VIDEO_EXTS = (".mp4", ".mkv", ".webm", ".mov", ".m4v")
_AUDIO_EXTS = (".m4a", ".wav", ".mp3", ".flac", ".ogg")
_MEDIA_EXTS = set(_VIDEO_EXTS + _AUDIO_EXTS)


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

    @staticmethod
    def _infer_song_id_and_source(dir_name: str, lyrics_meta: dict[str, Any]) -> tuple[str, str]:
        raw_id = lyrics_meta.get("song_id")
        if isinstance(raw_id, str) and raw_id.strip():
            sid = raw_id.strip()
        elif dir_name.startswith("yt_"):
            sid = f"yt:{dir_name[3:]}"
        elif dir_name.startswith("bili_"):
            sid = f"bili:{dir_name[5:]}"
        elif dir_name.startswith("nico_"):
            sid = f"nico:{dir_name[5:]}"
        elif dir_name.startswith("song_"):
            sid = f"song:{dir_name[5:]}"
        else:
            sid = f"local:{dir_name}"

        if sid.startswith("yt:"):
            source = "youtube"
        elif sid.startswith("bili:"):
            source = "bilibili"
        elif sid.startswith("nico:"):
            source = "nicokara"
        elif sid.startswith("song:"):
            source = "songs"
        else:
            source = "local"
        return sid, source

    @staticmethod
    def _find_first_file(directory: Path, stem: str, exts: tuple[str, ...]) -> Optional[Path]:
        for ext in exts:
            candidate = directory / f"{stem}{ext}"
            if candidate.is_file():
                return candidate
        return None

    @staticmethod
    def _read_json_dict(path: Path) -> dict[str, Any]:
        if not path.is_file():
            return {}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    @staticmethod
    def _parse_artist_title(stem: str) -> tuple[str, str]:
        if " - " in stem:
            artist, title = stem.split(" - ", 1)
            if artist.strip() and title.strip():
                return artist.strip(), title.strip()
        return "", stem.strip() or "Untitled Track"

    @staticmethod
    def _probe_media_metadata(media_path: Path) -> tuple[Optional[float], str, str]:
        ffprobe_bin = shutil.which("ffprobe")
        if not ffprobe_bin:
            return None, "", ""
        try:
            proc = subprocess.run(
                [
                    ffprobe_bin,
                    "-v",
                    "quiet",
                    "-print_format",
                    "json",
                    "-show_format",
                    str(media_path),
                ],
                capture_output=True,
                text=True,
                timeout=4,
                check=False,
            )
            if proc.returncode != 0 or not proc.stdout:
                return None, "", ""
            fmt = json.loads(proc.stdout).get("format") or {}
            duration_raw = fmt.get("duration")
            duration_sec = float(duration_raw) if duration_raw is not None else None
            tags = fmt.get("tags") or {}
            title = str(tags.get("title") or tags.get("TITLE") or "").strip()
            artist = str(tags.get("artist") or tags.get("ARTIST") or "").strip()
            return duration_sec, title, artist
        except Exception:
            return None, "", ""

    @staticmethod
    def _fetch_youtube_oembed(video_id: str) -> dict[str, Any]:
        url = (
            "https://www.youtube.com/oembed?url="
            + urllib.parse.quote(f"https://www.youtube.com/watch?v={video_id}", safe="")
            + "&format=json"
        )
        try:
            with urllib.request.urlopen(url, timeout=3) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    @staticmethod
    def _is_placeholder_title(title: str, dir_name: str) -> bool:
        return not title or title == dir_name or title.startswith(("song_", "yt_", "bili_", "nico_"))

    async def scan_library_folder(self, folder_path: Optional[Path | str] = None) -> dict[str, Any]:
        """Discover existing cached song directories and loose media files in the target folder."""
        root = Path(folder_path).expanduser() if folder_path else self.get_cache_root()
        if not root.exists() or not root.is_dir():
            return {
                "cache_dir": str(root),
                "scanned": 0,
                "added": 0,
                "updated": 0,
                "unchanged": 0,
            }

        scanned = 0
        added = 0
        updated = 0
        unchanged = 0

        async def _upsert_discovered(candidate: SongRecord) -> None:
            nonlocal scanned, added, updated, unchanged
            scanned += 1
            existing = await self.db.get_song(candidate.id)
            if existing is None:
                await self.db.upsert_song(candidate)
                added += 1
                return

            # Preserve existing title/artist/source/metadata when already in DB,
            # unless the DB only holds a raw folder-name placeholder.
            use_candidate_title = (
                self._is_placeholder_title(existing.title, candidate.title)
                and not self._is_placeholder_title(candidate.title, "")
            )
            merged = candidate.model_copy(
                update={
                    "title": candidate.title if use_candidate_title else (existing.title or candidate.title),
                    "artist": candidate.artist if (use_candidate_title and candidate.artist) else (existing.artist or candidate.artist),
                    "source": existing.source or candidate.source,
                    "duration_sec": existing.duration_sec if existing.duration_sec is not None else candidate.duration_sec,
                    "thumbnail_url": existing.thumbnail_url or candidate.thumbnail_url,
                    "video_url": existing.video_url or candidate.video_url,
                    "language": existing.language if existing.language != "unknown" else candidate.language,
                    "is_favorite": existing.is_favorite,
                    "lyric_offset_ms": existing.lyric_offset_ms,
                    "high_score": existing.high_score,
                    "play_count": existing.play_count,
                    "last_played_at": existing.last_played_at,
                    "created_at": existing.created_at,
                }
            )
            changed = (
                existing.title != merged.title
                or existing.artist != merged.artist
                or existing.duration_sec != merged.duration_sec
                or existing.thumbnail_url != merged.thumbnail_url
                or existing.video_path != merged.video_path
                or existing.lyrics_path != merged.lyrics_path
                or existing.instrumental_path != merged.instrumental_path
                or existing.vocals_path != merged.vocals_path
                or existing.pitch_guide_path != merged.pitch_guide_path
                or existing.stems_ready != merged.stems_ready
                or existing.has_pitch_guide != merged.has_pitch_guide
                or existing.size_bytes != merged.size_bytes
                or existing.stage != merged.stage
            )
            if changed:
                await self.db.upsert_song(merged)
                updated += 1
            else:
                unchanged += 1

        for entry in sorted(root.iterdir(), key=lambda p: p.name.lower()):
            if entry.name.startswith("."):
                continue

            if entry.is_dir():
                video_file = self._find_first_file(entry, "video", _VIDEO_EXTS)
                inst_file = self._find_first_file(entry, "instrumental", _AUDIO_EXTS)
                vocals_file = self._find_first_file(entry, "vocals", _AUDIO_EXTS)
                lyrics_file = entry / "lyrics.json" if (entry / "lyrics.json").is_file() else None
                pitch_file = (
                    entry / "pitch_guide.json" if (entry / "pitch_guide.json").is_file() else None
                )

                # If this directory isn't a UtaBox song cache folder, skip or scan loose media inside
                if not any((video_file, inst_file, vocals_file)):
                    for sub_file in sorted(entry.rglob("*"), key=lambda p: p.name.lower()):
                        if sub_file.is_file() and not sub_file.name.startswith(".") and sub_file.suffix.lower() in _MEDIA_EXTS:
                            rel = sub_file.relative_to(root).as_posix()
                            sid = f"local:{hashlib.sha1(rel.encode('utf-8')).hexdigest()[:12]}"
                            artist, title = self._parse_artist_title(sub_file.stem)
                            lrc_sidecar = sub_file.with_suffix(".lrc")
                            record = SongRecord(
                                id=sid,
                                title=title,
                                artist=artist,
                                source="local",
                                stage="stage1_ready",
                                size_bytes=sub_file.stat().st_size,
                                video_path=str(sub_file),
                                lyrics_path=str(lrc_sidecar) if lrc_sidecar.is_file() else None,
                            )
                            await _upsert_discovered(record)
                    continue

                lyrics_meta = self._read_json_dict(lyrics_file) if lyrics_file else {}
                meta_path = entry / "meta.json"
                meta_json = self._read_json_dict(meta_path)
                sid, inferred_source = self._infer_song_id_and_source(entry.name, lyrics_meta)

                stems_ready = bool(inst_file and vocals_file)
                has_pitch_guide = pitch_file is not None
                has_word_timing = bool(lyrics_meta.get("has_word_timing", False))
                language = str(lyrics_meta.get("language") or meta_json.get("language") or "unknown")
                stage = "hd_ready" if stems_ready else "stage1_ready"

                title = str(meta_json.get("title") or "").strip()
                artist = str(meta_json.get("artist") or "").strip()
                source = str(meta_json.get("source") or inferred_source)
                duration_sec_raw = meta_json.get("duration_sec")
                duration_sec = float(duration_sec_raw) if duration_sec_raw is not None else None
                thumbnail_url = meta_json.get("thumbnail_url")
                video_url = meta_json.get("video_url")

                # Enrich missing metadata from YouTube oEmbed / ffprobe
                if (not title or duration_sec is None) and (video_file or inst_file):
                    probe_target = video_file or inst_file
                    if probe_target is not None:
                        p_dur, p_title, p_artist = self._probe_media_metadata(probe_target)
                        if duration_sec is None and p_dur is not None:
                            duration_sec = p_dur
                        if not title and p_title:
                            title = p_title
                        if not artist and p_artist:
                            artist = p_artist

                if not title and sid.startswith("yt:"):
                    yt_id = sid[3:]
                    oembed = self._fetch_youtube_oembed(yt_id)
                    if oembed.get("title"):
                        title = str(oembed["title"]).strip()
                        if not artist and oembed.get("author_name"):
                            artist = str(oembed["author_name"]).strip()
                        if not thumbnail_url and oembed.get("thumbnail_url"):
                            thumbnail_url = str(oembed["thumbnail_url"]).strip()
                        if not video_url:
                            video_url = f"https://www.youtube.com/watch?v={yt_id}"
                        try:
                            meta_path.write_text(
                                json.dumps(
                                    {
                                        "song_id": sid,
                                        "title": title,
                                        "artist": artist,
                                        "source": source,
                                        "duration_sec": duration_sec,
                                        "thumbnail_url": thumbnail_url,
                                        "video_url": video_url,
                                        "language": language,
                                    },
                                    ensure_ascii=False,
                                    indent=2,
                                ),
                                encoding="utf-8",
                            )
                        except OSError:
                            pass

                if not title:
                    title = entry.name

                record = SongRecord(
                    id=sid,
                    title=title,
                    artist=artist,
                    source=source,
                    video_url=video_url,
                    duration_sec=duration_sec,
                    thumbnail_url=thumbnail_url,
                    language=language,
                    stage=stage,
                    size_bytes=self.compute_dir_size(entry),
                    video_path=str(video_file) if video_file else None,
                    lyrics_path=str(lyrics_file) if lyrics_file else None,
                    instrumental_path=str(inst_file) if inst_file else None,
                    vocals_path=str(vocals_file) if vocals_file else None,
                    pitch_guide_path=str(pitch_file) if pitch_file else None,
                    stems_ready=stems_ready,
                    has_pitch_guide=has_pitch_guide,
                    has_word_timing=has_word_timing,
                )
                await _upsert_discovered(record)

            elif entry.is_file() and entry.suffix.lower() in _MEDIA_EXTS:
                rel = entry.relative_to(root).as_posix()
                sid = f"local:{hashlib.sha1(rel.encode('utf-8')).hexdigest()[:12]}"
                artist, title = self._parse_artist_title(entry.stem)
                lrc_sidecar = entry.with_suffix(".lrc")
                record = SongRecord(
                    id=sid,
                    title=title,
                    artist=artist,
                    source="local",
                    stage="stage1_ready",
                    size_bytes=entry.stat().st_size,
                    video_path=str(entry),
                    lyrics_path=str(lrc_sidecar) if lrc_sidecar.is_file() else None,
                )
                await _upsert_discovered(record)

        return {
            "cache_dir": str(root),
            "scanned": scanned,
            "added": added,
            "updated": updated,
            "unchanged": unchanged,
        }
