from __future__ import annotations

import asyncio
import hashlib
import logging
import re
from typing import Any, Optional

import httpx
from ytmusicapi import YTMusic

from app.lyrics.furigana import detect_language
from app.models import SearchResult
from app.search.youtube import search_youtube

logger = logging.getLogger(__name__)

ITUNES_SEARCH_URL = "https://itunes.apple.com/search"


def _stable_song_id(title: str, artist: str, fallback_key: str = "") -> str:
    raw = f"{title.strip().lower()}::{artist.strip().lower()}"
    if raw == "::" and fallback_key:
        raw = fallback_key
    digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:12]
    return f"song:{digest}"


def _parse_duration(val: Any) -> Optional[float]:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val) if val > 0 else None
    if isinstance(val, str):
        parts = val.strip().split(":")
        try:
            if len(parts) == 2:
                return float(int(parts[0]) * 60 + int(parts[1]))
            if len(parts) == 3:
                return float(int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2]))
            return float(val)
        except ValueError:
            return None
    return None


def _best_thumbnail(thumbnails: Any) -> Optional[str]:
    if not isinstance(thumbnails, list) or not thumbnails:
        return None
    for item in reversed(thumbnails):
        if isinstance(item, dict):
            url = item.get("url")
            if isinstance(url, str) and url.startswith("http"):
                return url
    return None


def _ytmusic_search_sync(
    query: str,
    limit: int,
    proxy: Optional[str] = None,
) -> list[dict[str, Any]]:
    proxies = {"http": proxy, "https": proxy} if proxy else None
    ytm = YTMusic(proxies=proxies)
    results = ytm.search(query, filter="songs", limit=limit)
    return results if isinstance(results, list) else []


def _map_ytmusic_item(item: dict[str, Any]) -> Optional[SearchResult]:
    title = str(item.get("title") or "").strip()
    if not title:
        return None

    artists_raw = item.get("artists") or []
    artist_names = [
        str(a.get("name")).strip()
        for a in artists_raw
        if isinstance(a, dict) and a.get("name")
    ]
    artist = ", ".join(artist_names)
    video_id = str(item.get("videoId") or "").strip()
    duration_sec = _parse_duration(item.get("duration_seconds") or item.get("duration"))
    thumbnail_url = _best_thumbnail(item.get("thumbnails"))

    return SearchResult(
        id=_stable_song_id(title, artist, video_id),
        source="songs",
        title=title,
        artist=artist,
        duration_sec=duration_sec,
        thumbnail_url=thumbnail_url,
        # Leave video_url unset so Stage 1 resolves the official MV via resolve_best_mv
        # instead of downloading YTMusic's static album-cover audio track.
        video_url=None,
        vocal_type="full",
        default_hide_overlay=False,
        language_hint=detect_language(f"{title} {artist}"),
    )


async def _search_itunes(
    query: str,
    limit: int,
    proxy: Optional[str] = None,
) -> list[SearchResult]:
    params = {
        "term": query,
        "media": "music",
        "entity": "song",
        "limit": str(limit),
    }
    client_kwargs: dict[str, Any] = {"timeout": 8.0}
    if proxy:
        client_kwargs["proxy"] = proxy
    async with httpx.AsyncClient(**client_kwargs) as client:
        resp = await client.get(ITUNES_SEARCH_URL, params=params)
        resp.raise_for_status()
        payload = resp.json()

    items = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        return []

    results: list[SearchResult] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        title = str(item.get("trackName") or "").strip()
        if not title:
            continue
        artist = str(item.get("artistName") or "").strip()
        track_id = str(item.get("trackId") or "")
        song_id = _stable_song_id(title, artist, track_id)
        if song_id in seen:
            continue
        seen.add(song_id)

        millis = item.get("trackTimeMillis")
        duration_sec = round(float(millis) / 1000.0, 2) if isinstance(millis, (int, float)) and millis > 0 else None
        art = item.get("artworkUrl100") or item.get("artworkUrl60")
        if isinstance(art, str):
            art = re.sub(r"/\d+x\d+bb\.", "/600x600bb.", art)
        else:
            art = None

        results.append(
            SearchResult(
                id=song_id,
                source="songs",
                title=title,
                artist=artist,
                duration_sec=duration_sec,
                thumbnail_url=art,
                video_url=None,
                vocal_type="full",
                default_hide_overlay=False,
                language_hint=detect_language(f"{title} {artist}"),
            )
        )
        if len(results) >= limit:
            break
    return results


async def search_songs(
    query: str,
    limit: int = 12,
    proxy: Optional[str] = None,
    china_mode: bool = False,
) -> list[SearchResult]:
    """Search clean songs via YouTube Music with iTunes Search API fallback."""
    cleaned = (query or "").strip()
    if not cleaned:
        return []

    count = max(1, min(int(limit), 50))

    if not china_mode:
        try:
            raw_items = (
                await asyncio.to_thread(_ytmusic_search_sync, cleaned, count, proxy)
                if proxy
                else await asyncio.to_thread(_ytmusic_search_sync, cleaned, count)
            )
            mapped: list[SearchResult] = []
            seen: set[str] = set()
            for item in raw_items:
                if not isinstance(item, dict):
                    continue
                res = _map_ytmusic_item(item)
                if res and res.id not in seen:
                    seen.add(res.id)
                    mapped.append(res)
                    if len(mapped) >= count:
                        break
            if mapped:
                return mapped
        except Exception as exc:
            logger.warning("YTMusic search failed for %r, falling back to iTunes: %s", cleaned, exc)

    try:
        return await _search_itunes(cleaned, count, proxy=proxy)
    except Exception as exc:
        logger.warning("iTunes fallback search failed for %r: %s", cleaned, exc)
        return []


def _mv_rank_score(result: SearchResult, title: str, artist: str) -> tuple[int, int]:
    t_low = result.title.lower()
    c_low = (result.channel or "").lower()
    score = 0

    if "official" in t_low or "official" in c_low:
        score += 10
    if "music video" in t_low or re.search(r"\bmv\b", t_low):
        score += 8
    if artist and artist.lower() in (t_low + " " + c_low):
        score += 5
    if title and title.lower() in t_low:
        score += 5
    for penalty_kw in ("cover", "karaoke", "off vocal", "カラオケ", "ニコカラ", "歌ってみた", "shorts"):
        if penalty_kw in t_low:
            score -= 6

    views = result.view_count or 0
    return (score, views)


async def resolve_video_alternatives(
    title: str,
    artist: str = "",
    limit: int = 6,
    proxy: Optional[str] = None,
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[str] = None,
) -> list[SearchResult]:
    """Find YouTube MV / live / alternate video candidates for Switch Video."""
    clean_title = (title or "").strip()
    clean_artist = (artist or "").strip()
    if not clean_title and not clean_artist:
        return []

    query = f"{clean_artist} {clean_title}".strip()
    candidates = await search_youtube(
        query,
        limit=max(1, min(limit, 20)),
        source="youtube",
        proxy=proxy,
        cookies_browser=cookies_browser,
        cookies_file=cookies_file,
    )
    return sorted(
        candidates,
        key=lambda item: _mv_rank_score(item, clean_title, clean_artist),
        reverse=True,
    )[:limit]


async def resolve_best_mv(
    title: str,
    artist: str = "",
    proxy: Optional[str] = None,
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[str] = None,
) -> Optional[SearchResult]:
    """Resolve the best matching official MV on YouTube for a clean song."""
    clean_title = (title or "").strip()
    clean_artist = (artist or "").strip()
    if not clean_title and not clean_artist:
        return None

    mv_query = f"{clean_artist} {clean_title} official MV".strip()
    candidates = await search_youtube(
        mv_query,
        limit=5,
        source="youtube",
        proxy=proxy,
        cookies_browser=cookies_browser,
        cookies_file=cookies_file,
    )
    if not candidates:
        candidates = await resolve_video_alternatives(
            clean_title,
            clean_artist,
            limit=5,
            proxy=proxy,
            cookies_browser=cookies_browser,
            cookies_file=cookies_file,
        )
    if not candidates:
        return None

    return max(candidates, key=lambda item: _mv_rank_score(item, clean_title, clean_artist))
