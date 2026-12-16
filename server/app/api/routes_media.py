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


@router.post("/{song_id}/polish-furigana")
async def polish_song_furigana(request: Request, song_id: str) -> dict:
    db = request.app.state.db
    cache_manager = request.app.state.cache_manager
    lyrics_service = request.app.state.lyrics_service
    furigana_polisher = getattr(request.app.state, "furigana_polisher", None)
    ws_manager = getattr(request.app.state, "ws_manager", None)

    if furigana_polisher is None or not furigana_polisher.is_configured():
        raise HTTPException(
            status_code=400,
            detail="Configure an LLM provider in Settings to polish furigana.",
        )

    song = await db.get_song(song_id)
    if song is None:
        raise HTTPException(status_code=404, detail=f"Song '{song_id}' not found")

    song_dir = cache_manager.get_song_dir(song_id)
    lyrics_path = Path(song.lyrics_path) if song.lyrics_path else song_dir / "lyrics.json"

    doc: LyricsDocument | None = None
    if lyrics_path.is_file():
        try:
            doc = LyricsDocument.model_validate_json(lyrics_path.read_text(encoding="utf-8"))
        except Exception:
            doc = None

    if doc is None:
        doc = await lyrics_service.fetch_and_annotate(
            song_id=song.id,
            title=song.title,
            artist=song.artist,
            duration_sec=song.duration_sec,
        )

    if not doc.lines:
        raise HTTPException(status_code=400, detail="No lyrics available for this song.")
    if doc.language not in ("ja", "mixed"):
        return {
            "ok": True,
            "corrections": 0,
            "message": "Furigana polishing only applies to Japanese lyrics.",
        }

    try:
        polished, corrections = await furigana_polisher.polish_with_stats(
            doc, song.title, song.artist, raise_on_error=True
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"LLM furigana polish failed: {exc}") from exc

    song_dir.mkdir(parents=True, exist_ok=True)
    target_path = song_dir / "lyrics.json"
    target_path.write_text(polished.model_dump_json(indent=2), encoding="utf-8")

    await db.update_song_stage(
        song.id,
        song.stage,
        lyrics_path=str(target_path),
        size_bytes=cache_manager.compute_dir_size(song_dir),
        language=polished.language or song.language,
        error_message=song.error_message,
    )

    if ws_manager is not None:
        await ws_manager.broadcast({"type": "lyrics:updated", "payload": {"song_id": song.id}})

    message = (
        f"Polished {corrections} reading{'s' if corrections != 1 else ''}"
        if corrections > 0
        else "All readings already look good"
    )
    return {"ok": True, "corrections": corrections, "message": message}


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
