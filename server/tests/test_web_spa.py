from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app

WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"


def test_spa_routes_worklet_and_api_404(tmp_path: Path) -> None:
    assert (WEB_DIST / "index.html").is_file(), (
        f"Expected built SPA at {WEB_DIST / 'index.html'}; run `npm run build` in web/ first."
    )
    assert (WEB_DIST / "pitch-shift-worklet.js").is_file(), (
        f"Expected AudioWorklet at {WEB_DIST / 'pitch-shift-worklet.js'}."
    )

    app = create_app(
        db_path=tmp_path / "karaoke.db",
        config_path=tmp_path / "settings.json",
        enable_mdns=False,
    )

    with TestClient(app) as client:
        for route in ("/", "/tv", "/remote", "/library", "/settings"):
            resp = client.get(route)
            assert resp.status_code == 200, f"{route} returned {resp.status_code}"
            assert "text/html" in resp.headers.get("content-type", ""), (
                f"{route} returned content-type {resp.headers.get('content-type')!r}"
            )
            assert 'id="root"' in resp.text, f"{route} did not contain SPA root"

        worklet_resp = client.get("/pitch-shift-worklet.js")
        assert worklet_resp.status_code == 200
        assert "pitch-shift-processor" in worklet_resp.text

        health_resp = client.get("/api/health")
        assert health_resp.status_code == 200
        assert "application/json" in health_resp.headers.get("content-type", "")
        assert health_resp.json()["status"] == "ok"

        missing_api = client.get("/api/does-not-exist")
        assert missing_api.status_code == 404
        assert "application/json" in missing_api.headers.get("content-type", "")
        assert 'id="root"' not in missing_api.text
