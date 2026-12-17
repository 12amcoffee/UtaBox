from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from app.models import SongRecord

router = APIRouter(prefix="/api/library", tags=["library"])


class FavoriteBody(BaseModel):
    is_favorite: bool


class OffsetBody(BaseModel):
    offset_ms: Optional[int] = None
    lyric_offset_ms: Optional[int] = None


class ScoreBody(BaseModel):
    score: Optional[float] = None


class ScanBody(BaseModel):
    path: Optional[str] = None


@router.get("/songs", response_model=list[SongRecord])
async def list_songs(
    request: Request,
    favorites_only: bool = Query(False),
    q: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
) -> list[SongRecord]:
    db = request.app.state.db
    return await db.list_songs(favorites_only=favorites_only, query=q, limit=limit)


@router.get("/songs/{song_id}", response_model=SongRecord)
async def get_song(request: Request, song_id: str) -> SongRecord:
    db = request.app.state.db
    song = await db.get_song(song_id)
    if song is None:
        raise HTTPException(status_code=404, detail=f"Song '{song_id}' not found")
    return song


@router.put("/songs/{song_id}/favorite", response_model=SongRecord)
async def set_favorite(request: Request, song_id: str, body: FavoriteBody) -> SongRecord:
    db = request.app.state.db
    song = await db.set_favorite(song_id, body.is_favorite)
    if song is None:
        raise HTTPException(status_code=404, detail=f"Song '{song_id}' not found")
    return song


@router.put("/songs/{song_id}/offset", response_model=SongRecord)
async def set_lyric_offset(request: Request, song_id: str, body: OffsetBody) -> SongRecord:
    offset = body.offset_ms if body.offset_ms is not None else body.lyric_offset_ms
    if offset is None:
        raise HTTPException(status_code=422, detail="offset_ms is required")
    db = request.app.state.db
    song = await db.set_lyric_offset(song_id, offset)
    if song is None:
        raise HTTPException(status_code=404, detail=f"Song '{song_id}' not found")
    return song


@router.post("/songs/{song_id}/score")
async def record_score(request: Request, song_id: str, body: ScoreBody) -> dict[str, Any]:
    db = request.app.state.db
    existing = await db.get_song(song_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"Song '{song_id}' not found")
    await db.record_play(song_id, body.score)
    updated = await db.get_song(song_id)
    return {
        "ok": True,
        "song_id": song_id,
        "score": body.score,
        "song": updated.model_dump(mode="json") if updated else None,
    }


@router.post("/scan")
async def scan_library(request: Request, body: Optional[ScanBody] = None) -> dict[str, Any]:
    cache_manager = request.app.state.cache_manager
    target = body.path if body and body.path else None
    result = await cache_manager.scan_library_folder(target)
    return {"ok": True, **result}


@router.delete("/songs/{song_id}/cache")
async def clear_song_cache(request: Request, song_id: str) -> dict[str, Any]:
    cache_manager = request.app.state.cache_manager
    cleared = await cache_manager.clear_song_cache(song_id)
    return {"cleared": bool(cleared), "song_id": song_id}


@router.get("/history")
async def get_history(
    request: Request,
    limit: int = Query(50, ge=1, le=500),
) -> list[dict[str, Any]]:
    db = request.app.state.db
    return await db.get_history(limit=limit)


@router.get("/scores")
async def get_high_scores(
    request: Request,
    song_id: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=500),
) -> list[dict[str, Any]]:
    db = request.app.state.db
    return await db.get_high_scores(song_id=song_id, limit=limit)
