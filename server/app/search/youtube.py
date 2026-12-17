from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import logging
import re
from typing import Any, Optional
from urllib.parse import urlparse

from app.lyrics.furigana import detect_language
from app.media.ytdlp_opts import apply_ytdlp_auth_and_proxy, strip_ansi
from app.models import SearchResult, SearchTab, VocalType

logger = logging.getLogger(__name__)

_NICO_URL_RE = re.compile(r"(?:nicovideo\.jp|nico\.ms)", re.IGNORECASE)
_BILI_URL_RE = re.compile(r"(?:bilibili\.com|b23\.tv)", re.IGNORECASE)
_OFF_VOCAL_RE = re.compile(
    r"(?:\boff[\s_-]*vocal\b|オフ[\s・_-]*ボーカル|オフボ|ボーカルなし|歌なし|カラオケ)",
    re.IGNORECASE,
)
_ON_VOCAL_RE = re.compile(
    r"(?:\bon[\s_-]*vocal\b|オン[\s・_-]*ボーカル|オンボ|ボーカルあり)",
    re.IGNORECASE,
)


def classify_vocal_type(title: str, tags: str = "", description: str = "") -> tuple[VocalType, bool]:
    """Classify vocal type and whether lyric overlay should default to hidden."""
    for text in (title, tags, description):
        if not text:
            continue
        has_off = bool(_OFF_VOCAL_RE.search(text))
        has_on = bool(_ON_VOCAL_RE.search(text))
        if has_on and not has_off:
            return "on_vocal", False
        if has_off:
            return "off_vocal", True
    return "full", False


def _extract_thumbnail(entry: dict[str, Any], video_id: Optional[str], is_nico: bool = False) -> Optional[str]:
    thumb = entry.get("thumbnail")
    if isinstance(thumb, str) and thumb.startswith("http"):
        return thumb

    thumbs = entry.get("thumbnails")
    if isinstance(thumbs, list) and thumbs:
        for item in reversed(thumbs):
            if isinstance(item, dict):
                url = item.get("url")
                if isinstance(url, str) and url.startswith("http"):
                    return url

    if video_id and not is_nico:
        return f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
    return None


def _to_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _to_int(val: Any) -> Optional[int]:
    if val is None:
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


def entry_to_search_result(
    entry: dict[str, Any],
    source: SearchTab = "youtube",
    is_nico: bool = False,
) -> Optional[SearchResult]:
    if not isinstance(entry, dict):
        return None

    video_id = str(entry.get("id") or "").strip()
    webpage_url = entry.get("webpage_url") or entry.get("url") or ""
    if not video_id and not webpage_url:
        return None

    if not video_id:
        video_id = hashlib.sha1(webpage_url.encode("utf-8")).hexdigest()[:12]

    if is_nico:
        result_id = f"nico:{video_id}"
        video_url = webpage_url if str(webpage_url).startswith("http") else f"https://www.nicovideo.jp/watch/{video_id}"
    else:
        result_id = f"yt:{video_id}"
        if str(webpage_url).startswith("http"):
            video_url = str(webpage_url)
        else:
            video_url = f"https://www.youtube.com/watch?v={video_id}"

    title = str(entry.get("title") or "Untitled").strip()
    channel = entry.get("channel") or entry.get("uploader") or entry.get("creator")
    artist = str(entry.get("artist") or channel or "").strip()
    duration_sec = _to_float(entry.get("duration"))
    thumbnail_url = _extract_thumbnail(entry, video_id, is_nico=is_nico)
    view_count = _to_int(entry.get("view_count"))

    if source == "nicokara":
        tags_val = entry.get("tags")
        tags_str = " ".join(tags_val) if isinstance(tags_val, list) else str(tags_val or "")
        vocal_type, default_hide_overlay = classify_vocal_type(
            title, tags=tags_str, description=str(entry.get("description") or "")
        )
    else:
        vocal_type, default_hide_overlay = "full", False

    return SearchResult(
        id=result_id,
        source=source,
        title=title,
        artist=artist,
        duration_sec=duration_sec,
        thumbnail_url=thumbnail_url,
        video_url=video_url,
        vocal_type=vocal_type,
        default_hide_overlay=default_hide_overlay,
        language_hint=detect_language(f"{title} {artist}"),
        channel=str(channel).strip() if channel else None,
        view_count=view_count,
    )


def _ytdlp_extract_sync(
    target: str,
    extract_flat: bool = True,
    proxy: Optional[str] = None,
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    import yt_dlp

    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "ignoreerrors": True,
        "noplaylist": True,
    }
    if extract_flat:
        opts["extract_flat"] = "in_playlist"

    try:
        apply_ytdlp_auth_and_proxy(
            opts,
            proxy=proxy,
            cookies_browser=cookies_browser,
            cookies_file=cookies_file,
        )
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(target, download=False)
            if not isinstance(info, dict):
                logger.warning("yt-dlp extract_info returned no metadata for target=%r", target)
                return None
            return info
    except Exception as exc:
        logger.warning("yt-dlp extract_info failed for target=%r: %s", target, strip_ansi(str(exc)))
        return None


async def search_youtube(
    query: str,
    limit: int = 12,
    source: SearchTab = "youtube",
    proxy: Optional[str] = None,
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[str] = None,
) -> list[SearchResult]:
    """Search YouTube via yt-dlp in a worker thread."""
    cleaned = (query or "").strip()
    if not cleaned:
        return []

    count = max(1, min(int(limit), 50))
    target = f"ytsearch{count}:{cleaned}"
    info = (
        await asyncio.to_thread(
            _ytdlp_extract_sync, target, True, proxy, cookies_browser, cookies_file
        )
        if (proxy or cookies_browser or cookies_file)
        else await asyncio.to_thread(_ytdlp_extract_sync, target, True)
    )
    if not info:
        return []

    entries = info.get("entries") or []
    results: list[SearchResult] = []
    seen_ids: set[str] = set()
    for entry in entries:
        item = entry_to_search_result(entry, source=source, is_nico=False)
        if item and item.id not in seen_ids:
            seen_ids.add(item.id)
            results.append(item)
            if len(results) >= count:
                break
    return results


def _validate_media_url(url: str) -> str:
    """Validate that a user-supplied URL is public http(s) and not local/private."""
    target = (url or "").strip()
    if not target:
        raise ValueError("URL must not be empty")
    parsed = urlparse(target)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
        raise ValueError("URL must use http:// or https:// with a valid host")
    host = parsed.hostname.strip().lower()
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        raise ValueError("Local/private URLs are not allowed")
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise ValueError("Local/private IP URLs are not allowed")
    except ValueError as exc:
        if "not allowed" in str(exc):
            raise
    return target


async def resolve_url(
    url: str,
    proxy: Optional[str] = None,
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[str] = None,
) -> SearchResult:
    """Resolve a direct YouTube or NicoNico (or yt-dlp supported) URL into a SearchResult."""
    target = _validate_media_url(url)

    info = (
        await asyncio.to_thread(
            _ytdlp_extract_sync, target, False, proxy, cookies_browser, cookies_file
        )
        if (proxy or cookies_browser or cookies_file)
        else await asyncio.to_thread(_ytdlp_extract_sync, target, False)
    )
    if not info:
        raise ValueError(f"Could not resolve media metadata for URL: {target}")

    # Handle playlist/single-entry wrapper if yt-dlp returned a playlist dict.
    if "entries" in info and isinstance(info["entries"], list) and info["entries"]:
        first_entry = next((e for e in info["entries"] if isinstance(e, dict)), None)
        if first_entry is not None:
            info = first_entry

    extractor = str(info.get("extractor_key") or info.get("extractor") or "").lower()
    if extractor == "generic" and not info.get("formats") and not info.get("url"):
        raise ValueError(f"No playable media found at URL: {target}")
    is_nico = "niconico" in extractor or bool(_NICO_URL_RE.search(target))
    is_bili = "bilibili" in extractor or bool(_BILI_URL_RE.search(target))
    source: SearchTab = "nicokara" if is_nico else ("bilibili" if is_bili else "youtube")

    result = entry_to_search_result(info, source=source, is_nico=is_nico)
    if result is None:
        raise ValueError(f"Failed to parse media metadata for URL: {target}")
    if is_bili and result.id.startswith("yt:"):
        result = result.model_copy(update={"id": result.id.replace("yt:", "bili:", 1)})
    return result
