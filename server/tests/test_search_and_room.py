from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.models import SearchResult, SongRecord
from app.search.service import SearchService


def _make_fake_stage1(app):
    """Replace Stage1Preparer.prepare_song with a fast, deterministic in-process stub."""
    db = app.state.db
    cache_manager = app.state.cache_manager

    async def fake_prepare(song: SongRecord, force_redownload: bool = False) -> SongRecord:
        song_dir = cache_manager.get_song_dir(song.id)
        video_file = song_dir / "video.mp4"
        video_file.write_bytes(b"FAKE_MP4_DATA_" * 10)
        size = cache_manager.compute_dir_size(song_dir)
        updated = await db.update_song_stage(
            song.id,
            "stage1_ready",
            video_path=str(video_file),
            size_bytes=size,
            duration_sec=song.duration_sec or 180.0,
        )
        assert updated is not None
        return updated

    app.state.stage1_preparer.prepare_song = fake_prepare


def test_three_search_tabs_and_url_resolution(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.search.nicokara as nicokara_mod
    import app.search.songs as songs_mod
    import app.search.youtube as yt_mod

    # Mock YTMusic sync search for "songs" tab
    def fake_ytmusic_sync(query: str, limit: int) -> list[dict[str, Any]]:
        return [
            {
                "title": "夜に駆ける",
                "artists": [{"name": "YOASOBI"}],
                "videoId": "x8VYWazR5mE",
                "duration_seconds": 261,
                "thumbnails": [{"url": "https://img.example.com/yoasobi.jpg"}],
            }
        ]

    # Mock yt-dlp extract for "youtube", "nicokara" (YT portion), and resolve_url
    def fake_ytdlp_extract(target: str, extract_flat: bool = True) -> dict[str, Any] | None:
        if target.startswith("ytsearch"):
            if "ニコカラ" in target:
                return {
                    "entries": [
                        {
                            "id": "yt_nico_off",
                            "title": "【ニコカラ】夜に駆ける (off vocal)",
                            "channel": "NicoKaraYT",
                            "duration": 260,
                            "view_count": 50000,
                        },
                        {
                            "id": "yt_nico_on",
                            "title": "【ニコカラ】夜に駆ける (on vocal)",
                            "channel": "NicoKaraYT",
                            "duration": 260,
                            "view_count": 30000,
                        },
                    ]
                }
            return {
                "entries": [
                    {
                        "id": "yt_mv_1",
                        "title": "YOASOBI - 夜に駆ける Official Music Video",
                        "channel": "Ayase / YOASOBI",
                        "duration": 262,
                        "view_count": 999999,
                    }
                ]
            }
        if "nicovideo.jp" in target:
            return {
                "id": "sm36243295",
                "title": "【ニコカラ】夜に駆ける off vocal",
                "uploader": "NicoUploader",
                "duration": 260,
                "extractor_key": "Niconico",
                "webpage_url": target,
            }
        return {
            "id": "dQw4w9WgXcQ",
            "title": "Direct YT Video",
            "channel": "Official Channel",
            "duration": 212,
            "extractor_key": "Youtube",
            "webpage_url": target,
        }

    # Mock NicoNico Snapshot HTTP call
    class FakeResp:
        def __init__(self, payload: dict[str, Any]) -> None:
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return self._payload

    class FakeAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "FakeAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            pass

        async def get(self, url: str, params: dict[str, Any] | None = None) -> FakeResp:
            if "nicovideo.jp" in url:
                return FakeResp(
                    {
                        "data": [
                            {
                                "contentId": "sm36243295",
                                "title": "【ニコカラ】夜に駆ける オフボーカル",
                                "description": "off vocal version",
                                "tags": "ニコカラ オフボーカル",
                                "lengthSeconds": 261,
                                "viewCounter": 120000,
                                "thumbnailUrl": "https://nicovideo.cdn.nimg.jp/thumbnails/36243295/36243295",
                            },
                            {
                                "contentId": "sm36243999",
                                "title": "【ニコカラ】夜に駆ける オンボーカル",
                                "description": "on vocal guide",
                                "tags": "ニコカラ オンボーカル",
                                "lengthSeconds": 261,
                                "viewCounter": 80000,
                                "thumbnailUrl": "https://nicovideo.cdn.nimg.jp/thumbnails/36243999/36243999",
                            },
                        ]
                    }
                )
            # iTunes fallback response
            return FakeResp(
                {
                    "results": [
                        {
                            "trackId": 1001,
                            "trackName": "Fallback Song",
                            "artistName": "Fallback Artist",
                            "trackTimeMillis": 200000,
                            "artworkUrl100": "https://img.example.com/100x100bb.jpg",
                        }
                    ]
                }
            )

    monkeypatch.setattr(songs_mod, "_ytmusic_search_sync", fake_ytmusic_sync)
    monkeypatch.setattr(yt_mod, "_ytdlp_extract_sync", fake_ytdlp_extract)
    monkeypatch.setattr(nicokara_mod.httpx, "AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(songs_mod.httpx, "AsyncClient", FakeAsyncClient)

    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    with TestClient(app) as client:
        # Tab 1: songs
        r_songs = client.get("/api/search", params={"q": "夜に駆ける", "tab": "songs"})
        assert r_songs.status_code == 200
        songs_data = r_songs.json()
        assert len(songs_data) == 1
        assert songs_data[0]["source"] == "songs"
        assert songs_data[0]["vocal_type"] == "full"
        assert songs_data[0]["default_hide_overlay"] is False
        assert songs_data[0]["language_hint"] == "ja"
        assert songs_data[0]["video_url"] is None

        # Ensure Stage 1 MV resolution picks the official MV rather than static audio
        resolved_mv = client.portal.call(
            app.state.search_service.ensure_video_url,
            SearchResult.model_validate(songs_data[0]),
        )
        assert resolved_mv.video_url == "https://www.youtube.com/watch?v=yt_mv_1"

        # Tab 2: youtube
        r_yt = client.get("/api/search", params={"q": "夜に駆ける", "tab": "youtube"})
        assert r_yt.status_code == 200
        yt_data = r_yt.json()
        assert len(yt_data) == 1
        assert yt_data[0]["id"] == "yt:yt_mv_1"
        assert yt_data[0]["source"] == "youtube"
        assert yt_data[0]["default_hide_overlay"] is False

        # Tab 3: nicokara (verifies off_vocal -> default_hide_overlay=True)
        r_nico = client.get("/api/search", params={"q": "夜に駆ける", "tab": "nicokara", "limit": 10})
        assert r_nico.status_code == 200
        nico_data = r_nico.json()
        assert len(nico_data) == 4
        by_id = {item["id"]: item for item in nico_data}

        assert by_id["nico:sm36243295"]["vocal_type"] == "off_vocal"
        assert by_id["nico:sm36243295"]["default_hide_overlay"] is True

        assert by_id["nico:sm36243999"]["vocal_type"] == "on_vocal"
        assert by_id["nico:sm36243999"]["default_hide_overlay"] is False

        assert by_id["yt:yt_nico_off"]["vocal_type"] == "off_vocal"
        assert by_id["yt:yt_nico_off"]["default_hide_overlay"] is True

        assert by_id["yt:yt_nico_on"]["vocal_type"] == "on_vocal"
        assert by_id["yt:yt_nico_on"]["default_hide_overlay"] is False

        # Alternatives & Resolve URL
        r_alt = client.get("/api/search/alternatives", params={"title": "夜に駆ける", "artist": "YOASOBI"})
        assert r_alt.status_code == 200
        assert len(r_alt.json()) == 1

        r_res_yt = client.post(
            "/api/search/resolve-url",
            json={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
        )
        assert r_res_yt.status_code == 200
        assert r_res_yt.json()["id"] == "yt:dQw4w9WgXcQ"
        assert r_res_yt.json()["source"] == "youtube"

        r_res_nico = client.post(
            "/api/search/resolve-url",
            json={"url": "https://www.nicovideo.jp/watch/sm36243295"},
        )
        assert r_res_nico.status_code == 200
        assert r_res_nico.json()["id"] == "nico:sm36243295"
        assert r_res_nico.json()["source"] == "nicokara"

    # Also verify iTunes fallback when YTMusic throws and ensure_video_url populates MV
    def failing_ytmusic(query: str, limit: int) -> list[dict[str, Any]]:
        raise RuntimeError("YTMusic unavailable")

    monkeypatch.setattr(songs_mod, "_ytmusic_search_sync", failing_ytmusic)

    async def check_fallback_and_ensure() -> None:
        svc = SearchService()
        fallback_items = await svc.search("Fallback Song", tab="songs")
        assert len(fallback_items) == 1
        assert fallback_items[0].video_url is None
        assert fallback_items[0].thumbnail_url == "https://img.example.com/600x600bb.jpg"

        resolved = await svc.ensure_video_url(fallback_items[0])
        assert resolved.video_url == "https://www.youtube.com/watch?v=yt_mv_1"

    asyncio.run(check_fallback_and_ensure())


def test_room_queue_playback_clamping_and_ws_broadcast(tmp_path: Path) -> None:
    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    app.state.settings_manager.update_settings({"storage": {"cache_dir": str(tmp_path / "cache")}})
    _make_fake_stage1(app)

    with TestClient(app) as client:
        with client.websocket_connect("/ws/room?client=tv") as ws_tv, client.websocket_connect(
            "/ws/room?client=remote"
        ) as ws_remote:
            # Initial room:state delivered on connect
            init_tv = ws_tv.receive_json()
            init_remote = ws_remote.receive_json()
            assert init_tv["type"] == "room:state"
            assert init_remote["type"] == "room:state"
            assert init_remote["payload"]["connected_clients"] == 2

            # Ping / pong
            ws_remote.send_json({"type": "ping"})
            pong = ws_remote.receive_json()
            assert pong["type"] == "pong"

            # Enqueue 3 songs (1st becomes now_playing; 3rd uses play_next=True -> front of queue)
            q1 = client.post(
                "/api/room/queue",
                json={
                    "result": {
                        "id": "yt:s1",
                        "source": "songs",
                        "title": "Song One",
                        "artist": "Artist A",
                        "video_url": "https://www.youtube.com/watch?v=s1",
                    },
                    "requested_by": "Alice",
                },
            )
            assert q1.status_code == 200

            q2 = client.post(
                "/api/room/queue",
                json={
                    "result": {
                        "id": "yt:s2",
                        "source": "youtube",
                        "title": "Song Two",
                        "artist": "Artist B",
                        "video_url": "https://www.youtube.com/watch?v=s2",
                    },
                    "requested_by": "Bob",
                },
            )
            assert q2.status_code == 200
            qid2 = q2.json()["queue_id"]

            q3 = client.post(
                "/api/room/queue",
                json={
                    "result": {
                        "id": "nico:sm999",
                        "source": "nicokara",
                        "title": "Song Three (off vocal)",
                        "vocal_type": "off_vocal",
                        "default_hide_overlay": True,
                        "video_url": "https://www.nicovideo.jp/watch/sm999",
                    },
                    "requested_by": "Carol",
                    "play_next": True,
                },
            )
            assert q3.status_code == 200
            qid3 = q3.json()["queue_id"]

            state_resp = client.get("/api/room")
            assert state_resp.status_code == 200
            state = state_resp.json()
            assert state["now_playing"]["song_id"] == "yt:s1"
            assert [item["queue_id"] for item in state["queue"]] == [qid3, qid2]

            # Reorder queue: put qid2 before qid3
            reordered = client.put(
                "/api/room/queue/reorder",
                json={"queue_ids": [qid2, qid3]},
            )
            assert reordered.status_code == 200
            assert [item["queue_id"] for item in reordered.json()["queue"]] == [qid2, qid3]

            # Remove qid2
            removed = client.delete(f"/api/room/queue/{qid2}")
            assert removed.status_code == 200
            assert [item["queue_id"] for item in removed.json()["queue"]] == [qid3]

            # Removing missing queue_id yields 404
            assert client.delete("/api/room/queue/does-not-exist").status_code == 404

            # Playback clamping via REST PATCH /api/room/playback
            clamped_low = client.patch(
                "/api/room/playback",
                json={
                    "key_shift": -12,
                    "tempo": 0.2,
                    "guide_vocal": -1.5,
                    "mic_mode": "mixer",
                    "mic_latency_ms": -50,
                    "show_roman": True,
                },
            )
            assert clamped_low.status_code == 200
            pb_low = clamped_low.json()
            assert pb_low["key_shift"] == -6
            assert pb_low["tempo"] == pytest.approx(0.75)
            assert pb_low["guide_vocal"] == pytest.approx(0.0)
            assert pb_low["mic_mode"] == "mixer"
            assert pb_low["mic_latency_ms"] == 0
            assert pb_low["show_roman"] is True

            clamped_high = client.patch(
                "/api/room/playback",
                json={
                    "key_shift": 14,
                    "tempo": 2.4,
                    "guide_vocal": 3.0,
                    "mic_mode": "direct",
                    "mic_latency_ms": 1200,
                },
            )
            assert clamped_high.status_code == 200
            pb_high = clamped_high.json()
            assert pb_high["key_shift"] == 6
            assert pb_high["tempo"] == pytest.approx(1.25)
            assert pb_high["guide_vocal"] == pytest.approx(1.0)
            assert pb_high["mic_mode"] == "direct"
            assert pb_high["mic_latency_ms"] == 500

            bad_mic = client.patch("/api/room/playback", json={"mic_mode": "bluetooth_magic"})
            assert bad_mic.status_code == 422

            # Drain earlier broadcasts on ws_tv, then test real-time WS playback:update & queue:skip
            # Trigger a WS playback:update from ws_remote and confirm ws_tv receives it
            ws_remote.send_json(
                {
                    "type": "playback:update",
                    "payload": {"key_shift": 3, "tempo": 1.1, "guide_vocal": 0.4},
                }
            )

            seen_pb = None
            for _ in range(25):
                msg = ws_tv.receive_json()
                if msg["type"] == "playback:update" and msg["payload"].get("key_shift") == 3:
                    seen_pb = msg["payload"]
                    break
            assert seen_pb is not None
            assert seen_pb["tempo"] == pytest.approx(1.1)
            assert seen_pb["guide_vocal"] == pytest.approx(0.4)

            # Skip via WS queue:skip -> moves Song Three (off_vocal) into now_playing with hide_overlay=True
            ws_remote.send_json({"type": "queue:skip"})
            seen_skip_state = None
            for _ in range(25):
                msg = ws_tv.receive_json()
                if (
                    msg["type"] == "room:state"
                    and (msg["payload"].get("now_playing") or {}).get("song_id") == "nico:sm999"
                ):
                    seen_skip_state = msg["payload"]
                    break
            assert seen_skip_state is not None
            assert seen_skip_state["queue"] == []
            assert seen_skip_state["playback"]["hide_overlay"] is True

            # Skip via REST when queue is empty clears now_playing
            empty_skip = client.post("/api/room/skip")
            assert empty_skip.status_code == 200
            assert empty_skip.json()["now_playing"] is None
            assert empty_skip.json()["playback"]["is_playing"] is False


def test_http_range_206_streaming_on_media_video(tmp_path: Path) -> None:
    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    app.state.settings_manager.update_settings({"storage": {"cache_dir": str(tmp_path / "cache")}})

    # 200 KiB deterministic payload spanning multiple 64 KiB streamer chunks
    video_bytes = bytes((i % 251 for i in range(200 * 1024)))
    song_id = "yt:range_test"

    with TestClient(app) as client:
        song_dir = app.state.cache_manager.get_song_dir(song_id)
        video_file = song_dir / "video.mp4"
        video_file.write_bytes(video_bytes)

        async def seed_song() -> None:
            await app.state.db.upsert_song(
                SongRecord(
                    id=song_id,
                    title="Range Video",
                    source="youtube",
                    stage="stage1_ready",
                    video_path=str(video_file),
                    size_bytes=len(video_bytes),
                )
            )

        client.portal.call(seed_song)

        # Partial byte range at start
        r1 = client.get(f"/api/media/{song_id}/video", headers={"Range": "bytes=0-1023"})
        assert r1.status_code == 206
        assert r1.headers["accept-ranges"] == "bytes"
        assert r1.headers["content-range"] == f"bytes 0-1023/{len(video_bytes)}"
        assert r1.headers["content-length"] == "1024"
        assert r1.content == video_bytes[:1024]

        # Open-ended byte range spanning multiple chunks
        r2 = client.get(f"/api/media/{song_id}/video", headers={"Range": "bytes=102400-"})
        assert r2.status_code == 206
        assert r2.headers["content-range"] == (
            f"bytes 102400-{len(video_bytes) - 1}/{len(video_bytes)}"
        )
        assert r2.content == video_bytes[102400:]

        # Suffix range
        r3 = client.get(f"/api/media/{song_id}/video", headers={"Range": "bytes=-512"})
        assert r3.status_code == 206
        assert r3.headers["content-range"] == (
            f"bytes {len(video_bytes) - 512}-{len(video_bytes) - 1}/{len(video_bytes)}"
        )
        assert r3.content == video_bytes[-512:]

        # Out-of-bounds range -> 416
        r4 = client.get(f"/api/media/{song_id}/video", headers={"Range": "bytes=99999999-"})
        assert r4.status_code == 416

        # Full request without Range -> 200
        r5 = client.get(f"/api/media/{song_id}/video")
        assert r5.status_code == 200
        assert r5.headers["accept-ranges"] == "bytes"
        assert r5.content == video_bytes

        # Missing song -> 404
        r6 = client.get("/api/media/yt:missing/video")
        assert r6.status_code == 404


def test_room_retry_now_playing(tmp_path: Path) -> None:
    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    app.state.settings_manager.update_settings({"storage": {"cache_dir": str(tmp_path / "cache")}})
    attempts = 0

    async def flaky_prepare(song: SongRecord, force_redownload: bool = False) -> SongRecord:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise RuntimeError("Simulated SSL failure")
        song_dir = app.state.cache_manager.get_song_dir(song.id)
        video_file = song_dir / "video.mp4"
        video_file.write_bytes(b"RETRY_OK")
        updated = await app.state.db.update_song_stage(
            song.id,
            "stage1_ready",
            video_path=str(video_file),
            size_bytes=len(b"RETRY_OK"),
            duration_sec=120.0,
        )
        assert updated is not None
        return updated

    app.state.stage1_preparer.prepare_song = flaky_prepare

    with TestClient(app) as client:
        # Retry when idle returns 404
        empty_retry = client.post("/api/room/retry")
        assert empty_retry.status_code == 404

        enq = client.post(
            "/api/room/queue",
            json={
                "id": "song:retry_test",
                "source": "songs",
                "title": "Odoriko",
                "artist": "Vaundy",
            },
        )
        assert enq.status_code == 200

        async def wait_for_stage(target_stage: str) -> dict[str, Any]:
            for _ in range(50):
                state = app.state.room_manager.get_state()
                if state.now_playing and state.now_playing.stage == target_stage:
                    return state.model_dump(mode="json")
                await asyncio.sleep(0.02)
            raise AssertionError(f"Timed out waiting for stage={target_stage}")

        failed_state = client.portal.call(wait_for_stage, "error")
        assert "Simulated SSL failure" in failed_state["now_playing"]["status_message"]
        assert failed_state["playback"]["is_playing"] is False

        retry_resp = client.post("/api/room/retry")
        assert retry_resp.status_code == 200

        ready_state = client.portal.call(wait_for_stage, "stage1_ready")
        assert ready_state["now_playing"]["stage"] == "stage1_ready"
        assert ready_state["playback"]["is_playing"] is True


def test_playback_validation_and_resolve_url_ssrf_guards(tmp_path: Path) -> None:
    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    with TestClient(app) as client:
        for bad_patch in (
            {"position_sec": "nan"},
            {"position_sec": "inf"},
            {"position_sec": [1, 2]},
            {"position_sec": True},
            {"key_shift": "nan"},
            {"tempo": "inf"},
        ):
            resp = client.patch("/api/room/playback", json=bad_patch)
            assert resp.status_code == 422, f"Expected 422 for {bad_patch}, got {resp.status_code}"

        for bad_url in (
            "file:///etc/passwd",
            "http://127.0.0.1:8001/api/settings",
            "http://localhost:8000/",
            "http://169.254.169.254/latest/meta-data/",
        ):
            resp = client.post("/api/search/resolve-url", json={"url": bad_url})
            assert resp.status_code == 400, f"Expected 400 for {bad_url}, got {resp.status_code}"


async def test_cache_enforce_quota_skips_protected_songs(tmp_path: Path) -> None:
    from app.config import SettingsManager
    from app.db import Database
    from app.storage.cache_manager import CacheManager

    db = Database(tmp_path / "test.db")
    await db.init()
    sm = SettingsManager(tmp_path / "settings.json")
    sm.update_settings({"storage": {"cache_dir": str(tmp_path / "cache"), "max_cache_gb": 0.000001}})
    cm = CacheManager(db, sm)

    song_dir = cm.get_song_dir("song:active")
    (song_dir / "video.mp4").write_bytes(b"x" * 2048)
    await db.upsert_song(
        SongRecord(
            id="song:active",
            title="Active Song",
            artist="Artist",
            source="youtube",
            stage="stage1_ready",
            video_path=str(song_dir / "video.mp4"),
            size_bytes=2048,
        )
    )

    eviction = await cm.enforce_quota(protected_song_ids={"song:active"})
    assert eviction["evicted_song_ids"] == []
    assert (song_dir / "video.mp4").is_file()
    await db.close()


def test_china_mode_uses_itunes_and_bilibili(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import app.search.bilibili as bili_mod
    import app.search.songs as songs_mod

    def fail_if_ytmusic_called(*args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        raise AssertionError("YTMusic should not be called in china mode")

    class FakeResp:
        def __init__(self, payload: dict[str, Any]) -> None:
            self._payload = payload

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return self._payload

    class FakeAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "FakeAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            pass

        async def get(self, url: str, params: dict[str, Any] | None = None, headers: dict[str, str] | None = None) -> FakeResp:
            if "api.bilibili.com" in url:
                return FakeResp(
                    {
                        "code": 0,
                        "data": {
                            "result": [
                                {
                                    "bvid": "BV1xx411c7mD",
                                    "title": "Test <em class=\"keyword\">Song</em> Official MV",
                                    "author": "TestArtist",
                                    "duration": "03:45",
                                    "pic": "//i0.hdslb.com/bfs/archive/test.jpg",
                                    "play": 123456,
                                }
                            ]
                        },
                    }
                )
            return FakeResp(
                {
                    "results": [
                        {
                            "trackId": 2002,
                            "trackName": "Test Song",
                            "artistName": "TestArtist",
                            "trackTimeMillis": 225000,
                            "artworkUrl100": "https://img.example.com/100x100bb.jpg",
                        }
                    ]
                }
            )

    monkeypatch.setattr(songs_mod, "_ytmusic_search_sync", fail_if_ytmusic_called)
    monkeypatch.setattr(songs_mod.httpx, "AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(bili_mod.httpx, "AsyncClient", FakeAsyncClient)

    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    with TestClient(app) as client:
        patch_resp = client.patch(
            "/api/settings",
            json={
                "region_mode": "china",
                "china_show_youtube": False,
                "china_show_nicokara": False,
            },
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["region_mode"] == "china"

        songs_resp = client.get("/api/search", params={"q": "Test Song", "tab": "songs"})
        assert songs_resp.status_code == 200
        songs_data = songs_resp.json()
        assert len(songs_data) == 1
        assert songs_data[0]["title"] == "Test Song"
        assert songs_data[0]["video_url"] is None

        bili_resp = client.get("/api/search", params={"q": "Test Song", "tab": "bilibili"})
        assert bili_resp.status_code == 200
        bili_data = bili_resp.json()
        assert len(bili_data) == 1
        assert bili_data[0]["id"] == "bili:BV1xx411c7mD"
        assert bili_data[0]["source"] == "bilibili"
        assert bili_data[0]["video_url"] == "https://www.bilibili.com/video/BV1xx411c7mD"

        resolved_mv = client.portal.call(
            app.state.search_service.ensure_video_url,
            SearchResult.model_validate(songs_data[0]),
        )
        assert resolved_mv.video_url == "https://www.bilibili.com/video/BV1xx411c7mD"


def test_enqueue_with_upgrade_hd_triggers_stage2_after_stage1(tmp_path: Path) -> None:
    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )
    app.state.settings_manager.update_settings({"storage": {"cache_dir": str(tmp_path / "cache")}})
    _make_fake_stage1(app)

    enqueued_stage2: list[str] = []

    class FakeStage2Worker:
        async def enqueue(self, song_id: str) -> bool:
            enqueued_stage2.append(song_id)
            return True

        async def stop(self) -> None:
            return None

    app.state.room_manager.stage2_worker = FakeStage2Worker()

    with TestClient(app) as client:
        resp = client.post(
            "/api/room/queue",
            json={
                "id": "song:studio_ai_enqueue",
                "source": "songs",
                "title": "Test Studio AI",
                "artist": "Artist",
                "upgrade_hd": True,
            },
        )
        assert resp.status_code == 200

        async def wait_for_stage2() -> None:
            for _ in range(50):
                if "song:studio_ai_enqueue" in enqueued_stage2:
                    return
                await asyncio.sleep(0.02)
            raise AssertionError("Timed out waiting for Stage 2 enqueue after Stage 1")

        client.portal.call(wait_for_stage2)
        assert enqueued_stage2 == ["song:studio_ai_enqueue"]
