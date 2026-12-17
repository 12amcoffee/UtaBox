from __future__ import annotations

import asyncio
import html
import logging
import re
from typing import Any, Optional

import httpx

from app.lyrics.furigana import detect_language
from app.models import SearchResult
from app.search.songs import _mv_rank_score, _parse_duration
from app.search.youtube import _ytdlp_extract_sync, entry_to_search_result

logger = logging.getLogger(__name__)

BILIBILI_SEARCH_URL = "https://api.bilibili.com/x/web-interface/search/type"
_HTML_TAG_RE = re.compile(r"<[^>]+>")


def _clean_bili_title(raw: Any) -> str:
    text = _HTML_TAG_RE.sub("", str(raw or ""))
    return html.unescape(text).strip()


def _normalize_bili_pic(raw: Any) -> Optional[str]:
    pic = str(raw or "").strip()
    if not pic:
        return None
    if pic.startswith("//"):
        return f"https:{pic}"
    if pic.startswith("http://") or pic.startswith("https://"):
        return pic
    return None


async def search_bilibili(
    query: str,
    limit: int = 12,
    proxy: Optional[str] = None,
) -> list[SearchResult]:
    """Search Bilibili videos via public web search API with yt-dlp bilisearch fallback."""
    cleaned = (query or "").strip()
    if not cleaned:
        return []

    count = max(1, min(int(limit), 30))

    try:
        client_kwargs: dict[str, Any] = {"timeout": 8.0}
        if proxy:
            client_kwargs["proxy"] = proxy
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
            ),
            "Referer": "https://www.bilibili.com/",
        }
        params = {
            "search_type": "video",
            "keyword": cleaned,
            "page": "1",
            "page_size": str(count),
        }
        async with httpx.AsyncClient(**client_kwargs) as client:
            resp = await client.get(BILIBILI_SEARCH_URL, params=params, headers=headers)
            resp.raise_for_status()
            payload = resp.json()

        if isinstance(payload, dict) and payload.get("code") == 0:
            items = payload.get("data", {}).get("result") or []
            results: list[SearchResult] = []
            seen: set[str] = set()
            for item in items:
                if not isinstance(item, dict):
                    continue
                bvid = str(item.get("bvid") or "").strip()
                if not bvid:
                    continue
                rid = f"bili:{bvid}"
                if rid in seen:
                    continue
                seen.add(rid)
                title = _clean_bili_title(item.get("title")) or "Untitled"
                author = str(item.get("author") or "").strip()
                duration_sec = _parse_duration(item.get("duration"))
                thumb = _normalize_bili_pic(item.get("pic"))
                play_count = item.get("play")
                results.append(
                    SearchResult(
                        id=rid,
                        source="bilibili",
                        title=title,
                        artist=author,
                        duration_sec=duration_sec,
                        thumbnail_url=thumb,
                        video_url=f"https://www.bilibili.com/video/{bvid}",
                        vocal_type="full",
                        default_hide_overlay=False,
                        language_hint=detect_language(f"{title} {author}"),
                        channel=author or None,
                        view_count=int(play_count) if isinstance(play_count, int) else None,
                    )
                )
                if len(results) >= count:
                    break
            if results:
                return results
    except Exception as exc:
        logger.warning("Bilibili API search failed for %r, trying yt-dlp bilisearch: %s", cleaned, exc)

    # Fallback: yt-dlp bilisearch
    target = f"bilisearch{count}:{cleaned}"
    info = await asyncio.to_thread(_ytdlp_extract_sync, target, True, proxy, None, None)
    if not info:
        return []
    entries = info.get("entries") or []
    fallback_results: list[SearchResult] = []
    seen_ids: set[str] = set()
    for entry in entries:
        item = entry_to_search_result(entry, source="bilibili", is_nico=False)
        if item:
            bili_item = item.model_copy(
                update={"id": item.id.replace("yt:", "bili:", 1)}
            )
            if bili_item.id not in seen_ids:
                seen_ids.add(bili_item.id)
                fallback_results.append(bili_item)
                if len(fallback_results) >= count:
                    break
    return fallback_results


async def resolve_bilibili_alternatives(
    title: str,
    artist: str = "",
    limit: int = 6,
    proxy: Optional[str] = None,
) -> list[SearchResult]:
    """Find Bilibili MV / live / alternate video candidates for Switch Video in China mode."""
    clean_title = (title or "").strip()
    clean_artist = (artist or "").strip()
    if not clean_title and not clean_artist:
        return []

    query = f"{clean_artist} {clean_title} MV".strip()
    candidates = await search_bilibili(query, limit=max(1, min(limit, 20)), proxy=proxy)
    if not candidates:
        fallback_q = f"{clean_artist} {clean_title}".strip()
        candidates = await search_bilibili(fallback_q, limit=max(1, min(limit, 20)), proxy=proxy)
    return sorted(
        candidates,
        key=lambda item: _mv_rank_score(item, clean_title, clean_artist),
        reverse=True,
    )[:limit]


async def resolve_best_bilibili_mv(
    title: str,
    artist: str = "",
    proxy: Optional[str] = None,
) -> Optional[SearchResult]:
    """Resolve the best matching MV on Bilibili for a clean song in China mode."""
    candidates = await resolve_bilibili_alternatives(title, artist, limit=5, proxy=proxy)
    if not candidates:
        return None
    return candidates[0]
