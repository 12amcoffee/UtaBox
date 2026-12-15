from __future__ import annotations

import logging
from typing import Any, Optional, Union

from fastapi import APIRouter, Body, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from app.models import (
    PlaybackState,
    QueueItem,
    RoomState,
    SearchResult,
    SearchTab,
    SongRecord,
    VocalType,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["room"])


class EnqueueBody(BaseModel):
    result: Optional[SearchResult] = None
    requested_by: str = "Guest"
    play_next: bool = False
    # Optional flat SearchResult fields for convenience
    id: Optional[str] = None
    source: Optional[SearchTab] = None
    title: Optional[str] = None
    artist: str = ""
    duration_sec: Optional[float] = None
    thumbnail_url: Optional[str] = None
    video_url: Optional[str] = None
    vocal_type: VocalType = "full"
    default_hide_overlay: bool = False
    language_hint: Optional[str] = None
    channel: Optional[str] = None
    view_count: Optional[int] = None


class ReorderBody(BaseModel):
    queue_ids: list[str]


class SwitchVideoBody(BaseModel):
    video_url: Optional[str] = None
    new_video_url: Optional[str] = None
    thumbnail_url: Optional[str] = None


@router.get("/api/room", response_model=RoomState)
async def get_room_state(request: Request) -> RoomState:
    room_manager = request.app.state.room_manager
    return room_manager.get_state()


@router.post("/api/room/queue", response_model=QueueItem)
async def enqueue_song(request: Request, body: EnqueueBody) -> QueueItem:
    if body.result is not None:
        search_result = body.result
    elif body.id and body.source and body.title:
        search_result = SearchResult(
            id=body.id,
            source=body.source,
            title=body.title,
            artist=body.artist,
            duration_sec=body.duration_sec,
            thumbnail_url=body.thumbnail_url,
            video_url=body.video_url,
            vocal_type=body.vocal_type,
            default_hide_overlay=body.default_hide_overlay,
            language_hint=body.language_hint,
            channel=body.channel,
            view_count=body.view_count,
        )
    else:
        raise HTTPException(
            status_code=422,
            detail="Provide either 'result' or flat SearchResult fields ('id', 'source', 'title').",
        )

    room_manager = request.app.state.room_manager
    return await room_manager.enqueue(
        search_result,
        requested_by=body.requested_by,
        play_next=body.play_next,
    )


@router.delete("/api/room/queue/{queue_id}", response_model=RoomState)
async def remove_from_queue(request: Request, queue_id: str) -> RoomState:
    room_manager = request.app.state.room_manager
    state = room_manager.get_state()
    if not any(item.queue_id == queue_id for item in state.queue):
        raise HTTPException(status_code=404, detail=f"Queue item '{queue_id}' not found")
    return await room_manager.remove_from_queue(queue_id)


@router.put("/api/room/queue/reorder", response_model=RoomState)
async def reorder_queue(
    request: Request,
    body: Union[ReorderBody, list[str]] = Body(...),
) -> RoomState:
    queue_ids = body if isinstance(body, list) else body.queue_ids
    room_manager = request.app.state.room_manager
    return await room_manager.reorder_queue(queue_ids)


@router.post("/api/room/skip", response_model=RoomState)
async def skip_song(request: Request) -> RoomState:
    room_manager = request.app.state.room_manager
    return await room_manager.skip()


@router.post("/api/room/retry", response_model=RoomState)
async def retry_now_playing(request: Request) -> RoomState:
    room_manager = request.app.state.room_manager
    try:
        return await room_manager.retry_now_playing()
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/api/room/songs/{song_id}/upgrade-hd")
async def upgrade_song_hd(request: Request, song_id: str) -> dict[str, Any]:
    room_manager = request.app.state.room_manager
    try:
        queued = await room_manager.trigger_hd_upgrade(song_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"queued": bool(queued), "song_id": song_id}


@router.patch("/api/room/playback", response_model=PlaybackState)
async def update_playback(request: Request, patch: dict[str, Any] = Body(...)) -> PlaybackState:
    room_manager = request.app.state.room_manager
    try:
        return await room_manager.update_playback(patch)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/api/room/songs/{song_id}/switch-video", response_model=SongRecord)
async def switch_song_video(
    request: Request,
    song_id: str,
    body: SwitchVideoBody,
) -> SongRecord:
    target_url = (body.video_url or body.new_video_url or "").strip()
    if not target_url:
        raise HTTPException(status_code=422, detail="video_url must not be empty")
    room_manager = request.app.state.room_manager
    try:
        return await room_manager.switch_video(
            song_id, target_url, thumbnail_url=body.thumbnail_url
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/api/room/songs/{song_id}/upgrade-hd")
async def upgrade_song_hd(request: Request, song_id: str) -> dict[str, Any]:
    room_manager = request.app.state.room_manager
    try:
        queued = await room_manager.trigger_hd_upgrade(song_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"queued": bool(queued), "song_id": song_id}


@router.websocket("/ws/room")
async def room_websocket(websocket: WebSocket) -> None:
    ws_manager = websocket.app.state.ws_manager
    room_manager = websocket.app.state.room_manager
    client_type = websocket.query_params.get("client") or websocket.query_params.get("type") or "remote"

    await ws_manager.connect(websocket, client_type=client_type)
    room_manager.set_connected_clients(ws_manager.active_count)

    try:
        await ws_manager.send_personal(
            websocket,
            "room:state",
            room_manager.get_state().model_dump(mode="json"),
        )
        while True:
            data = await websocket.receive_json()
            if isinstance(data, dict):
                await ws_manager.handle_client_message(websocket, data, room_manager)
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.debug("WebSocket /ws/room connection closed with error", exc_info=True)
    finally:
        ws_manager.disconnect(websocket)
        room_manager.set_connected_clients(ws_manager.active_count)
