from __future__ import annotations

import logging
from typing import Any

from fastapi import WebSocket
from fastapi.encoders import jsonable_encoder

logger = logging.getLogger(__name__)


class ConnectionManager:
    """Tracks WebSocket TV & remote clients for /ws/room and broadcasts room events."""

    def __init__(self) -> None:
        self._clients: dict[WebSocket, str] = {}

    @property
    def active_count(self) -> int:
        return len(self._clients)

    @property
    def clients_summary(self) -> dict[str, int]:
        counts: dict[str, int] = {"tv": 0, "remote": 0}
        for ctype in self._clients.values():
            counts[ctype] = counts.get(ctype, 0) + 1
        return counts

    async def connect(self, websocket: WebSocket, client_type: str = "remote") -> None:
        await websocket.accept()
        normalized = client_type if client_type in ("tv", "remote") else "remote"
        self._clients[websocket] = normalized

    def disconnect(self, websocket: WebSocket) -> None:
        self._clients.pop(websocket, None)

    def set_client_type(self, websocket: WebSocket, client_type: str) -> None:
        if websocket in self._clients and client_type in ("tv", "remote"):
            self._clients[websocket] = client_type

    async def send_personal(self, websocket: WebSocket, event_type: str, payload: Any) -> None:
        message = jsonable_encoder({"type": event_type, "payload": payload})
        await websocket.send_json(message)

    async def broadcast(self, event_type: str, payload: Any) -> None:
        if not self._clients:
            return
        message = jsonable_encoder({"type": event_type, "payload": payload})
        dead: list[WebSocket] = []
        for ws in list(self._clients.keys()):
            try:
                await ws.send_json(message)
            except Exception:
                logger.debug("Removing disconnected WebSocket client during broadcast")
                dead.append(ws)
        for ws in dead:
            self._clients.pop(ws, None)

    async def handle_client_message(
        self,
        websocket: WebSocket,
        data: dict[str, Any],
        room_manager: Any,
    ) -> None:
        msg_type = str(data.get("type", "")).strip()
        raw_payload = data.get("payload")
        payload = (
            raw_payload
            if isinstance(raw_payload, dict)
            else {k: v for k, v in data.items() if k != "type"}
        )

        if msg_type == "ping":
            await self.send_personal(websocket, "pong", {})
        elif msg_type == "client:hello":
            if isinstance(payload, dict) and "client_type" in payload:
                self.set_client_type(websocket, str(payload["client_type"]))
            await self.send_personal(
                websocket,
                "room:state",
                room_manager.get_state().model_dump(mode="json"),
            )
        elif msg_type == "room:sync":
            await self.send_personal(
                websocket,
                "room:state",
                room_manager.get_state().model_dump(mode="json"),
            )
        elif msg_type == "playback:update":
            if isinstance(payload, dict):
                try:
                    await room_manager.update_playback(payload)
                except ValueError as exc:
                    await self.send_personal(websocket, "error", {"detail": str(exc)})
        elif msg_type == "queue:skip":
            await room_manager.skip()
        else:
            await self.send_personal(
                websocket,
                "error",
                {"detail": f"Unknown message type: {msg_type!r}"},
            )
