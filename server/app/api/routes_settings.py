from __future__ import annotations

import asyncio
import importlib.util
import os
import shutil
import signal
import socket
from typing import Any, Optional

from fastapi import APIRouter, Body, HTTPException, Request
from pydantic import BaseModel

from app.media.cookies_helper import (
    IsolatedYouTubeSignInManager,
    save_netscape_cookies_text,
)
from app.models import StorageStats

router = APIRouter(tags=["settings"])
_yt_signin_manager = IsolatedYouTubeSignInManager()


class CookiesFileBody(BaseModel):
    content: str


class TestKeyBody(BaseModel):
    provider: str
    api_key: str = ""
    base_url: Optional[str] = None
    model: Optional[str] = None
    role: Optional[str] = None


class TestProxyBody(BaseModel):
    proxy_url: Optional[str] = None


def get_lan_ip() -> str:
    """Best-effort detection of the server's LAN IPv4 address without sending packets."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            ip = sock.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass
    try:
        hostname_ip = socket.gethostbyname(socket.gethostname())
        if hostname_ip and not hostname_ip.startswith("127."):
            return hostname_ip
    except OSError:
        pass
    return "127.0.0.1"


@router.get("/api/settings")
async def get_settings(request: Request) -> dict[str, Any]:
    settings_manager = request.app.state.settings_manager
    return settings_manager.get_public_settings()


@router.patch("/api/settings")
async def update_settings(request: Request, patch: dict[str, Any] = Body(...)) -> dict[str, Any]:
    settings_manager = request.app.state.settings_manager
    prev_cache_dir = settings_manager.get_settings().storage.cache_dir
    try:
        settings_manager.update_settings(patch)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    new_cache_dir = settings_manager.get_settings().storage.cache_dir
    if new_cache_dir != prev_cache_dir and hasattr(request.app.state, "cache_manager"):
        await request.app.state.cache_manager.scan_library_folder(new_cache_dir)
    return settings_manager.get_public_settings()


@router.post("/api/settings/test-key")
async def test_provider_key(request: Request, body: TestKeyBody) -> dict[str, Any]:
    settings_manager = request.app.state.settings_manager
    return await settings_manager.test_provider_key(
        body.provider,
        body.api_key,
        base_url=body.base_url,
        model=body.model,
        role=body.role,
    )


@router.post("/api/settings/test-proxy")
async def test_network_proxy(request: Request, body: TestProxyBody) -> dict[str, Any]:
    settings_manager = request.app.state.settings_manager
    return await settings_manager.test_network_proxy(body.proxy_url)


@router.post("/api/settings/cookies-file")
async def upload_cookies_file(request: Request, body: CookiesFileBody) -> dict[str, Any]:
    settings_manager = request.app.state.settings_manager
    data_dir = settings_manager.config_path.parent
    dest_path = data_dir / "youtube_cookies.txt"
    try:
        saved = save_netscape_cookies_text(body.content, dest_path)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    settings_manager.update_settings({"ytdlp_cookies_file": str(saved)})
    return {
        "ok": True,
        "path": str(saved),
        "settings": settings_manager.get_public_settings(),
    }


@router.delete("/api/settings/cookies-file")
async def clear_cookies_file(request: Request) -> dict[str, Any]:
    settings_manager = request.app.state.settings_manager
    managed_path = settings_manager.config_path.parent / "youtube_cookies.txt"
    if managed_path.is_file():
        managed_path.unlink(missing_ok=True)
    settings_manager.update_settings({"ytdlp_cookies_file": ""})
    return {
        "ok": True,
        "settings": settings_manager.get_public_settings(),
    }


@router.post("/api/settings/youtube-signin/start")
async def start_youtube_signin(request: Request) -> dict[str, Any]:
    settings_manager = request.app.state.settings_manager
    data_dir = settings_manager.config_path.parent
    proxy = settings_manager.get_effective_proxy()
    try:
        return _yt_signin_manager.start(data_dir=data_dir, proxy=proxy)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/api/settings/youtube-signin/finish")
async def finish_youtube_signin(request: Request) -> dict[str, Any]:
    settings_manager = request.app.state.settings_manager
    dest_path = settings_manager.config_path.parent / "youtube_cookies.txt"
    try:
        saved, count = await _yt_signin_manager.finish_and_save(dest_path)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    settings_manager.update_settings({"ytdlp_cookies_file": str(saved)})
    return {
        "ok": True,
        "path": str(saved),
        "cookie_count": count,
        "settings": settings_manager.get_public_settings(),
    }


@router.post("/api/settings/youtube-signin/cancel")
async def cancel_youtube_signin() -> dict[str, Any]:
    _yt_signin_manager.cancel()
    return {"ok": True}


@router.get("/api/storage/stats", response_model=StorageStats)
async def get_storage_stats(request: Request) -> StorageStats:
    cache_manager = request.app.state.cache_manager
    return await cache_manager.get_stats()


@router.post("/api/storage/prune")
async def prune_storage(request: Request) -> dict[str, Any]:
    cache_manager = request.app.state.cache_manager
    protected: set[str] = set()
    room_manager = getattr(request.app.state, "room_manager", None)
    if room_manager is not None:
        state = room_manager.get_state()
        if state.now_playing is not None:
            protected.add(state.now_playing.song_id)
        for item in state.queue:
            protected.add(item.song_id)
    return await cache_manager.enforce_quota(protected_song_ids=protected)


@router.get("/api/system/info")
async def get_system_info(request: Request) -> dict[str, Any]:
    lan_ip = get_lan_ip()
    port = request.url.port or getattr(request.app.state, "server_port", 8000) or 8000
    ffmpeg_path = shutil.which("ffmpeg")
    yt_dlp_bin = shutil.which("yt-dlp")
    yt_dlp_mod = importlib.util.find_spec("yt_dlp") is not None
    demucs_available = importlib.util.find_spec("demucs") is not None
    faster_whisper_available = importlib.util.find_spec("faster_whisper") is not None
    mps_available = False
    if importlib.util.find_spec("torch") is not None:
        try:
            import torch

            mps_available = bool(
                hasattr(torch.backends, "mps") and torch.backends.mps.is_available()
            )
        except Exception:
            mps_available = False

    return {
        "lan_ip": lan_ip,
        "port": port,
        "remote_url": f"http://{lan_ip}:{port}",
        "ffmpeg_available": ffmpeg_path is not None,
        "yt_dlp_available": yt_dlp_bin is not None or yt_dlp_mod,
        "ffmpeg_path": ffmpeg_path,
        "yt_dlp_path": yt_dlp_bin,
        "demucs_available": demucs_available,
        "faster_whisper_available": faster_whisper_available,
        "mps_available": mps_available,
    }


@router.post("/api/system/quit")
async def quit_server(request: Request) -> dict[str, Any]:
    """Gracefully terminate the running UtaBox server process."""
    shutdown_handler = getattr(request.app.state, "shutdown_handler", None)

    async def _delayed_shutdown() -> None:
        await asyncio.sleep(0.15)
        if callable(shutdown_handler):
            shutdown_handler()
        else:
            os.kill(os.getpid(), signal.SIGTERM)

    asyncio.create_task(_delayed_shutdown())
    return {"ok": True, "message": "Shutting down server..."}
