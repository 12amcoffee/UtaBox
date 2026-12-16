from __future__ import annotations

import asyncio
import logging
from typing import Any, Optional

import httpx

from app.lyrics.furigana import detect_language
from app.models import SearchResult
from app.search.youtube import classify_vocal_type, search_youtube

logger = logging.getLogger(__name__)

NICONICO_SNAPSHOT_URL = "https://snapshot.search.nicovideo.jp/api/v2/snapshot/video/contents/search"
_USER_AGENT = "KaraokeRoom/0.1.0 (https://github.com/karaoke-room)"


async def _search_niconico_snapshot(
    query: str,
    limit: int,
    proxy: Optional[str] = None,
) -> list[SearchResult]:
    params = {
        "q": query,
        "targets": "title,description,tags",
        "fields": "contentId,title,description,viewCounter,lengthSeconds,thumbnailUrl,tags",
        "_sort": "-viewCounter",
        "_offset": "0",
        "_limit": str(limit),
        "_context": "karaoke-server",
    }
    headers = {"User-Agent": _USER_AGENT}
    client_kwargs: dict[str, Any] = {"timeout": 8.0, "headers": headers}
    if proxy:
        client_kwargs["proxy"] = proxy
    async with httpx.AsyncClient(**client_kwargs) as client:
        resp = await client.get(NICONICO_SNAPSHOT_URL, params=params)
        resp.raise_for_status()
        payload = resp.json()

    items = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        return []

    results: list[SearchResult] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        content_id = str(item.get("contentId") or "").strip()
        title = str(item.get("title") or "").strip()
        if not content_id or not title:
            continue

        tags = str(item.get("tags") or "")
        desc = str(item.get("description") or "")
        vocal_type, default_hide_overlay = classify_vocal_type(title, tags=tags, description=desc)

        dur = item.get("lengthSeconds")
        duration_sec = float(dur) if isinstance(dur, (int, float)) and dur > 0 else None
        views = item.get("viewCounter")
        view_count = int(views) if isinstance(views, (int, float)) else None

        results.append(
            SearchResult(
                id=f"nico:{content_id}",
                source="nicokara",
                title=title,
                artist="",
                duration_sec=duration_sec,
                thumbnail_url=item.get("thumbnailUrl"),
                video_url=f"https://www.nicovideo.jp/watch/{content_id}",
                vocal_type=vocal_type,
                default_hide_overlay=default_hide_overlay,
                language_hint=detect_language(title),
                channel="NicoNico",
                view_count=view_count,
            )
        )
    return results


async def search_nicokara(
    query: str,
    limit: int = 12,
    proxy: Optional[str] = None,
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[str] = None,
) -> list[SearchResult]:
    """Search NicoNico Snapshot v2 + YouTube for Nicokara off-vocal/on-vocal videos."""
    cleaned = (query or "").strip()
    if not cleaned:
        return []

    count = max(1, min(int(limit), 50))
    nico_query = cleaned if "ニコカラ" in cleaned else f"ニコカラ {cleaned}"
    half = max(1, (count + 1) // 2)

    nico_task = _search_niconico_snapshot(nico_query, limit=count, proxy=proxy)
    yt_task = search_youtube(
        nico_query,
        limit=count,
        source="nicokara",
        proxy=proxy,
        cookies_browser=cookies_browser,
        cookies_file=cookies_file,
    )

    nico_res, yt_res = await asyncio.gather(nico_task, yt_task, return_exceptions=True)

    nico_items: list[SearchResult] = []
    if isinstance(nico_res, Exception):
        logger.warning("NicoNico snapshot search failed for %r: %s", nico_query, nico_res)
    else:
        nico_items = nico_res

    yt_items: list[SearchResult] = []
    if isinstance(yt_res, Exception):
        logger.warning("YouTube Nicokara search failed for %r: %s", nico_query, yt_res)
    else:
        yt_items = yt_res

    merged: list[SearchResult] = []
    seen_ids: set[str] = set()

    # Take balanced items from NicoNico and YouTube first, then backfill up to count.
    for item in nico_items[:half] + yt_items[:half] + nico_items[half:] + yt_items[half:]:
        if item.id not in seen_ids:
            seen_ids.add(item.id)
            merged.append(item)
            if len(merged) >= count:
                break

    return merged
