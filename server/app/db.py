from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import aiosqlite

from app.models import MediaStage, SongRecord


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _row_to_song(row: aiosqlite.Row) -> SongRecord:
    keys = set(row.keys())
    return SongRecord(
        id=row["id"],
        title=row["title"],
        artist=row["artist"],
        source=row["source"],
        video_url=row["video_url"],
        duration_sec=row["duration_sec"],
        thumbnail_url=row["thumbnail_url"],
        vocal_type=row["vocal_type"],
        default_hide_overlay=bool(row["default_hide_overlay"]),
        language=row["language"],
        stage=row["stage"],
        is_favorite=bool(row["is_favorite"]),
        lyric_offset_ms=row["lyric_offset_ms"],
        high_score=row["high_score"],
        play_count=row["play_count"],
        size_bytes=row["size_bytes"],
        last_played_at=row["last_played_at"],
        created_at=row["created_at"],
        video_path=row["video_path"],
        lyrics_path=row["lyrics_path"],
        instrumental_path=row["instrumental_path"] if "instrumental_path" in keys else None,
        vocals_path=row["vocals_path"] if "vocals_path" in keys else None,
        pitch_guide_path=row["pitch_guide_path"] if "pitch_guide_path" in keys else None,
        stems_ready=bool(row["stems_ready"]),
        has_pitch_guide=bool(row["has_pitch_guide"]) if "has_pitch_guide" in keys else False,
        has_word_timing=bool(row["has_word_timing"]) if "has_word_timing" in keys else False,
        error_message=row["error_message"],
    )


class Database:
    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path)
        self._conn: Optional[aiosqlite.Connection] = None

    async def init(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = await aiosqlite.connect(self.db_path)
        self._conn.row_factory = aiosqlite.Row
        await self._conn.execute("PRAGMA journal_mode=WAL;")
        await self._conn.execute("PRAGMA foreign_keys=ON;")
        await self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS songs (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                artist TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'songs',
                video_url TEXT,
                duration_sec REAL,
                thumbnail_url TEXT,
                vocal_type TEXT NOT NULL DEFAULT 'full',
                default_hide_overlay INTEGER NOT NULL DEFAULT 0,
                language TEXT NOT NULL DEFAULT 'unknown',
                stage TEXT NOT NULL DEFAULT 'none',
                is_favorite INTEGER NOT NULL DEFAULT 0,
                lyric_offset_ms INTEGER NOT NULL DEFAULT 0,
                high_score REAL,
                play_count INTEGER NOT NULL DEFAULT 0,
                size_bytes INTEGER NOT NULL DEFAULT 0,
                last_played_at TEXT,
                created_at TEXT NOT NULL,
                video_path TEXT,
                lyrics_path TEXT,
                instrumental_path TEXT,
                vocals_path TEXT,
                pitch_guide_path TEXT,
                stems_ready INTEGER NOT NULL DEFAULT 0,
                has_pitch_guide INTEGER NOT NULL DEFAULT 0,
                has_word_timing INTEGER NOT NULL DEFAULT 0,
                error_message TEXT
            );

            CREATE TABLE IF NOT EXISTS play_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                song_id TEXT NOT NULL,
                played_at TEXT NOT NULL,
                score REAL,
                FOREIGN KEY(song_id) REFERENCES songs(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS high_scores (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                song_id TEXT NOT NULL,
                score REAL NOT NULL,
                achieved_at TEXT NOT NULL,
                FOREIGN KEY(song_id) REFERENCES songs(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_songs_favorite_size
                ON songs(is_favorite, size_bytes);
            CREATE INDEX IF NOT EXISTS idx_play_history_played_at
                ON play_history(played_at DESC);
            CREATE INDEX IF NOT EXISTS idx_high_scores_score
                ON high_scores(song_id, score DESC);
            """
        )
        async with self._conn.execute("PRAGMA table_info(songs)") as cursor:
            existing_cols = {row["name"] for row in await cursor.fetchall()}

        migrations = [
            ("instrumental_path", "TEXT"),
            ("vocals_path", "TEXT"),
            ("pitch_guide_path", "TEXT"),
            ("has_pitch_guide", "INTEGER NOT NULL DEFAULT 0"),
            ("has_word_timing", "INTEGER NOT NULL DEFAULT 0"),
        ]
        for col_name, col_def in migrations:
            if col_name not in existing_cols:
                await self._conn.execute(
                    f"ALTER TABLE songs ADD COLUMN {col_name} {col_def}"
                )

        await self._conn.commit()

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    @property
    def conn(self) -> aiosqlite.Connection:
        if self._conn is None:
            raise RuntimeError("Database is not initialized. Call await db.init() first.")
        return self._conn

    async def upsert_song(self, song: SongRecord) -> SongRecord:
        existing = await self.get_song(song.id)
        now = _utc_now()

        if existing is None:
            created_at = song.created_at or now
            await self.conn.execute(
                """
                INSERT INTO songs (
                    id, title, artist, source, video_url, duration_sec, thumbnail_url,
                    vocal_type, default_hide_overlay, language, stage, is_favorite,
                    lyric_offset_ms, high_score, play_count, size_bytes,
                    last_played_at, created_at, video_path, lyrics_path,
                    instrumental_path, vocals_path, pitch_guide_path,
                    stems_ready, has_pitch_guide, has_word_timing, error_message
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    song.id,
                    song.title,
                    song.artist,
                    song.source,
                    song.video_url,
                    song.duration_sec,
                    song.thumbnail_url,
                    song.vocal_type,
                    int(song.default_hide_overlay),
                    song.language,
                    song.stage,
                    int(song.is_favorite),
                    song.lyric_offset_ms,
                    song.high_score,
                    song.play_count,
                    song.size_bytes,
                    song.last_played_at,
                    created_at,
                    song.video_path,
                    song.lyrics_path,
                    song.instrumental_path,
                    song.vocals_path,
                    song.pitch_guide_path,
                    int(song.stems_ready),
                    int(song.has_pitch_guide),
                    int(song.has_word_timing),
                    song.error_message,
                ),
            )
            await self.conn.commit()
            result = await self.get_song(song.id)
            assert result is not None
            return result

        # Preserve cached state, favorites, offsets, and play stats when re-upserting search metadata
        stage = song.stage if song.stage != "none" else existing.stage
        video_path = song.video_path if song.video_path is not None else existing.video_path
        lyrics_path = song.lyrics_path if song.lyrics_path is not None else existing.lyrics_path
        instrumental_path = (
            song.instrumental_path
            if song.instrumental_path is not None
            else existing.instrumental_path
        )
        vocals_path = song.vocals_path if song.vocals_path is not None else existing.vocals_path
        pitch_guide_path = (
            song.pitch_guide_path
            if song.pitch_guide_path is not None
            else existing.pitch_guide_path
        )
        size_bytes = song.size_bytes if song.size_bytes > 0 else existing.size_bytes
        stems_ready = song.stems_ready or existing.stems_ready
        has_pitch_guide = song.has_pitch_guide or existing.has_pitch_guide
        has_word_timing = song.has_word_timing or existing.has_word_timing
        is_favorite = song.is_favorite or existing.is_favorite
        lyric_offset_ms = (
            song.lyric_offset_ms
            if song.lyric_offset_ms != 0
            else existing.lyric_offset_ms
        )
        play_count = max(existing.play_count, song.play_count)
        if existing.high_score is not None and song.high_score is not None:
            high_score = max(existing.high_score, song.high_score)
        else:
            high_score = song.high_score if song.high_score is not None else existing.high_score
        language = song.language if song.language != "unknown" else existing.language
        video_url = song.video_url if song.video_url is not None else existing.video_url
        duration_sec = (
            song.duration_sec if song.duration_sec is not None else existing.duration_sec
        )
        thumbnail_url = (
            song.thumbnail_url if song.thumbnail_url is not None else existing.thumbnail_url
        )
        last_played_at = song.last_played_at or existing.last_played_at
        error_message = (
            song.error_message if song.stage == "error" else existing.error_message
        )

        await self.conn.execute(
            """
            UPDATE songs SET
                title = ?,
                artist = ?,
                source = ?,
                video_url = ?,
                duration_sec = ?,
                thumbnail_url = ?,
                vocal_type = ?,
                default_hide_overlay = ?,
                language = ?,
                stage = ?,
                is_favorite = ?,
                lyric_offset_ms = ?,
                high_score = ?,
                play_count = ?,
                size_bytes = ?,
                last_played_at = ?,
                video_path = ?,
                lyrics_path = ?,
                instrumental_path = ?,
                vocals_path = ?,
                pitch_guide_path = ?,
                stems_ready = ?,
                has_pitch_guide = ?,
                has_word_timing = ?,
                error_message = ?
            WHERE id = ?
            """,
            (
                song.title,
                song.artist,
                song.source,
                video_url,
                duration_sec,
                thumbnail_url,
                song.vocal_type,
                int(song.default_hide_overlay),
                language,
                stage,
                int(is_favorite),
                lyric_offset_ms,
                high_score,
                play_count,
                size_bytes,
                last_played_at,
                video_path,
                lyrics_path,
                instrumental_path,
                vocals_path,
                pitch_guide_path,
                int(stems_ready),
                int(has_pitch_guide),
                int(has_word_timing),
                error_message,
                song.id,
            ),
        )
        await self.conn.commit()
        result = await self.get_song(song.id)
        assert result is not None
        return result

    async def get_song(self, song_id: str) -> Optional[SongRecord]:
        async with self.conn.execute(
            "SELECT * FROM songs WHERE id = ?", (song_id,)
        ) as cursor:
            row = await cursor.fetchone()
        return _row_to_song(row) if row is not None else None

    async def list_songs(
        self,
        favorites_only: bool = False,
        query: Optional[str] = None,
        limit: int = 100,
    ) -> list[SongRecord]:
        clauses: list[str] = []
        params: list[Any] = []

        if favorites_only:
            clauses.append("is_favorite = 1")
        if query:
            like = f"%{query.strip()}%"
            clauses.append("(LOWER(title) LIKE LOWER(?) OR LOWER(artist) LIKE LOWER(?))")
            params.extend([like, like])

        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"""
            SELECT * FROM songs
            {where}
            ORDER BY COALESCE(last_played_at, created_at) DESC, created_at DESC
            LIMIT ?
        """
        params.append(limit)
        async with self.conn.execute(sql, tuple(params)) as cursor:
            rows = await cursor.fetchall()
        return [_row_to_song(row) for row in rows]

    async def set_favorite(
        self, song_id: str, is_favorite: bool
    ) -> Optional[SongRecord]:
        await self.conn.execute(
            "UPDATE songs SET is_favorite = ? WHERE id = ?",
            (int(is_favorite), song_id),
        )
        await self.conn.commit()
        return await self.get_song(song_id)

    async def set_lyric_offset(
        self, song_id: str, offset_ms: int
    ) -> Optional[SongRecord]:
        await self.conn.execute(
            "UPDATE songs SET lyric_offset_ms = ? WHERE id = ?",
            (int(offset_ms), song_id),
        )
        await self.conn.commit()
        return await self.get_song(song_id)

    async def update_song_stage(
        self,
        song_id: str,
        stage: MediaStage,
        video_path: Optional[str] = None,
        lyrics_path: Optional[str] = None,
        size_bytes: Optional[int] = None,
        duration_sec: Optional[float] = None,
        language: Optional[str] = None,
        error_message: Optional[str] = None,
    ) -> Optional[SongRecord]:
        sets = ["stage = ?", "error_message = ?"]
        params: list[Any] = [stage, error_message]

        if video_path is not None:
            sets.append("video_path = ?")
            params.append(video_path)
        if lyrics_path is not None:
            sets.append("lyrics_path = ?")
            params.append(lyrics_path)
        if size_bytes is not None:
            sets.append("size_bytes = ?")
            params.append(size_bytes)
        if duration_sec is not None:
            sets.append("duration_sec = ?")
            params.append(duration_sec)
        if language is not None:
            sets.append("language = ?")
            params.append(language)

        params.append(song_id)
        await self.conn.execute(
            f"UPDATE songs SET {', '.join(sets)} WHERE id = ?",
            tuple(params),
        )
        await self.conn.commit()
        return await self.get_song(song_id)

    async def update_song_hd(
        self,
        song_id: str,
        stage: MediaStage = "hd_ready",
        instrumental_path: Optional[str] = None,
        vocals_path: Optional[str] = None,
        pitch_guide_path: Optional[str] = None,
        lyrics_path: Optional[str] = None,
        stems_ready: Optional[bool] = None,
        has_pitch_guide: Optional[bool] = None,
        has_word_timing: Optional[bool] = None,
        size_bytes: Optional[int] = None,
        language: Optional[str] = None,
        error_message: Optional[str] = None,
    ) -> Optional[SongRecord]:
        sets = ["stage = ?", "error_message = ?"]
        params: list[Any] = [stage, error_message]

        if instrumental_path is not None:
            sets.append("instrumental_path = ?")
            params.append(instrumental_path)
        if vocals_path is not None:
            sets.append("vocals_path = ?")
            params.append(vocals_path)
        if pitch_guide_path is not None:
            sets.append("pitch_guide_path = ?")
            params.append(pitch_guide_path)
        if lyrics_path is not None:
            sets.append("lyrics_path = ?")
            params.append(lyrics_path)
        if stems_ready is not None:
            sets.append("stems_ready = ?")
            params.append(int(stems_ready))
        if has_pitch_guide is not None:
            sets.append("has_pitch_guide = ?")
            params.append(int(has_pitch_guide))
        if has_word_timing is not None:
            sets.append("has_word_timing = ?")
            params.append(int(has_word_timing))
        if size_bytes is not None:
            sets.append("size_bytes = ?")
            params.append(size_bytes)
        if language is not None:
            sets.append("language = ?")
            params.append(language)

        params.append(song_id)
        await self.conn.execute(
            f"UPDATE songs SET {', '.join(sets)} WHERE id = ?",
            tuple(params),
        )
        await self.conn.commit()
        return await self.get_song(song_id)

    async def update_song_video_url(
        self,
        song_id: str,
        video_url: str,
        thumbnail_url: Optional[str] = None,
    ) -> Optional[SongRecord]:
        if thumbnail_url is not None:
            await self.conn.execute(
                "UPDATE songs SET video_url = ?, thumbnail_url = ? WHERE id = ?",
                (video_url, thumbnail_url, song_id),
            )
        else:
            await self.conn.execute(
                "UPDATE songs SET video_url = ? WHERE id = ?",
                (video_url, song_id),
            )
        await self.conn.commit()
        return await self.get_song(song_id)

    async def record_play(
        self, song_id: str, score: Optional[float] = None
    ) -> None:
        now = _utc_now()
        await self.conn.execute(
            """
            UPDATE songs
            SET play_count = play_count + 1,
                last_played_at = ?
            WHERE id = ?
            """,
            (now, song_id),
        )
        await self.conn.execute(
            "INSERT INTO play_history (song_id, played_at, score) VALUES (?, ?, ?)",
            (song_id, now, score),
        )
        if score is not None:
            await self.conn.execute(
                "INSERT INTO high_scores (song_id, score, achieved_at) VALUES (?, ?, ?)",
                (song_id, score, now),
            )
            await self.conn.execute(
                """
                UPDATE songs
                SET high_score = CASE
                    WHEN high_score IS NULL OR ? > high_score THEN ?
                    ELSE high_score
                END
                WHERE id = ?
                """,
                (score, score, song_id),
            )
        await self.conn.commit()

    async def get_history(self, limit: int = 50) -> list[dict[str, Any]]:
        async with self.conn.execute(
            """
            SELECT h.id, h.song_id, h.played_at, h.score,
                   s.title, s.artist, s.thumbnail_url, s.source
            FROM play_history h
            JOIN songs s ON s.id = h.song_id
            ORDER BY h.played_at DESC, h.id DESC
            LIMIT ?
            """,
            (limit,),
        ) as cursor:
            rows = await cursor.fetchall()
        return [dict(row) for row in rows]

    async def get_high_scores(
        self, song_id: Optional[str] = None, limit: int = 50
    ) -> list[dict[str, Any]]:
        if song_id is not None:
            sql = """
                SELECT hs.id, hs.song_id, hs.score, hs.achieved_at,
                       s.title, s.artist, s.thumbnail_url
                FROM high_scores hs
                JOIN songs s ON s.id = hs.song_id
                WHERE hs.song_id = ?
                ORDER BY hs.score DESC, hs.achieved_at DESC
                LIMIT ?
            """
            params: tuple[Any, ...] = (song_id, limit)
        else:
            sql = """
                SELECT hs.id, hs.song_id, hs.score, hs.achieved_at,
                       s.title, s.artist, s.thumbnail_url
                FROM high_scores hs
                JOIN songs s ON s.id = hs.song_id
                ORDER BY hs.score DESC, hs.achieved_at DESC
                LIMIT ?
            """
            params = (limit,)

        async with self.conn.execute(sql, params) as cursor:
            rows = await cursor.fetchall()
        return [dict(row) for row in rows]

    async def list_evictable_songs(self) -> list[SongRecord]:
        async with self.conn.execute(
            """
            SELECT * FROM songs
            WHERE is_favorite = 0 AND size_bytes > 0
            ORDER BY COALESCE(last_played_at, created_at) ASC, created_at ASC
            """
        ) as cursor:
            rows = await cursor.fetchall()
        return [_row_to_song(row) for row in rows]

    async def clear_song_media(self, song_id: str) -> None:
        await self.conn.execute(
            """
            UPDATE songs
            SET stage = 'none',
                video_path = NULL,
                lyrics_path = NULL,
                instrumental_path = NULL,
                vocals_path = NULL,
                pitch_guide_path = NULL,
                size_bytes = 0,
                stems_ready = 0,
                has_pitch_guide = 0,
                has_word_timing = 0,
                error_message = NULL
            WHERE id = ?
            """,
            (song_id,),
        )
        await self.conn.commit()
