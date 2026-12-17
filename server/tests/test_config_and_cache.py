from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import SettingsManager
from app.db import Database
from app.main import create_app
from app.models import SongRecord
from app.storage.cache_manager import CacheManager


def test_custom_storage_path_and_safe_song_dir(tmp_path: Path) -> None:
    custom_cache = tmp_path / "my-karaoke-lib" / "nested"
    config_path = tmp_path / "settings.json"

    sm = SettingsManager(config_path)
    sm.update_settings({"storage": {"cache_dir": str(custom_cache), "max_cache_gb": 12.5}})

    db = Database(tmp_path / "karaoke.db")
    cm = CacheManager(db, sm)

    root = cm.get_cache_root()
    assert root == custom_cache
    assert root.is_dir()

    song_dir = cm.get_song_dir("yt:abc/123?xyz")
    assert song_dir.parent == root
    assert song_dir.is_dir()
    assert "/" not in song_dir.name
    assert "?" not in song_dir.name


def test_api_key_masking_and_partial_update_preservation(tmp_path: Path) -> None:
    config_path = tmp_path / "settings.json"
    db_path = tmp_path / "karaoke.db"

    sm = SettingsManager(config_path)
    sm.update_settings(
        {
            "ai": {
                "stems_provider": "replicate",
                "stems_api_key": "r8_secret_replicate_key_9876",
                "asr_provider": "groq",
                "asr_api_key": "gsk_secret_groq_key_1234",
                "llm_provider": "gemini",
                "llm_api_key": "shortkey",
            }
        }
    )

    public = sm.get_public_settings()
    ai_pub = public["ai"]
    assert "stems_api_key" not in ai_pub
    assert "asr_api_key" not in ai_pub
    assert "llm_api_key" not in ai_pub
    assert ai_pub["has_stems_key"] is True
    assert ai_pub["has_asr_key"] is True
    assert ai_pub["has_llm_key"] is True
    assert ai_pub["stems_api_key_masked"] == "r8_s***9876"
    assert ai_pub["asr_api_key_masked"] == "gsk_***1234"
    assert ai_pub["llm_api_key_masked"] == "***"

    # Partial update echoing masked/placeholder values must NOT overwrite real keys
    sm.update_settings(
        {
            "video_max_height": 720,
            "ai": {
                "stems_provider": "fal",
                "stems_api_key": ai_pub["stems_api_key_masked"],
                "asr_api_key": "***",
                "llm_api_key": "••••••••",
            },
        }
    )

    internal = sm.get_settings()
    assert internal.video_max_height == 720
    assert internal.ai.stems_provider == "fal"
    assert internal.ai.stems_api_key == "r8_secret_replicate_key_9876"
    assert internal.ai.asr_api_key == "gsk_secret_groq_key_1234"
    assert internal.ai.llm_api_key == "shortkey"

    # Explicit empty string clears a key while omitting others preserves them
    sm.update_settings({"ai": {"asr_api_key": ""}})
    internal_after_clear = sm.get_settings()
    assert internal_after_clear.ai.asr_api_key == ""
    assert internal_after_clear.ai.stems_api_key == "r8_secret_replicate_key_9876"

    # Verify HTTP GET / PATCH /api/settings never leaks raw keys
    app = create_app(db_path=db_path, config_path=config_path, enable_mdns=False)
    with TestClient(app) as client:
        resp = client.get("/api/settings")
        assert resp.status_code == 200
        text_body = resp.text
        assert "r8_secret_replicate_key_9876" not in text_body
        assert "shortkey" not in text_body
        data = resp.json()
        assert data["ai"]["has_stems_key"] is True
        assert data["ai"]["has_asr_key"] is False
        assert data["ai"]["stems_api_key_masked"] == "r8_s***9876"

        patch_resp = client.patch(
            "/api/settings",
            json={
                "default_mic_mode": "mixer",
                "ai": {"stems_api_key": "r8_s***9876"},
            },
        )
        assert patch_resp.status_code == 200
        assert "r8_secret_replicate_key_9876" not in patch_resp.text
        assert patch_resp.json()["default_mic_mode"] == "mixer"
        assert patch_resp.json()["ai"]["has_stems_key"] is True

    reloaded = SettingsManager(config_path).get_settings()
    assert reloaded.ai.stems_api_key == "r8_secret_replicate_key_9876"
    assert reloaded.default_mic_mode == "mixer"


async def test_sqlite_crud_favorites_offsets_history_and_scores(tmp_path: Path) -> None:
    db = Database(tmp_path / "karaoke.db")
    await db.init()
    try:
        s1 = SongRecord(
            id="yt:song1",
            title="夜に駆ける",
            artist="YOASOBI",
            source="songs",
            language="ja",
            created_at="2026-01-01T00:00:00+00:00",
        )
        s2 = SongRecord(
            id="yt:song2",
            title="Lemon",
            artist="Kenshi Yonezu",
            source="youtube",
            language="ja",
            created_at="2026-01-02T00:00:00+00:00",
        )
        await db.upsert_song(s1)
        await db.upsert_song(s2)

        fav_updated = await db.set_favorite("yt:song1", True)
        assert fav_updated is not None
        assert fav_updated.is_favorite is True

        offset_updated = await db.set_lyric_offset("yt:song1", -250)
        assert offset_updated is not None
        assert offset_updated.lyric_offset_ms == -250

        # Re-upserting metadata preserves favorite & lyric offset
        reupserted = await db.upsert_song(
            SongRecord(id="yt:song1", title="夜に駆ける (MV)", artist="YOASOBI", source="songs")
        )
        assert reupserted.is_favorite is True
        assert reupserted.lyric_offset_ms == -250
        assert reupserted.title == "夜に駆ける (MV)"

        favs = await db.list_songs(favorites_only=True)
        assert [s.id for s in favs] == ["yt:song1"]

        filtered = await db.list_songs(query="lemon")
        assert [s.id for s in filtered] == ["yt:song2"]

        await db.record_play("yt:song1", score=88.5)
        await db.record_play("yt:song1", score=94.2)
        await db.record_play("yt:song2", score=79.0)

        fetched = await db.get_song("yt:song1")
        assert fetched is not None
        assert fetched.play_count == 2
        assert fetched.high_score == pytest.approx(94.2)
        assert fetched.last_played_at is not None

        history = await db.get_history(limit=10)
        assert len(history) == 3
        assert history[0]["song_id"] == "yt:song2"
        assert history[1]["score"] == pytest.approx(94.2)

        scores_s1 = await db.get_high_scores(song_id="yt:song1", limit=10)
        assert len(scores_s1) == 2
        assert scores_s1[0]["score"] == pytest.approx(94.2)
        assert scores_s1[1]["score"] == pytest.approx(88.5)

        all_scores = await db.get_high_scores(limit=10)
        assert len(all_scores) == 3
        assert all_scores[0]["score"] == pytest.approx(94.2)
    finally:
        await db.close()


async def test_smart_cache_lru_eviction_preserves_pinned_favorites(tmp_path: Path) -> None:
    cache_dir = tmp_path / "cache"
    config_path = tmp_path / "settings.json"
    db_path = tmp_path / "karaoke.db"

    sm = SettingsManager(config_path)
    # 1200 bytes max quota -> triggers LRU eviction when total exceeds 1200 bytes
    max_gb = 1200 / (1024**3)
    sm.update_settings({"storage": {"cache_dir": str(cache_dir), "max_cache_gb": max_gb}})

    db = Database(db_path)
    await db.init()
    cm = CacheManager(db, sm)

    try:
        songs = [
            # Oldest song, but PINNED as favorite -> MUST survive!
            SongRecord(
                id="yt:fav_oldest",
                title="Pinned Favorite",
                source="songs",
                stage="stage1_ready",
                is_favorite=True,
                last_played_at="2026-01-01T00:00:00+00:00",
                created_at="2026-01-01T00:00:00+00:00",
            ),
            # Oldest non-favorite -> evicted first
            SongRecord(
                id="yt:old_nonfav",
                title="Old Non-Favorite",
                source="songs",
                stage="stage1_ready",
                is_favorite=False,
                last_played_at="2026-01-02T00:00:00+00:00",
                created_at="2026-01-02T00:00:00+00:00",
            ),
            # Second oldest non-favorite -> evicted second
            SongRecord(
                id="yt:mid_nonfav",
                title="Mid Non-Favorite",
                source="songs",
                stage="stage1_ready",
                is_favorite=False,
                last_played_at="2026-01-03T00:00:00+00:00",
                created_at="2026-01-03T00:00:00+00:00",
            ),
            # Most recent non-favorite -> fits under quota after evicting the two older ones
            SongRecord(
                id="yt:newest_nonfav",
                title="Newest Non-Favorite",
                source="songs",
                stage="stage1_ready",
                is_favorite=False,
                last_played_at="2026-01-04T00:00:00+00:00",
                created_at="2026-01-04T00:00:00+00:00",
            ),
        ]

        # Each song gets 500 bytes -> 2000 bytes total > 1200 bytes limit.
        # Evicting 2 songs brings usage to 1000 bytes <= 1200 bytes.
        song_dirs: dict[str, Path] = {}
        for s in songs:
            s_dir = cm.get_song_dir(s.id)
            video_file = s_dir / "video.mp4"
            video_file.write_bytes(b"x" * 500)
            song_dirs[s.id] = s_dir
            await db.upsert_song(
                s.model_copy(update={"video_path": str(video_file), "size_bytes": 500})
            )

        stats_before = await cm.get_stats()
        assert stats_before.used_bytes == 2000
        assert stats_before.pinned_bytes == 500
        assert stats_before.evictable_bytes == 1500
        assert stats_before.song_count == 4
        assert stats_before.pinned_count == 1

        eviction = await cm.enforce_quota()
        assert eviction["evicted_song_ids"] == ["yt:old_nonfav", "yt:mid_nonfav"]
        assert eviction["freed_bytes"] == 1000

        # Pinned favorite and newest non-favorite files must remain intact on disk
        assert (song_dirs["yt:fav_oldest"] / "video.mp4").is_file()
        assert (song_dirs["yt:newest_nonfav"] / "video.mp4").is_file()
        assert not song_dirs["yt:old_nonfav"].exists()
        assert not song_dirs["yt:mid_nonfav"].exists()

        # DB state updated for evicted songs, untouched for survivors
        fav_rec = await db.get_song("yt:fav_oldest")
        assert fav_rec is not None
        assert fav_rec.stage == "stage1_ready"
        assert fav_rec.size_bytes == 500

        evicted_rec = await db.get_song("yt:old_nonfav")
        assert evicted_rec is not None
        assert evicted_rec.stage == "none"
        assert evicted_rec.size_bytes == 0
        assert evicted_rec.video_path is None

        stats_after = await cm.get_stats()
        assert stats_after.used_bytes == 1000
        assert stats_after.pinned_bytes == 500
        assert stats_after.evictable_bytes == 500
        assert stats_after.song_count == 2

        # Unlimited mode (max_cache_gb = 0) never evicts
        sm.update_settings({"storage": {"max_cache_gb": 0.0}})
        no_evict = await cm.enforce_quota()
        assert no_evict == {"evicted_song_ids": [], "freed_bytes": 0}
    finally:
        await db.close()


def test_shared_api_key_masking_and_preservation(tmp_path: Path) -> None:
    config_path = tmp_path / "settings.json"
    sm = SettingsManager(config_path)

    sm.update_settings(
        {
            "ai": {
                "use_shared_key": True,
                "shared_api_key": "oc_sk_shared_secret_1234",
                "llm_provider": "opencode_go",
                "llm_base_url": "https://opencode.ai/zen/go/v1",
                "llm_model": "deepseek-v4.1-flash",
            }
        }
    )

    pub = sm.get_public_settings()["ai"]
    assert "shared_api_key" not in pub
    assert pub["use_shared_key"] is True
    assert pub["has_shared_key"] is True
    assert pub["shared_api_key_masked"] == "oc_s***1234"
    assert pub["llm_provider"] == "opencode_go"
    assert pub["llm_base_url"] == "https://opencode.ai/zen/go/v1"
    assert pub["llm_model"] == "deepseek-v4.1-flash"

    # Masked shared_api_key must not overwrite the saved secret
    sm.update_settings({"ai": {"shared_api_key": pub["shared_api_key_masked"]}})
    assert sm.get_settings().ai.shared_api_key == "oc_sk_shared_secret_1234"


async def test_opencode_go_key_verification_and_timeout_formatting(tmp_path: Path) -> None:
    sm = SettingsManager(tmp_path / "settings.json")
    captured: list[tuple[str, dict[str, str]]] = []

    class _MockClient:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url: str, headers=None, params=None):
            captured.append((url, dict(headers or {})))
            return httpx.Response(200, json={"data": [{"id": "deepseek-v4.1-flash"}]})

    with patch("app.config.httpx.AsyncClient", _MockClient):
        result = await sm.test_provider_key("opencode_go", "oc_sk_test_key_9999")

    assert result["ok"] is True
    assert result["provider"] == "opencode_go"
    assert captured == [
        (
            "https://opencode.ai/zen/go/v1/models",
            {
                "Authorization": "Bearer oc_sk_test_key_9999",
                "x-opencode-session": "utabox-key-check",
            },
        )
    ]

    class _TimeoutClient:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url: str, headers=None, params=None):
            raise httpx.ConnectTimeout("")

    with patch("app.config.httpx.AsyncClient", _TimeoutClient):
        err_result = await sm.test_provider_key("opencode_go", "oc_sk_test_key_9999")

    assert err_result["ok"] is False
    assert "ConnectTimeout" in err_result["message"]
    assert not err_result["message"].endswith(":")


async def test_network_proxy_setting_and_probe(tmp_path: Path) -> None:
    config_path = tmp_path / "settings.json"
    db_path = tmp_path / "karaoke.db"
    sm = SettingsManager(config_path)

    captured_proxy: list[str | None] = []

    class _ProxyMockClient:
        def __init__(self, *args, **kwargs) -> None:
            captured_proxy.append(kwargs.get("proxy"))

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url: str, headers=None, params=None):
            return httpx.Response(204)

    with patch("app.config.httpx.AsyncClient", _ProxyMockClient):
        probe = await sm.test_network_proxy("  http://127.0.0.1:7890  ")

    assert probe["ok"] is True
    assert probe["proxy"] == "http://127.0.0.1:7890"
    assert isinstance(probe["latency_ms"], int)
    assert captured_proxy == ["http://127.0.0.1:7890"]

    app = create_app(db_path=db_path, config_path=config_path, enable_mdns=False)
    with TestClient(app) as client:
        patch_resp = client.patch(
            "/api/settings", json={"network_proxy": "http://127.0.0.1:7890"}
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["network_proxy"] == "http://127.0.0.1:7890"

        get_resp = client.get("/api/settings")
        assert get_resp.status_code == 200
        assert get_resp.json()["network_proxy"] == "http://127.0.0.1:7890"


def test_ytdlp_cookies_settings_and_opts(tmp_path: Path) -> None:
    from app.media.ytdlp_opts import apply_ytdlp_auth_and_proxy, strip_ansi

    assert strip_ansi("\x1b[0;31mERROR:\x1b[0m Sign in to confirm") == "ERROR: Sign in to confirm"

    config_path = tmp_path / "settings.json"
    sm = SettingsManager(config_path)
    assert sm.get_effective_ytdlp_cookies() == (None, None)

    sm.update_settings({"ytdlp_cookies_browser": "Chrome"})
    assert sm.get_effective_ytdlp_cookies() == ("chrome", None)

    opts: dict = {}
    apply_ytdlp_auth_and_proxy(opts, proxy="http://127.0.0.1:7890", cookies_browser="chrome")
    assert opts["proxy"] == "http://127.0.0.1:7890"
    assert opts["cookiesfrombrowser"] == ("chrome",)
    assert opts["remote_components"] == ["ejs:github"]
    assert "cookiefile" not in opts

    cookie_file = tmp_path / "cookies.txt"
    cookie_file.write_text("# Netscape HTTP Cookie File\n", encoding="utf-8")
    sm.update_settings({"ytdlp_cookies_file": str(cookie_file)})
    assert sm.get_effective_ytdlp_cookies() == ("chrome", str(cookie_file))

    opts_file: dict = {}
    apply_ytdlp_auth_and_proxy(
        opts_file, cookies_browser="chrome", cookies_file=str(cookie_file)
    )
    assert opts_file["cookiefile"] == str(cookie_file)
    assert "cookiesfrombrowser" not in opts_file

    with pytest.raises(FileNotFoundError):
        apply_ytdlp_auth_and_proxy({}, cookies_file=str(tmp_path / "missing.txt"))


def test_cookies_file_upload_clear_and_netscape_formatter(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from app.main import create_app
    from app.media.cookies_helper import format_netscape_cookies

    formatted = format_netscape_cookies(
        [
            {
                "domain": ".youtube.com",
                "path": "/",
                "secure": True,
                "expires": 1893456000,
                "name": "SAPISID",
                "value": "abc123",
            },
            {
                "domain": ".example.com",
                "path": "/",
                "secure": False,
                "expires": 0,
                "name": "IGNORE",
                "value": "nope",
            },
        ]
    )
    assert ".youtube.com\tTRUE\t/\tTRUE\t1893456000\tSAPISID\tabc123" in formatted
    assert "IGNORE" not in formatted

    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    with TestClient(app) as client:
        bad = client.post("/api/settings/cookies-file", json={"content": "not a cookie file"})
        assert bad.status_code == 422

        ok = client.post("/api/settings/cookies-file", json={"content": formatted})
        assert ok.status_code == 200
        data = ok.json()
        assert data["ok"] is True
        saved_path = Path(data["path"])
        assert saved_path.is_file()
        assert data["settings"]["ytdlp_cookies_file"] == str(saved_path)

        cleared = client.delete("/api/settings/cookies-file")
        assert cleared.status_code == 200
        assert not saved_path.exists()
        assert cleared.json()["settings"]["ytdlp_cookies_file"] == ""

        called = False

        def fake_shutdown() -> None:
            nonlocal called
            called = True

        app.state.shutdown_handler = fake_shutdown
        quit_resp = client.post("/api/system/quit")
        assert quit_resp.status_code == 200
        assert quit_resp.json()["ok"] is True
        import time

        time.sleep(0.25)
        assert called is True


def test_scan_library_folder_discovers_cached_and_loose_tracks(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    cache_dir = tmp_path / "KaraokeLibrary"
    cache_dir.mkdir(parents=True)

    # 1. Existing UtaBox cached song folder with stems + lyrics.json
    cached_song = cache_dir / "song_abc123"
    cached_song.mkdir()
    (cached_song / "video.mp4").write_bytes(b"video-bytes")
    (cached_song / "instrumental.m4a").write_bytes(b"inst-bytes")
    (cached_song / "vocals.m4a").write_bytes(b"vocals-bytes")
    (cached_song / "lyrics.json").write_text(
        '{"song_id": "song:abc123", "language": "ja", "has_word_timing": true, "lines": []}',
        encoding="utf-8",
    )

    # 2. Loose media file with Artist - Title.mp4 and matching .lrc
    (cache_dir / "YOASOBI - Idol.mp4").write_bytes(b"loose-mp4")
    (cache_dir / "YOASOBI - Idol.lrc").write_text("[00:01.00]Test", encoding="utf-8")

    app = create_app(
        db_path=data_dir / "karaoke.db",
        config_path=data_dir / "settings.json",
        enable_mdns=False,
    )
    with TestClient(app) as client:
        patch_resp = client.patch(
            "/api/settings",
            json={"storage": {"cache_dir": str(cache_dir)}},
        )
        assert patch_resp.status_code == 200

        # Scanning via endpoint should report both tracks
        scan_resp = client.post("/api/library/scan", json={})
        assert scan_resp.status_code == 200
        scan_data = scan_resp.json()
        assert scan_data["ok"] is True
        assert scan_data["scanned"] == 2

        songs = client.get("/api/library/songs").json()
        by_id = {s["id"]: s for s in songs}
        assert "song:abc123" in by_id
        assert by_id["song:abc123"]["stage"] == "hd_ready"
        assert by_id["song:abc123"]["stems_ready"] is True
        assert by_id["song:abc123"]["language"] == "ja"

        local_songs = [s for s in songs if s["id"].startswith("local:")]
        assert len(local_songs) == 1
        assert local_songs[0]["artist"] == "YOASOBI"
        assert local_songs[0]["title"] == "Idol"
        assert local_songs[0]["stage"] == "stage1_ready"
        assert local_songs[0]["lyrics_path"].endswith("YOASOBI - Idol.lrc")


