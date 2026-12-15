from __future__ import annotations

import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

import aiosqlite
import pytest
from fastapi.testclient import TestClient

from app.db import Database
from app.main import create_app
from app.models import (
    LyricLine,
    LyricToken,
    LyricsDocument,
    PitchGuideDocument,
    SongRecord,
)
from app.pitch.extractor import extract_pitch_guide


def _generate_two_tone_audio(output_path: Path, codec_args: list[str]) -> None:
    ffmpeg_bin = shutil.which("ffmpeg")
    assert ffmpeg_bin, "ffmpeg binary is required for Phase 3 pitch tests"
    cmd = [
        ffmpeg_bin,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=16000:duration=1",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=523.25:sample_rate=16000:duration=1",
        "-filter_complex",
        "[0:a][1:a]concat=n=2:v=0:a=1[out]",
        "-map",
        "[out]",
        *codec_args,
        str(output_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert proc.returncode == 0, f"ffmpeg failed: {proc.stderr}"
    assert output_path.is_file() and output_path.stat().st_size > 0


def _generate_silent_m4a(output_path: Path, duration: float = 0.5) -> None:
    ffmpeg_bin = shutil.which("ffmpeg")
    assert ffmpeg_bin, "ffmpeg binary is required for Phase 3 media tests"
    cmd = [
        ffmpeg_bin,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"anullsrc=r=44100:cl=stereo:d={duration}",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        str(output_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert proc.returncode == 0, f"ffmpeg failed: {proc.stderr}"
    assert output_path.is_file() and output_path.stat().st_size > 0


async def test_extract_pitch_guide_synthetic_sine(tmp_path: Path) -> None:
    wav_path = tmp_path / "sine_two_notes.wav"
    _generate_two_tone_audio(wav_path, ["-c:a", "pcm_s16le"])

    doc = await extract_pitch_guide(wav_path, "test:sine")
    assert doc.song_id == "test:sine"
    assert len(doc.notes) >= 2
    assert 36 <= doc.min_midi <= 60
    assert 64 <= doc.max_midi <= 92

    has_a4 = any(abs(note.midi - 69.0) <= 0.5 for note in doc.notes)
    has_c5 = any(abs(note.midi - 72.0) <= 0.5 for note in doc.notes)
    assert has_a4, f"Expected ~69.0 MIDI note in {doc.notes}"
    assert has_c5, f"Expected ~72.0 MIDI note in {doc.notes}"


async def test_sqlite_phase1_to_phase3_migration_preserves_rows(tmp_path: Path) -> None:
    db_path = tmp_path / "legacy_phase1.db"

    conn = await aiosqlite.connect(db_path)
    await conn.executescript(
        """
        CREATE TABLE songs (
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
            stems_ready INTEGER NOT NULL DEFAULT 0,
            error_message TEXT
        );
        """
    )
    await conn.execute(
        """
        INSERT INTO songs (
            id, title, artist, source, duration_sec, vocal_type, language,
            stage, is_favorite, lyric_offset_ms, high_score, play_count,
            size_bytes, created_at, video_path, stems_ready
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            "yt:legacy_song",
            "Legacy Anthem",
            "Retro Artist",
            "songs",
            210.0,
            "full",
            "ja",
            "stage1_ready",
            1,
            -250,
            93.5,
            4,
            1048576,
            "2026-01-01T00:00:00+00:00",
            "/tmp/legacy/video.mp4",
            0,
        ),
    )
    await conn.commit()
    await conn.close()

    db = Database(db_path)
    await db.init()
    try:
        async with db.conn.execute("PRAGMA table_info(songs)") as cursor:
            cols = {row["name"] for row in await cursor.fetchall()}

        expected_new_cols = {
            "instrumental_path",
            "vocals_path",
            "pitch_guide_path",
            "has_pitch_guide",
            "has_word_timing",
        }
        assert expected_new_cols.issubset(cols), f"Missing migrated columns: {expected_new_cols - cols}"

        migrated = await db.get_song("yt:legacy_song")
        assert migrated is not None
        assert migrated.title == "Legacy Anthem"
        assert migrated.artist == "Retro Artist"
        assert migrated.stage == "stage1_ready"
        assert migrated.is_favorite is True
        assert migrated.lyric_offset_ms == -250
        assert migrated.high_score == 93.5
        assert migrated.play_count == 4
        assert migrated.size_bytes == 1048576
        assert migrated.stems_ready is False
        assert migrated.instrumental_path is None
        assert migrated.vocals_path is None
        assert migrated.pitch_guide_path is None
        assert migrated.has_pitch_guide is False
        assert migrated.has_word_timing is False
    finally:
        await db.close()


def test_stage2_e2e_and_media_endpoints(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.ai.furigana_llm as furigana_llm_mod

    cache_dir = tmp_path / "cache"
    db_path = tmp_path / "karaoke.db"
    config_path = tmp_path / "settings.json"

    inst_fixture = tmp_path / "inst_fixture.m4a"
    vocals_fixture = tmp_path / "vocals_fixture.m4a"
    _generate_silent_m4a(inst_fixture, duration=0.5)
    _generate_two_tone_audio(
        vocals_fixture,
        ["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
    )

    llm_calls: list[dict[str, Any]] = []

    class FakeHttpResponse:
        def __init__(self, payload: dict[str, Any]) -> None:
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return self._payload

    class FakeAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            self.kwargs = kwargs

        async def __aenter__(self) -> FakeAsyncClient:
            return self

        async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
            return None

        async def post(self, url: str, **kwargs: Any) -> FakeHttpResponse:
            llm_calls.append({"url": url, **kwargs})
            return FakeHttpResponse(
                {
                    "choices": [
                        {
                            "message": {
                                "content": '{"corrections": [{"line": 0, "text": "宇宙", "ruby": "そら"}]}'
                            }
                        }
                    ]
                }
            )

    monkeypatch.setattr(furigana_llm_mod.httpx, "AsyncClient", FakeAsyncClient)

    app = create_app(db_path=db_path, config_path=config_path, enable_mdns=False)

    with TestClient(app) as client:
        patch_resp = client.patch(
            "/api/settings",
            json={
                "storage": {"cache_dir": str(cache_dir)},
                "ai": {
                    "llm_provider": "opencode_go",
                    "llm_api_key": "test-opencode-key",
                },
            },
        )
        assert patch_resp.status_code == 200

        song_id = "yt:stage2_e2e"
        song_dir = app.state.cache_manager.get_song_dir(song_id)
        video_path = song_dir / "video.mp4"
        video_path.write_bytes(b"FAKE_STAGE1_MP4_BYTES_" * 16)

        baseline_lyrics = LyricsDocument(
            song_id=song_id,
            language="ja",
            source="test",
            synced=True,
            has_word_timing=False,
            lines=[
                LyricLine(
                    start=0.0,
                    end=2.0,
                    text="宇宙を翔ける",
                    tokens=[
                        LyricToken(
                            text="宇宙",
                            start=0.0,
                            end=0.8,
                            ruby="うちゅう",
                            roman="uchuu",
                        ),
                        LyricToken(
                            text="を",
                            start=0.8,
                            end=1.1,
                            ruby=None,
                            roman="o",
                        ),
                        LyricToken(
                            text="翔ける",
                            start=1.1,
                            end=2.0,
                            ruby="かける",
                            roman="kakeru",
                        ),
                    ],
                )
            ],
        )
        lyrics_path = song_dir / "lyrics.json"
        lyrics_path.write_text(baseline_lyrics.model_dump_json(indent=2), encoding="utf-8")

        client.portal.call(
            app.state.db.upsert_song,
            SongRecord(
                id=song_id,
                title="Starlight",
                artist="Unit Tester",
                source="youtube",
                duration_sec=2.0,
                vocal_type="full",
                language="ja",
                stage="stage1_ready",
                video_path=str(video_path),
                lyrics_path=str(lyrics_path),
                size_bytes=app.state.cache_manager.compute_dir_size(song_dir),
            ),
        )

        class FakeStemSeparator:
            async def separate(self, input_media_path: Path, output_dir: Path) -> tuple[Path, Path]:
                output_dir.mkdir(parents=True, exist_ok=True)
                inst_out = output_dir / "instrumental.m4a"
                voc_out = output_dir / "vocals.m4a"
                shutil.copyfile(inst_fixture, inst_out)
                shutil.copyfile(vocals_fixture, voc_out)
                return inst_out, voc_out

        class FakeWordAligner:
            async def align(
                self,
                vocals_path: Path,
                existing_lyrics: LyricsDocument | None,
                sid: str,
            ) -> LyricsDocument | None:
                if existing_lyrics is None:
                    return None
                return existing_lyrics.model_copy(update={"has_word_timing": True})

        app.state.stage2_worker.stem_separator = FakeStemSeparator()
        app.state.stage2_worker.word_aligner = FakeWordAligner()

        upgrade_resp = client.post(f"/api/room/songs/{song_id}/upgrade-hd")
        assert upgrade_resp.status_code == 200
        assert upgrade_resp.json() == {"queued": True, "song_id": song_id}

        deadline = time.monotonic() + 15.0
        song_data: dict[str, Any] = {}
        while time.monotonic() < deadline:
            res = client.get(f"/api/library/songs/{song_id}")
            assert res.status_code == 200
            song_data = res.json()
            if song_data["stage"] == "hd_ready":
                break
            time.sleep(0.05)

        assert song_data["stage"] == "hd_ready", f"Stage 2 did not finish: {song_data}"
        assert song_data["stems_ready"] is True
        assert song_data["has_pitch_guide"] is True
        assert song_data["has_word_timing"] is True

        assert len(llm_calls) == 1
        assert "opencode.ai/zen/go/v1/chat/completions" in llm_calls[0]["url"]
        assert llm_calls[0]["headers"]["x-opencode-session"] == "livekaraoke-furigana"

        inst_resp = client.get(
            f"/api/media/{song_id}/instrumental",
            headers={"Range": "bytes=0-63"},
        )
        assert inst_resp.status_code == 206
        assert "audio/mp4" in inst_resp.headers.get("content-type", "")
        assert inst_resp.headers.get("content-range", "").startswith("bytes 0-63/")
        assert len(inst_resp.content) == 64

        voc_resp = client.get(
            f"/api/media/{song_id}/vocals",
            headers={"Range": "bytes=0-63"},
        )
        assert voc_resp.status_code == 206
        assert "audio/mp4" in voc_resp.headers.get("content-type", "")
        assert voc_resp.headers.get("content-range", "").startswith("bytes 0-63/")
        assert len(voc_resp.content) == 64

        pitch_resp = client.get(f"/api/media/{song_id}/pitch-guide")
        assert pitch_resp.status_code == 200
        pitch_doc = PitchGuideDocument.model_validate(pitch_resp.json())
        assert pitch_doc.song_id == song_id
        assert any(abs(n.midi - 69.0) <= 0.5 for n in pitch_doc.notes)
        assert any(abs(n.midi - 72.0) <= 0.5 for n in pitch_doc.notes)

        lyrics_resp = client.get(f"/api/media/{song_id}/lyrics")
        assert lyrics_resp.status_code == 200
        lyrics_doc = LyricsDocument.model_validate(lyrics_resp.json())
        assert lyrics_doc.has_word_timing is True
        universe_tokens = [
            tok for tok in lyrics_doc.lines[0].tokens if tok.text == "宇宙"
        ]
        assert len(universe_tokens) == 1
        assert universe_tokens[0].ruby == "そら"


def test_system_info_phase3_capabilities(tmp_path: Path) -> None:
    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    with TestClient(app) as client:
        resp = client.get("/api/system/info")
        assert resp.status_code == 200
        data = resp.json()
        for key in ("demucs_available", "faster_whisper_available", "mps_available"):
            assert key in data, f"Missing {key} in /api/system/info"
            assert isinstance(data[key], bool), f"{key} should be bool, got {type(data[key])}"
