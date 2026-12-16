from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import SettingsManager
from app.main import create_app
from app.media.stage1 import Stage1Preparer


class _RecordingStage2Worker:
    def __init__(self) -> None:
        self.calls: list[str] = []

    async def enqueue(self, song_id: str) -> None:
        self.calls.append(song_id)


def _preparer(
    settings_manager: SettingsManager,
    stage2_worker: _RecordingStage2Worker,
) -> Stage1Preparer:
    return Stage1Preparer(
        db=None,
        cache_manager=None,
        lyrics_service=None,
        search_service=None,
        settings_manager=settings_manager,
        stage2_worker=stage2_worker,
    )


def test_ai_scoring_enabled_defaults_false_and_persists(tmp_path: Path) -> None:
    config_path = tmp_path / "settings.json"
    db_path = tmp_path / "karaoke.db"

    assert SettingsManager(config_path).get_settings().ai_scoring_enabled is False

    app = create_app(db_path=db_path, config_path=config_path, enable_mdns=False)
    with TestClient(app) as client:
        get_resp = client.get("/api/settings")
        assert get_resp.status_code == 200
        assert get_resp.json()["ai_scoring_enabled"] is False

        patch_resp = client.patch(
            "/api/settings", json={"ai_scoring_enabled": True}
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["ai_scoring_enabled"] is True

        get_after = client.get("/api/settings")
        assert get_after.status_code == 200
        assert get_after.json()["ai_scoring_enabled"] is True

    assert SettingsManager(config_path).get_settings().ai_scoring_enabled is True


async def test_stage1_automatic_stage2_enqueue_gated_by_ai_scoring(
    tmp_path: Path,
) -> None:
    settings_manager = SettingsManager(tmp_path / "settings.json")
    worker = _RecordingStage2Worker()
    preparer = _preparer(settings_manager, worker)

    assert settings_manager.get_settings().ai_scoring_enabled is False
    await preparer.enqueue_stage2_hd("yt:disabled")
    assert worker.calls == []

    settings_manager.update_settings({"ai_scoring_enabled": True})
    await preparer.enqueue_stage2_hd("yt:enabled")
    assert worker.calls == ["yt:enabled"]

    settings_manager.update_settings({"ai_scoring_enabled": False})
    await preparer.enqueue_stage2_hd("yt:disabled_again")
    assert worker.calls == ["yt:enabled"]
