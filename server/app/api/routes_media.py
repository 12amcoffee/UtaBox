from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

from app.media.streamer import stream_file_with_range
from app.models import LyricsDocument, PitchGuideDocument

router = APIRouter(prefix="/api/media", tags=["media"])


@router.get("/{song_id}/video")
async def stream_song_video(request: Request, song_id: str) -> Response:
    db = request.app.state.db
    cache_manager = request.app.state.cache_manager

    song = await db.get_song(song_id)
    if song is not None and song.video_path:
        video_path = Path(song.video_path)
    else:
        video_path = cache_manager.get_song_dir(song_id) / "video.mp4"

    if not video_path.is_file():
        raise HTTPException(status_code=404, detail=f"Video not ready for song '{song_id}'")

    return await stream_file_with_range(request, video_path, media_type="video/mp4")


@router.get("/{song_id}/lyrics", response_model=LyricsDocument)
async def get_song_lyrics(
    request: Request,
    song_id: str,
    force_fetch: bool = Query(False),
) -> LyricsDocument:
    db = request.app.state.db
    cache_manager = request.app.state.cache_manager
    lyrics_service = request.app.state.lyrics_service

    song = await db.get_song(song_id)
    song_dir = cache_manager.get_song_dir(song_id)
    lyrics_path = (
        Path(song.lyrics_path)
        if song is not None and song.lyrics_path
        else song_dir / "lyrics.json"
    )

    if lyrics_path.is_file() and not force_fetch:
        try:
            return LyricsDocument.model_validate_json(lyrics_path.read_text(encoding="utf-8"))
        except Exception:
            if song is None:
                raise HTTPException(status_code=500, detail="Cached lyrics file is unreadable")

    if song is None:
        raise HTTPException(status_code=404, detail=f"Lyrics not found for song '{song_id}'")

    doc = await lyrics_service.fetch_and_annotate(
        song_id=song.id,
        title=song.title,
        artist=song.artist,
        duration_sec=song.duration_sec,
    )
    song_dir.mkdir(parents=True, exist_ok=True)
    target_path = song_dir / "lyrics.json"
    target_path.write_text(doc.model_dump_json(indent=2), encoding="utf-8")

    await db.update_song_stage(
        song.id,
        song.stage,
        lyrics_path=str(target_path),
        size_bytes=cache_manager.compute_dir_size(song_dir),
        language=doc.language or song.language,
        error_message=song.error_message,
    )
    return doc


@router.get("/{song_id}/instrumental")
async def stream_song_instrumental(request: Request, song_id: str) -> Response:
    db = request.app.state.db
    cache_manager = request.app.state.cache_manager

    song = await db.get_song(song_id)
    if song is not None and song.instrumental_path:
        inst_path = Path(song.instrumental_path)
    else:
        inst_path = cache_manager.get_song_dir(song_id) / "instrumental.m4a"

    if not inst_path.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Instrumental stem not ready for song '{song_id}'",
        )

    return await stream_file_with_range(request, inst_path, media_type="audio/mp4")


@router.get("/{song_id}/vocals")
async def stream_song_vocals(request: Request, song_id: str) -> Response:
    db = request.app.state.db
    cache_manager = request.app.state.cache_manager

    song = await db.get_song(song_id)
    if song is not None and song.vocals_path:
        vocals_path = Path(song.vocals_path)
    else:
        vocals_path = cache_manager.get_song_dir(song_id) / "vocals.m4a"

    if not vocals_path.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Vocals stem not ready for song '{song_id}'",
        )

    return await stream_file_with_range(request, vocals_path, media_type="audio/mp4")


@router.get("/{song_id}/pitch-guide", response_model=PitchGuideDocument)
async def get_song_pitch_guide(request: Request, song_id: str) -> PitchGuideDocument:
    db = request.app.state.db
    cache_manager = request.app.state.cache_manager

    song = await db.get_song(song_id)
    if song is not None and song.pitch_guide_path:
        pitch_path = Path(song.pitch_guide_path)
    else:
        pitch_path = cache_manager.get_song_dir(song_id) / "pitch_guide.json"

    if not pitch_path.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Pitch guide not ready for song '{song_id}'",
        )

    try:
        return PitchGuideDocument.model_validate_json(
            pitch_path.read_text(encoding="utf-8")
        )
    except Exception as exc:
        raise HTTPException(
            status_code=500, detail="Cached pitch guide file is unreadable"
        ) from exc
