from __future__ import annotations

import logging
import re
from typing import Any, Callable, Optional

import httpx

from app.lyrics.furigana import (
    _has_kana,
    _has_kanji,
    _is_hangul,
    annotate_line_tokens,
    detect_language,
)
from app.lyrics.parser import parse_lrc
from app.models import LyricLine, LyricToken, LyricsDocument

logger = logging.getLogger(__name__)

LRCLIB_BASE_URL = "https://lrclib.net/api"
_USER_AGENT = "KaraokeRoom/0.1.0 (https://github.com/karaoke-room)"

_BRACKET_NOISE_RE = re.compile(r"【[^】]*】|\[[^\]]*\]")
_PAREN_NOISE_RE = re.compile(
    r"\((?:[^)]*(?:official|mv|m/v|music\s*video|lyric\s*video|lyrics?|audio|ver\.?|version|"
    r"off\s*vocal|on\s*vocal|karaoke|カラオケ|ニコカラ|歌ってみた|hd|4k|pv|full|live|cover)[^)]*)\)",
    re.IGNORECASE,
)
_TRAILING_NOISE_RE = re.compile(
    r"\s*(?:-|/|｜|\|)?\s*(?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|"
    r"music\s*video|full\s*ver\.?|mv|pv)\s*$",
    re.IGNORECASE,
)
_QUOTED_TITLE_RE = re.compile(r"^(.+?)\s*[「『]([^」』]+)[」』]\s*$")
_TOPIC_SUFFIX_RE = re.compile(r"\s*-\s*Topic$", re.IGNORECASE)


def clean_title_and_artist(title: str, artist: str = "") -> tuple[str, str]:
    """Strip YouTube/NicoNico noise tags and infer artist from title when missing."""
    clean_artist = _TOPIC_SUFFIX_RE.sub("", (artist or "").strip()).strip()
    clean_title = (title or "").strip()

    clean_title = _BRACKET_NOISE_RE.sub(" ", clean_title)
    clean_title = _PAREN_NOISE_RE.sub(" ", clean_title)
    clean_title = _TRAILING_NOISE_RE.sub("", clean_title)
    clean_title = re.sub(r"\s+", " ", clean_title).strip(" -/|｜")

    # Handle Japanese format: Artist「Song Title」
    quoted_match = _QUOTED_TITLE_RE.match(clean_title)
    if quoted_match:
        maybe_artist, inner_title = quoted_match.group(1).strip(), quoted_match.group(2).strip()
        if not clean_artist and maybe_artist:
            clean_artist = maybe_artist
        clean_title = inner_title
    elif clean_title.startswith(("「", "『")) and clean_title.endswith(("」", "』")):
        clean_title = clean_title[1:-1].strip()

    # Handle "Artist - Song Title" when artist is not yet known
    if clean_artist and " - " in clean_title:
        left, right = clean_title.split(" - ", 1)
        if (
            left.strip()
            and right.strip().isascii()
            and any(ord(ch) > 0x2E80 for ch in left)
        ):
            # "忘れっぽいんだ - Wasureppoinda": keep the native-script title
            clean_title = left.strip()

    if not clean_artist and " - " in clean_title:
        left, right = clean_title.split(" - ", 1)
        if left.strip() and right.strip():
            clean_artist = left.strip()
            clean_title = right.strip()

    return clean_title, clean_artist


def _is_native_script(text: str) -> bool:
    return _has_kana(text) or _has_kanji(text) or any(_is_hangul(ch) for ch in text)


def _record_lyrics_text(item: dict[str, Any]) -> str:
    return ((item.get("syncedLyrics") or "") + "\n" + (item.get("plainLyrics") or "")).strip()


def _record_has_synced(item: dict[str, Any]) -> bool:
    return bool((item.get("syncedLyrics") or "").strip())


def _record_is_native(item: dict[str, Any]) -> bool:
    return _is_native_script(_record_lyrics_text(item))


ITUNES_URL = "https://itunes.apple.com/search"


async def lookup_native_title(
    title: str,
    artist: str,
    duration_sec: Optional[float],
    timeout_sec: float = 8.0,
    proxy: Optional[str] = None,
) -> Optional[tuple[str, str]]:
    """Resolve a romanised title (e.g. 'odoriko') to its Japanese title ('踊り子') via iTunes JP."""
    if _is_native_script(title) and _is_native_script(artist or title):
        return None
    kwargs: dict[str, Any] = {"timeout": timeout_sec}
    if proxy:
        kwargs["proxy"] = proxy
    params = {
        "term": f"{artist} {title}".strip(),
        "media": "music",
        "entity": "song",
        "country": "jp",
        "lang": "ja_jp",
        "limit": "8",
    }
    try:
        async with httpx.AsyncClient(**kwargs) as client:
            resp = await client.get(ITUNES_URL, params=params)
            resp.raise_for_status()
            items = resp.json().get("results") or []
    except Exception as exc:
        logger.debug("iTunes JP native-title lookup failed: %s", exc)
        return None

    art_l = (artist or "").lower()
    best: Optional[tuple[float, str, str]] = None
    for it in items:
        t = str(it.get("trackName") or "").strip()
        a = str(it.get("artistName") or "").strip()
        if not t or not _is_native_script(t):
            continue
        if art_l and art_l not in a.lower() and a.lower() not in art_l:
            continue
        millis = it.get("trackTimeMillis")
        dur_pen = 0.0
        if duration_sec and isinstance(millis, (int, float)) and millis > 0:
            dur_pen = abs(millis / 1000.0 - duration_sec)
        if best is None or dur_pen < best[0]:
            best = (dur_pen, t, a)
    if best is None:
        return None
    return best[1], best[2]


def _pick_best_search_match(
    items: list[dict[str, Any]],
    clean_title: str,
    clean_artist: str,
    duration_sec: Optional[float],
    prefer_native: bool = False,
) -> Optional[dict[str, Any]]:
    if not items:
        return None

    title_l = clean_title.lower()
    artist_l = clean_artist.lower()

    def score(item: dict[str, Any]) -> tuple[int, int, int, float]:
        has_synced = 1 if (item.get("syncedLyrics") or "").strip() else 0
        has_plain = 1 if (item.get("plainLyrics") or "").strip() else 0
        if not has_synced and not has_plain:
            return (-1, -1, -1, -1e9)

        native_lyrics = 1 if (prefer_native and _record_is_native(item)) else 0

        text_score = 0
        item_title = (item.get("trackName") or item.get("name") or "").lower()
        item_artist = (item.get("artistName") or "").lower()
        if title_l and title_l == item_title:
            text_score += 3
        elif title_l and title_l in item_title:
            text_score += 1
        if artist_l and (artist_l == item_artist or artist_l in item_artist or item_artist in artist_l):
            text_score += 2

        dur_penalty = 0.0
        item_dur = item.get("duration")
        if duration_sec and isinstance(item_dur, (int, float)) and item_dur > 0:
            dur_penalty = -abs(float(item_dur) - float(duration_sec))

        return (has_synced, native_lyrics, text_score, dur_penalty)

    ranked = sorted(items, key=score, reverse=True)
    best = ranked[0]
    if not (best.get("syncedLyrics") or "").strip() and not (best.get("plainLyrics") or "").strip():
        return None
    return best


class LyricsService:
    """Fetches lyrics from LRCLIB and produces furigana/pinyin-annotated documents."""

    def __init__(
        self,
        timeout_sec: float = 10.0,
        proxy_getter: Optional[Callable[[], Optional[str]]] = None,
    ) -> None:
        self.timeout_sec = timeout_sec
        self.proxy_getter = proxy_getter

    def _get_proxy(self) -> Optional[str]:
        if self.proxy_getter is None:
            return None
        val = (self.proxy_getter() or "").strip()
        return val or None

    async def _fetch_lrclib_record(
        self,
        clean_title: str,
        clean_artist: str,
        duration_sec: Optional[float],
        prefer_native: bool = False,
    ) -> Optional[dict[str, Any]]:
        if not clean_title:
            return None

        headers = {"User-Agent": _USER_AGENT}
        client_kwargs: dict[str, Any] = {"timeout": self.timeout_sec, "headers": headers}
        proxy = self._get_proxy()
        if proxy:
            client_kwargs["proxy"] = proxy

        fallback_record: Optional[dict[str, Any]] = None

        async with httpx.AsyncClient(**client_kwargs) as client:
            if clean_artist:
                get_params: dict[str, Any] = {
                    "track_name": clean_title,
                    "artist_name": clean_artist,
                }
                if duration_sec and duration_sec > 0:
                    get_params["duration"] = int(round(duration_sec))

                try:
                    resp = await client.get(f"{LRCLIB_BASE_URL}/get", params=get_params)
                    if resp.status_code == 200:
                        data = resp.json()
                        if isinstance(data, dict) and _record_lyrics_text(data):
                            if not prefer_native or (_record_is_native(data) and _record_has_synced(data)):
                                return data
                            fallback_record = data
                except Exception as exc:
                    logger.debug("LRCLIB /api/get failed for %r: %s", clean_title, exc)

            search_queries: list[tuple[dict[str, str], str, str]] = []
            # If title still looks like "Artist - Song Title" (e.g. "藤井 風 - 満ちてゆく" with
            # romanized YouTube channel "Fujii Kaze"), try the split title/artist first too.
            if " - " in clean_title:
                left, right = [p.strip() for p in clean_title.split(" - ", 1)]
                if left and right:
                    search_queries.append(({"track_name": right, "artist_name": left}, right, left))
                    if clean_artist and clean_artist.lower() != left.lower():
                        search_queries.append(
                            ({"track_name": right, "artist_name": clean_artist}, right, clean_artist)
                        )
                    search_queries.append(({"q": right}, right, left or clean_artist))

            if clean_artist:
                search_queries.append(
                    ({"track_name": clean_title, "artist_name": clean_artist}, clean_title, clean_artist)
                )
                search_queries.append(
                    ({"q": f"{clean_artist} {clean_title}"}, clean_title, clean_artist)
                )
            search_queries.append(({"q": clean_title}, clean_title, clean_artist))

            for params, match_title, match_artist in search_queries:
                try:
                    resp = await client.get(f"{LRCLIB_BASE_URL}/search", params=params)
                    if resp.status_code != 200:
                        continue
                    items = resp.json()
                    if isinstance(items, list) and items:
                        best = _pick_best_search_match(
                            items,
                            match_title,
                            match_artist,
                            duration_sec,
                            prefer_native=prefer_native,
                        )
                        if best is not None:
                            if not prefer_native or (_record_is_native(best) and _record_has_synced(best)):
                                return best
                            if fallback_record is None or (
                                _record_is_native(best) and not _record_is_native(fallback_record)
                            ):
                                fallback_record = best
                except Exception as exc:
                    logger.debug("LRCLIB /api/search failed for %r: %s", params, exc)

        return fallback_record

    def annotate_lrc(
        self,
        song_id: str,
        lrc_text: str,
        source: str = "lrclib",
        duration_sec: Optional[float] = None,
    ) -> LyricsDocument:
        parsed = parse_lrc(lrc_text, duration_sec=duration_sec)
        if not parsed.lines:
            return LyricsDocument(
                song_id=song_id,
                language="unknown",
                source="none",
                synced=False,
                has_word_timing=False,
                lines=[],
            )

        full_text = "\n".join(line.text for line in parsed.lines)
        lang = detect_language(full_text)

        annotated_lines: list[LyricLine] = []
        for raw_line in parsed.lines:
            if raw_line.words:
                tokens: list[LyricToken] = []
                for word in raw_line.words:
                    tokens.extend(annotate_line_tokens(word.text, word.start, word.end, lang))
            else:
                tokens = annotate_line_tokens(raw_line.text, raw_line.start, raw_line.end, lang)

            annotated_lines.append(
                LyricLine(
                    start=raw_line.start,
                    end=raw_line.end,
                    text=raw_line.text,
                    tokens=tokens,
                )
            )

        return LyricsDocument(
            song_id=song_id,
            language=lang,
            source=source,
            synced=True,
            has_word_timing=parsed.has_word_timing,
            lines=annotated_lines,
        )

    def annotate_plain(
        self,
        song_id: str,
        plain_text: str,
        source: str = "lrclib_plain",
        duration_sec: Optional[float] = None,
    ) -> LyricsDocument:
        raw_lines = [line.strip() for line in plain_text.splitlines() if line.strip()]
        if not raw_lines:
            return LyricsDocument(
                song_id=song_id,
                language="unknown",
                source="none",
                synced=False,
                has_word_timing=False,
                lines=[],
            )

        lang = detect_language("\n".join(raw_lines))
        total_duration = float(duration_sec) if duration_sec and duration_sec > 0 else len(raw_lines) * 4.0
        step = total_duration / len(raw_lines)

        annotated_lines: list[LyricLine] = []
        for idx, line_text in enumerate(raw_lines):
            start_t = round(idx * step, 3)
            end_t = round((idx + 1) * step, 3)
            tokens = annotate_line_tokens(line_text, start_t, end_t, lang)
            annotated_lines.append(
                LyricLine(start=start_t, end=end_t, text=line_text, tokens=tokens)
            )

        return LyricsDocument(
            song_id=song_id,
            language=lang,
            source=source,
            synced=False,
            has_word_timing=False,
            lines=annotated_lines,
        )

    async def fetch_and_annotate(
        self,
        song_id: str,
        title: str,
        artist: str = "",
        duration_sec: Optional[float] = None,
    ) -> LyricsDocument:
        """Fetch synced or plain lyrics from LRCLIB and annotate with ruby/roman."""
        clean_title, clean_artist = clean_title_and_artist(title, artist)
        if not clean_title:
            return LyricsDocument(
                song_id=song_id,
                language="unknown",
                source="none",
                synced=False,
                has_word_timing=False,
                lines=[],
            )

        record: Optional[dict[str, Any]] = None

        # Romanised metadata (common on YouTube Music) -> prefer the native Japanese lyrics.
        native = await lookup_native_title(
            clean_title, clean_artist, duration_sec, proxy=self._get_proxy()
        )
        if native is not None:
            try:
                native_record = await self._fetch_lrclib_record(
                    native[0], clean_artist or native[1], duration_sec, prefer_native=True
                )
            except Exception as exc:
                logger.debug("Native-title lyrics fetch failed: %s", exc)
                native_record = None
            if native_record and _record_is_native(native_record):
                record = native_record

        if record is None:
            prefer_native = _is_native_script(clean_title) or _is_native_script(clean_artist)
            try:
                record = await self._fetch_lrclib_record(
                    clean_title, clean_artist, duration_sec, prefer_native=prefer_native
                )
            except Exception as exc:
                logger.warning("Lyrics fetch failed for %s (%r): %s", song_id, clean_title, exc)
                record = None

        if not record:
            return LyricsDocument(
                song_id=song_id,
                language="unknown",
                source="none",
                synced=False,
                has_word_timing=False,
                lines=[],
            )

        synced_lrc = (record.get("syncedLyrics") or "").strip()
        if synced_lrc:
            doc = self.annotate_lrc(song_id, synced_lrc, source="lrclib", duration_sec=duration_sec)
            if doc.lines:
                return doc

        plain_lyrics = (record.get("plainLyrics") or "").strip()
        if plain_lyrics:
            return self.annotate_plain(
                song_id, plain_lyrics, source="lrclib_plain", duration_sec=duration_sec
            )

        return LyricsDocument(
            song_id=song_id,
            language="unknown",
            source="none",
            synced=False,
            has_word_timing=False,
            lines=[],
        )
