from __future__ import annotations

import logging
import os
import socket
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.ai import FuriganaPolisher, StemSeparator, WordTimingAligner
from app.api import (
    library_router,
    media_router,
    room_router,
    search_router,
    settings_router,
)
from app.api.routes_settings import get_lan_ip
from app.config import SettingsManager
from app.db import Database
from app.lyrics.fetcher import LyricsService
from app.media.stage1 import Stage1Preparer
from app.pipeline import Stage2Worker
from app.room.manager import RoomManager
from app.room.ws import ConnectionManager
from app.search.service import SearchService
from app.storage.cache_manager import CacheManager

logger = logging.getLogger(__name__)


async def _start_mdns(port: int) -> tuple[Any, Any]:
    from zeroconf import ServiceInfo
    from zeroconf.asyncio import AsyncZeroconf

    lan_ip = get_lan_ip()
    hostname = socket.gethostname() or "karaoke-server"
    info = ServiceInfo(
        type_="_karaoke._tcp.local.",
        name=f"KaraokeRoom-{hostname}._karaoke._tcp.local.",
        addresses=[socket.inet_aton(lan_ip)],
        port=port,
        properties={"version": "0.1.0", "room": "main"},
        server=f"{hostname}.local.",
    )
    azc = AsyncZeroconf()
    await azc.async_register_service(info)
    logger.info("mDNS registered _karaoke._tcp.local. on %s:%s", lan_ip, port)
    return azc, info


async def _stop_mdns(azc: Any, info: Any) -> None:
    if azc is None:
        return
    try:
        if info is not None:
            await azc.async_unregister_service(info)
    except Exception:
        logger.debug("Ignoring mDNS unregister error during shutdown", exc_info=True)
    try:
        await azc.async_close()
    except Exception:
        logger.debug("Ignoring mDNS close error during shutdown", exc_info=True)


def _resolve_default_data_dir(server_root: Path) -> Path:
    env_dir = os.environ.get("UTABOX_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser()
    if getattr(sys, "frozen", False):
        if sys.platform == "darwin":
            return Path.home() / "Library" / "Application Support" / "UtaBox"
        if sys.platform == "win32":
            appdata = os.environ.get("APPDATA")
            base = Path(appdata) if appdata else Path.home()
            return base / "UtaBox"
        return Path.home() / ".local" / "share" / "UtaBox"
    return server_root / "data"


def _resolve_web_dist(server_root: Path) -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        bundled = Path(sys._MEIPASS) / "web" / "dist"
        if bundled.is_dir():
            return bundled
    return server_root.parent / "web" / "dist"


def create_app(
    db_path: Optional[Path] = None,
    config_path: Optional[Path] = None,
    enable_mdns: bool = True,
) -> FastAPI:
    server_root = Path(__file__).resolve().parent.parent
    data_dir = _resolve_default_data_dir(server_root)
    data_dir.mkdir(parents=True, exist_ok=True)
    resolved_db_path = Path(db_path) if db_path is not None else data_dir / "karaoke.db"
    resolved_config_path = (
        Path(config_path) if config_path is not None else data_dir / "settings.json"
    )

    port = int(os.environ.get("KARAOKE_PORT") or os.environ.get("PORT") or 8000)

    settings_manager = SettingsManager(resolved_config_path)
    db = Database(resolved_db_path)
    cache_manager = CacheManager(db, settings_manager)
    search_service = SearchService(
        proxy_getter=settings_manager.get_effective_proxy,
        ytdlp_cookies_getter=settings_manager.get_effective_ytdlp_cookies,
        region_getter=lambda: settings_manager.get_settings().region_mode,
    )
    lyrics_service = LyricsService(proxy_getter=settings_manager.get_effective_proxy)
    ws_manager = ConnectionManager()

    stem_separator = StemSeparator(settings_manager)
    word_aligner = WordTimingAligner(settings_manager)
    furigana_polisher = FuriganaPolisher(settings_manager)
    stage2_worker = Stage2Worker(
        db=db,
        cache_manager=cache_manager,
        settings_manager=settings_manager,
        stem_separator=stem_separator,
        word_aligner=word_aligner,
        furigana_polisher=furigana_polisher,
    )
    stage1_preparer = Stage1Preparer(
        db=db,
        cache_manager=cache_manager,
        lyrics_service=lyrics_service,
        search_service=search_service,
        settings_manager=settings_manager,
        stage2_worker=stage2_worker,
        furigana_polisher=furigana_polisher,
    )
    room_manager = RoomManager(
        db=db,
        cache_manager=cache_manager,
        stage1_preparer=stage1_preparer,
        settings_manager=settings_manager,
        on_broadcast=ws_manager.broadcast,
        stage2_worker=stage2_worker,
    )

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI):
        await db.init()
        try:
            await cache_manager.scan_library_folder()
        except Exception as exc:
            logger.warning("Initial library folder scan failed: %s", exc)
        await stage2_worker.start()
        azc = None
        mdns_info = None
        if enable_mdns:
            try:
                azc, mdns_info = await _start_mdns(port)
            except Exception as exc:
                logger.warning("mDNS registration unavailable, continuing without it: %s", exc)
        try:
            yield
        finally:
            await room_manager.shutdown()
            await stage2_worker.stop()
            await _stop_mdns(azc, mdns_info)
            await db.close()

    app_instance = FastAPI(
        title="Karaoke Server",
        version="0.1.0",
        lifespan=lifespan,
    )

    app_instance.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app_instance.state.server_port = port
    app_instance.state.settings_manager = settings_manager
    app_instance.state.db = db
    app_instance.state.cache_manager = cache_manager
    app_instance.state.search_service = search_service
    app_instance.state.lyrics_service = lyrics_service
    app_instance.state.furigana_polisher = furigana_polisher
    app_instance.state.stage1_preparer = stage1_preparer
    app_instance.state.stage2_worker = stage2_worker
    app_instance.state.room_manager = room_manager
    app_instance.state.ws_manager = ws_manager

    app_instance.include_router(search_router)
    app_instance.include_router(room_router)
    app_instance.include_router(library_router)
    app_instance.include_router(media_router)
    app_instance.include_router(settings_router)

    @app_instance.get("/api/health", tags=["system"])
    async def health_check() -> dict[str, str]:
        return {"status": "ok", "version": "0.1.0"}

    web_dist = _resolve_web_dist(server_root)
    index_html = web_dist / "index.html"
    if web_dist.is_dir() and index_html.is_file():
        web_dist_resolved = web_dist.resolve()
        assets_dir = web_dist / "assets"
        if assets_dir.is_dir():
            app_instance.mount(
                "/assets",
                StaticFiles(directory=str(assets_dir)),
                name="web-assets",
            )

        @app_instance.get("/", include_in_schema=False)
        async def serve_spa_root() -> FileResponse:
            return FileResponse(index_html)

        @app_instance.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa_fallback(full_path: str) -> FileResponse:
            normalized = full_path.lstrip("/")
            if (
                normalized == "api"
                or normalized.startswith("api/")
                or normalized == "ws"
                or normalized.startswith("ws/")
            ):
                raise HTTPException(status_code=404, detail="Not Found")

            if normalized:
                candidate = (web_dist_resolved / normalized).resolve()
                if (
                    web_dist_resolved in candidate.parents
                    and candidate.is_file()
                ):
                    return FileResponse(candidate)

            return FileResponse(index_html)

    return app_instance


app = create_app()
