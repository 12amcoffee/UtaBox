from __future__ import annotations

import logging
from typing import Callable, Optional

from app.models import SearchResult, SearchTab
from app.search.nicokara import search_nicokara
from app.search.songs import resolve_best_mv, resolve_video_alternatives, search_songs
from app.search.youtube import resolve_url as _resolve_url
from app.search.youtube import search_youtube

logger = logging.getLogger(__name__)


class SearchService:
    """Unified 3-tab search service (songs, youtube, nicokara) and MV/URL resolver."""

    def __init__(
        self,
        proxy_getter: Optional[Callable[[], Optional[str]]] = None,
        ytdlp_cookies_getter: Optional[Callable[[], tuple[Optional[str], Optional[str]]]] = None,
    ) -> None:
        self.proxy_getter = proxy_getter
        self.ytdlp_cookies_getter = ytdlp_cookies_getter

    def _get_proxy(self) -> Optional[str]:
        if self.proxy_getter is None:
            return None
        val = (self.proxy_getter() or "").strip()
        return val or None

    def _get_ytdlp_cookies(self) -> tuple[Optional[str], Optional[str]]:
        if self.ytdlp_cookies_getter is None:
            return None, None
        browser, cookie_file = self.ytdlp_cookies_getter()
        return ((browser or "").strip() or None, (cookie_file or "").strip() or None)

    async def search(
        self,
        query: str,
        tab: SearchTab = "songs",
        limit: int = 12,
    ) -> list[SearchResult]:
        cleaned = (query or "").strip()
        if not cleaned:
            return []

        count = max(1, min(int(limit), 50))
        proxy = self._get_proxy()
        cookies_browser, cookies_file = self._get_ytdlp_cookies()
        if tab == "songs":
            return await search_songs(cleaned, limit=count, proxy=proxy)
        if tab == "youtube":
            return await search_youtube(
                cleaned,
                limit=count,
                source="youtube",
                proxy=proxy,
                cookies_browser=cookies_browser,
                cookies_file=cookies_file,
            )
        if tab == "nicokara":
            return await search_nicokara(
                cleaned,
                limit=count,
                proxy=proxy,
                cookies_browser=cookies_browser,
                cookies_file=cookies_file,
            )
        raise ValueError(f"Unsupported search tab: {tab!r}")

    async def resolve_video_alternatives(
        self,
        title: str,
        artist: str = "",
        limit: int = 6,
    ) -> list[SearchResult]:
        cookies_browser, cookies_file = self._get_ytdlp_cookies()
        return await resolve_video_alternatives(
            title=title,
            artist=artist,
            limit=limit,
            proxy=self._get_proxy(),
            cookies_browser=cookies_browser,
            cookies_file=cookies_file,
        )

    async def resolve_url(self, url: str) -> SearchResult:
        cookies_browser, cookies_file = self._get_ytdlp_cookies()
        return await _resolve_url(
            url,
            proxy=self._get_proxy(),
            cookies_browser=cookies_browser,
            cookies_file=cookies_file,
        )

    async def ensure_video_url(self, result: SearchResult) -> SearchResult:
        """Populate video_url for a clean-song SearchResult if not yet resolved."""
        if result.video_url:
            return result

        cookies_browser, cookies_file = self._get_ytdlp_cookies()
        best = await resolve_best_mv(
            result.title,
            result.artist,
            proxy=self._get_proxy(),
            cookies_browser=cookies_browser,
            cookies_file=cookies_file,
        )
        if best is None or not best.video_url:
            logger.warning("Could not resolve MV for %r (%r)", result.title, result.artist)
            return result

        return result.model_copy(
            update={
                "video_url": best.video_url,
                "thumbnail_url": result.thumbnail_url or best.thumbnail_url,
                "duration_sec": result.duration_sec or best.duration_sec,
            }
        )
