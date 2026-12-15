from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Optional

_LINE_TS_RE = re.compile(r"\[(\d{1,3}):(\d{2})(?:[.:](\d{1,4}))?\]")
_WORD_TS_RE = re.compile(r"<(\d{1,3}):(\d{2})(?:[.:](\d{1,4}))?>")
_META_TAG_RE = re.compile(r"^\s*\[([a-zA-Z][a-zA-Z0-9_-]*):([^\]]*)\]\s*$")


@dataclass
class RawWord:
    text: str
    start: float
    end: float


@dataclass
class RawLyricLine:
    start: float
    end: float
    text: str
    words: Optional[list[RawWord]] = None


@dataclass
class ParsedLRC:
    lines: list[RawLyricLine] = field(default_factory=list)
    metadata: dict[str, str] = field(default_factory=dict)
    synced: bool = False
    has_word_timing: bool = False


def _ts_to_seconds(minutes_s: str, seconds_s: str, frac_s: Optional[str]) -> float:
    minutes = int(minutes_s)
    seconds = int(seconds_s)
    frac = float(f"0.{frac_s}") if frac_s else 0.0
    return round(minutes * 60.0 + seconds + frac, 3)


def _parse_enhanced_words(
    body: str,
    line_start: float,
    offset_sec: float,
) -> tuple[str, Optional[list[RawWord]], Optional[float]]:
    """Parse enhanced `<mm:ss.xx>` word tags inside a lyric line.

    Returns (clean_text, words_or_none, explicit_end_or_none).
    """
    matches = list(_WORD_TS_RE.finditer(body))
    if not matches:
        return body.strip(), None, None

    raw_segments: list[tuple[float, str]] = []
    explicit_end: Optional[float] = None

    first_match_start = matches[0].start()
    if first_match_start > 0:
        prefix = body[:first_match_start]
        if prefix.strip():
            raw_segments.append((line_start, prefix))

    for i, match in enumerate(matches):
        w_start = max(
            0.0,
            round(_ts_to_seconds(match.group(1), match.group(2), match.group(3)) - offset_sec, 3),
        )
        seg_start = match.end()
        seg_end = matches[i + 1].start() if i + 1 < len(matches) else len(body)
        chunk = body[seg_start:seg_end]

        if i == len(matches) - 1 and not chunk.strip():
            # Trailing <mm:ss.xx> acts as explicit end timestamp for the last word/line.
            explicit_end = w_start
            continue

        raw_segments.append((w_start, chunk))

    # Merge whitespace-only chunks onto the preceding segment so words stay intact.
    merged_segments: list[tuple[float, str]] = []
    for seg_t, seg_text in raw_segments:
        if not seg_text:
            continue
        if not seg_text.strip():
            if merged_segments:
                prev_t, prev_text = merged_segments[-1]
                merged_segments[-1] = (prev_t, prev_text + seg_text)
            continue
        merged_segments.append((seg_t, seg_text))

    if not merged_segments:
        clean = _WORD_TS_RE.sub("", body).strip()
        return clean, None, explicit_end

    # Trim trailing whitespace on the final segment for clean line text,
    # while preserving internal spacing between words.
    last_t, last_text = merged_segments[-1]
    merged_segments[-1] = (last_t, last_text.rstrip())
    first_t, first_text = merged_segments[0]
    merged_segments[0] = (first_t, first_text.lstrip())

    words: list[RawWord] = []
    for i, (w_start, w_text) in enumerate(merged_segments):
        if i + 1 < len(merged_segments):
            w_end = max(w_start, merged_segments[i + 1][0])
        elif explicit_end is not None:
            w_end = max(w_start, explicit_end)
        else:
            w_end = w_start
        words.append(RawWord(text=w_text, start=round(w_start, 3), end=round(w_end, 3)))

    clean_text = "".join(w.text for w in words).strip()
    return clean_text, words, explicit_end


def parse_lrc(lrc_text: str, duration_sec: Optional[float] = None) -> ParsedLRC:
    """Parse standard `[mm:ss.xx]` and enhanced `<mm:ss.xx>` LRC into timed lines."""
    if not lrc_text or not lrc_text.strip():
        return ParsedLRC(lines=[], metadata={}, synced=False, has_word_timing=False)

    metadata: dict[str, str] = {}
    offset_sec = 0.0
    # Entries include (start, raw_body) where empty raw_body marks an instrumental end-marker.
    raw_entries: list[tuple[float, str]] = []

    for raw_line in lrc_text.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            continue

        ts_matches = list(_LINE_TS_RE.finditer(stripped))
        if not ts_matches:
            meta_match = _META_TAG_RE.match(stripped)
            if meta_match:
                key = meta_match.group(1).strip().lower()
                val = meta_match.group(2).strip()
                metadata[key] = val
                if key == "offset":
                    try:
                        offset_sec = int(val) / 1000.0
                    except ValueError:
                        pass
            continue

        # Strip any inline metadata tags or leading timestamps to isolate lyric body.
        last_ts_end = ts_matches[-1].end()
        body = stripped[last_ts_end:].strip()

        for match in ts_matches:
            ts = max(
                0.0,
                round(
                    _ts_to_seconds(match.group(1), match.group(2), match.group(3)) - offset_sec,
                    3,
                ),
            )
            raw_entries.append((ts, body))

    if not raw_entries:
        return ParsedLRC(lines=[], metadata=metadata, synced=False, has_word_timing=False)

    raw_entries.sort(key=lambda item: item[0])

    # Build timed lines, using subsequent timestamps (including blank end-markers) for end times.
    parsed_lines: list[RawLyricLine] = []
    has_word_timing = False

    for idx, (start_t, body) in enumerate(raw_entries):
        if not body:
            continue

        next_t: Optional[float] = None
        if idx + 1 < len(raw_entries):
            next_t = raw_entries[idx + 1][0]

        clean_text, words, explicit_end = _parse_enhanced_words(body, start_t, offset_sec)
        if not clean_text:
            continue

        if words:
            has_word_timing = True

        if explicit_end is not None and explicit_end > start_t:
            end_t = explicit_end
            if next_t is not None and next_t > start_t:
                end_t = min(end_t, next_t) if next_t >= end_t else end_t
        elif next_t is not None and next_t > start_t:
            end_t = next_t
        elif duration_sec is not None and duration_sec > start_t:
            end_t = min(round(start_t + 8.0, 3), round(duration_sec, 3))
        else:
            end_t = round(start_t + 5.0, 3)

        if end_t <= start_t:
            end_t = round(start_t + 3.0, 3)

        if words:
            # Ensure the final word ends cleanly at or before line end.
            adjusted_words: list[RawWord] = []
            for w_idx, word in enumerate(words):
                w_start = max(start_t, min(word.start, end_t))
                if w_idx == len(words) - 1 and word.end <= w_start:
                    w_end = end_t
                else:
                    w_end = max(w_start, min(word.end, end_t))
                adjusted_words.append(
                    RawWord(text=word.text, start=round(w_start, 3), end=round(w_end, 3))
                )
            words = adjusted_words

        parsed_lines.append(
            RawLyricLine(
                start=round(start_t, 3),
                end=round(end_t, 3),
                text=clean_text,
                words=words,
            )
        )

    return ParsedLRC(
        lines=parsed_lines,
        metadata=metadata,
        synced=len(parsed_lines) > 0,
        has_word_timing=has_word_timing,
    )
