from __future__ import annotations

import asyncio
import re
from pathlib import Path
from typing import AsyncIterator, Optional, Tuple

from fastapi import HTTPException, Request
from fastapi.responses import Response, StreamingResponse

_RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$", re.IGNORECASE)
_CHUNK_SIZE = 64 * 1024  # 64 KiB chunks for low-latency seeking


def _parse_range_header(range_header: str, file_size: int) -> Optional[Tuple[int, int]]:
    """Parse a single HTTP Range header ('bytes=start-end'). Returns (start, end) inclusive, or None if invalid."""
    match = _RANGE_RE.match(range_header.strip())
    if not match:
        return None
    start_str, end_str = match.groups()
    if not start_str and not end_str:
        return None

    if not start_str:
        # Suffix range: bytes=-N
        suffix_len = int(end_str)
        if suffix_len <= 0:
            return None
        start = max(0, file_size - suffix_len)
        end = file_size - 1
        return start, end

    start = int(start_str)
    if start >= file_size:
        return None

    if not end_str:
        end = file_size - 1
    else:
        end = min(int(end_str), file_size - 1)

    if end < start:
        return None
    return start, end


async def _iter_file_range(
    file_path: Path,
    start: int,
    length: int,
    chunk_size: int = _CHUNK_SIZE,
) -> AsyncIterator[bytes]:
    remaining = length
    with open(file_path, "rb") as fh:
        fh.seek(start)
        while remaining > 0:
            to_read = min(chunk_size, remaining)
            chunk = await asyncio.to_thread(fh.read, to_read)
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


async def stream_file_with_range(
    request: Request,
    file_path: Path,
    media_type: str = "video/mp4",
) -> Response:
    """Stream a local media file with HTTP 206 Partial Content Range support."""
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Media file not found")

    file_size = file_path.stat().st_size
    range_header = request.headers.get("range")

    if range_header:
        if file_size == 0:
            return Response(
                status_code=416,
                headers={"Content-Range": "bytes */0", "Accept-Ranges": "bytes"},
            )
        parsed = _parse_range_header(range_header, file_size)
        if parsed is None:
            return Response(
                status_code=416,
                headers={"Content-Range": f"bytes */{file_size}", "Accept-Ranges": "bytes"},
            )
        start, end = parsed
        content_length = end - start + 1
        headers = {
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(content_length),
            "Cache-Control": "public, max-age=3600",
        }
        return StreamingResponse(
            _iter_file_range(file_path, start, content_length),
            status_code=206,
            headers=headers,
            media_type=media_type,
        )

    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(file_size),
        "Cache-Control": "public, max-age=3600",
    }
    return StreamingResponse(
        _iter_file_range(file_path, 0, file_size),
        status_code=200,
        headers=headers,
        media_type=media_type,
    )
