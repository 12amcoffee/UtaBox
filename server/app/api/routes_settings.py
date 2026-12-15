from __future__ import annotations

import importlib.util
import shutil
import socket
from typing import Any, Optional

from fastapi import APIRouter, Body, HTTPException, Request
from pydantic import BaseModel

from app.models import StorageStats

router = APIRouter(tags=["settings"])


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
    try:
        settings_manager.update_settings(patch)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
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


@router.get("/api/storage/stats", response_model=StorageStats)
async def get_storage_stats(request: Request) -> StorageStats:
    cache_manager = request.app.state.cache_manager
    return await cache_manager.get_stats()


@router.post("/api/storage/prune")
async def prune_storage(request: Request) -> dict[str, Any]:
    cache_manager = request.app.state.cache_manager
    return await cache_manager.enforce_quota()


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
