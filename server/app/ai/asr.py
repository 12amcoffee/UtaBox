from __future__ import annotations

import asyncio
import importlib.util
import logging
import re
import shutil
import subprocess
import tempfile
import threading
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, Optional

import httpx

from app.lyrics.furigana import annotate_line_tokens, detect_language
from app.models import LyricLine, LyricToken, LyricsDocument

logger = logging.getLogger(__name__)

_WHISPER_LOCK = threading.Lock()
_WHISPER_MODEL: Any = None
_PUNCT_WS_RE = re.compile(r"[\s\W_]+", re.UNICODE)


@dataclass
class _WhisperWord:
    text: str
    start: float
    end: float


@dataclass
class _WhisperSegment:
    text: str
    start: float
    end: float
    words: list[_WhisperWord]


def _run_ffmpeg_audio(input_path: Path, output_path: Path, codec: str) -> None:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg binary not found in PATH")
    args = [
        ffmpeg_bin,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        str(input_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
    ]
    if codec == "wav":
        args.extend(["-c:a", "pcm_s16le", str(output_path)])
    else:
        args.extend(["-c:a", "libmp3lame", "-b:a", "64k", str(output_path)])

    proc = subprocess.run(args, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg failed ({proc.returncode}): {proc.stderr.strip()}")


def _get_local_whisper_model() -> Any:
    global _WHISPER_MODEL
    if _WHISPER_MODEL is not None:
        return _WHISPER_MODEL
    with _WHISPER_LOCK:
        if _WHISPER_MODEL is not None:
            return _WHISPER_MODEL
        from faster_whisper import WhisperModel

        _WHISPER_MODEL = WhisperModel("base", device="cpu", compute_type="int8")
        return _WHISPER_MODEL


def _transcribe_local_sync(
    vocals_path: Path,
    language_hint: Optional[str],
) -> list[_WhisperSegment]:
    if importlib.util.find_spec("faster_whisper") is None:
        raise ImportError("faster_whisper is not installed")

    with tempfile.TemporaryDirectory(prefix="karaoke_asr_local_") as tmp_dir_str:
        tmp_wav = Path(tmp_dir_str) / "vocals_16k.wav"
        _run_ffmpeg_audio(vocals_path, tmp_wav, codec="wav")

        model = _get_local_whisper_model()
        import soundfile as sf

        # Decode ourselves: faster-whisper's PyAV loader breaks on some installed av versions.
        audio, sr = sf.read(str(tmp_wav), dtype="float32")
        if getattr(audio, "ndim", 1) > 1:
            audio = audio.mean(axis=1)
        lang = language_hint if language_hint in ("ja", "zh", "ko", "en") else None
        segments_iter, _info = model.transcribe(
            audio,
            language=lang,
            word_timestamps=True,
            vad_filter=False,  # Silero VAD discards sung vocals as "non-speech"
            condition_on_previous_text=False,
        )

        segments: list[_WhisperSegment] = []
        for seg in segments_iter:
            seg_text = (seg.text or "").strip()
            seg_words: list[_WhisperWord] = []
            for w in getattr(seg, "words", None) or []:
                w_text = (getattr(w, "word", "") or "").strip()
                if not w_text:
                    continue
                w_start = max(0.0, float(getattr(w, "start", seg.start)))
                w_end = max(w_start, float(getattr(w, "end", w_start)))
                seg_words.append(_WhisperWord(text=w_text, start=w_start, end=w_end))
            if seg_text or seg_words:
                segments.append(
                    _WhisperSegment(
                        text=seg_text,
                        start=max(0.0, float(seg.start)),
                        end=max(float(seg.start), float(seg.end)),
                        words=seg_words,
                    )
                )
        return segments


def _normalize_for_match(text: str) -> str:
    return _PUNCT_WS_RE.sub("", text).lower()


def _token_alignment_weight(tok: LyricToken) -> float:
    stripped = tok.text.strip()
    if not stripped:
        return 0.0
    if _PUNCT_WS_RE.fullmatch(stripped):
        return 0.1
    if tok.ruby:
        return float(max(1, len(tok.ruby)))
    return float(max(1, len(stripped)))


def _distribute_tokens_over_span(
    tokens: list[LyricToken],
    span_start: float,
    span_end: float,
) -> list[LyricToken]:
    if not tokens:
        return []
    safe_start = max(0.0, float(span_start))
    safe_end = max(safe_start, float(span_end))
    span = safe_end - safe_start

    weights = [_token_alignment_weight(t) for t in tokens]
    total_w = sum(weights)
    if total_w <= 0.0:
        weights = [1.0] * len(tokens)
        total_w = float(len(tokens))

    out: list[LyricToken] = []
    cum = 0.0
    for idx, (tok, w) in enumerate(zip(tokens, weights)):
        t_start = safe_start if idx == 0 else safe_start + span * (cum / total_w)
        cum += w
        t_end = safe_end if idx == len(tokens) - 1 else safe_start + span * (cum / total_w)
        t_start_r = round(t_start, 3)
        t_end_r = round(max(t_start_r, t_end), 3)
        out.append(
            tok.model_copy(update={"start": t_start_r, "end": t_end_r})
        )
    return out


def _align_tokens_to_words(
    tokens: list[LyricToken],
    window_words: list[_WhisperWord],
) -> list[LyricToken]:
    if not tokens or not window_words:
        return tokens

    # Try exact/fuzzy anchor matching between canonical tokens and Whisper words
    tok_norms = [_normalize_for_match(t.text) for t in tokens]
    word_norms = [_normalize_for_match(w.text) for w in window_words]

    # Map non-empty normalized tokens/words so whitespace tokens don't confuse SequenceMatcher
    tok_indices = [i for i, norm in enumerate(tok_norms) if norm]
    word_indices = [j for j, norm in enumerate(word_norms) if norm]

    anchors: list[tuple[int, int]] = []
    if tok_indices and word_indices:
        t_seq = [tok_norms[i] for i in tok_indices]
        w_seq = [word_norms[j] for j in word_indices]
        sm = SequenceMatcher(None, t_seq, w_seq, autojunk=False)
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == "equal":
                for offset in range(i2 - i1):
                    anchors.append((tok_indices[i1 + offset], word_indices[j1 + offset]))

    span_start = window_words[0].start
    span_end = max(span_start, window_words[-1].end)

    if not anchors:
        return _distribute_tokens_over_span(tokens, span_start, span_end)

    aligned: list[Optional[LyricToken]] = [None] * len(tokens)
    for t_idx, w_idx in anchors:
        w = window_words[w_idx]
        aligned[t_idx] = tokens[t_idx].model_copy(
            update={
                "start": round(w.start, 3),
                "end": round(max(w.start, w.end), 3),
            }
        )

    # Fill gaps between anchored tokens proportionally
    cursor_t = 0
    prev_end_time = span_start
    for anchor_t_idx, anchor_w_idx in anchors:
        anchor_tok = aligned[anchor_t_idx]
        assert anchor_tok is not None
        if anchor_t_idx > cursor_t:
            gap_end = max(prev_end_time, anchor_tok.start)
            filled = _distribute_tokens_over_span(
                tokens[cursor_t:anchor_t_idx], prev_end_time, gap_end
            )
            for offset, ft in enumerate(filled):
                aligned[cursor_t + offset] = ft
        prev_end_time = max(prev_end_time, anchor_tok.end)
        cursor_t = anchor_t_idx + 1

    if cursor_t < len(tokens):
        tail_end = max(prev_end_time, span_end)
        filled = _distribute_tokens_over_span(tokens[cursor_t:], prev_end_time, tail_end)
        for offset, ft in enumerate(filled):
            aligned[cursor_t + offset] = ft

    # Enforce strict monotonic timestamps across all tokens
    result: list[LyricToken] = []
    running_t = 0.0
    for idx, tok in enumerate(aligned):
        assert tok is not None
        s = max(running_t, tok.start) if idx > 0 else tok.start
        e = max(s, tok.end)
        running_t = e
        result.append(tok.model_copy(update={"start": round(s, 3), "end": round(e, 3)}))
    return result


def _parse_verbose_json_segments(payload: dict[str, Any]) -> list[_WhisperSegment]:
    top_words_raw = payload.get("words") or []
    top_words: list[_WhisperWord] = []
    for item in top_words_raw:
        if not isinstance(item, dict):
            continue
        w_text = str(item.get("word") or "").strip()
        if not w_text:
            continue
        w_start = max(0.0, float(item.get("start", 0.0)))
        w_end = max(w_start, float(item.get("end", w_start)))
        top_words.append(_WhisperWord(text=w_text, start=w_start, end=w_end))

    segments: list[_WhisperSegment] = []
    raw_segments = payload.get("segments") or []
    for seg in raw_segments:
        if not isinstance(seg, dict):
            continue
        s_start = max(0.0, float(seg.get("start", 0.0)))
        s_end = max(s_start, float(seg.get("end", s_start)))
        s_text = str(seg.get("text") or "").strip()
        seg_words: list[_WhisperWord] = []
        if isinstance(seg.get("words"), list):
            for item in seg["words"]:
                if not isinstance(item, dict):
                    continue
                w_text = str(item.get("word") or "").strip()
                if not w_text:
                    continue
                w_start = max(0.0, float(item.get("start", s_start)))
                w_end = max(w_start, float(item.get("end", w_start)))
                seg_words.append(_WhisperWord(text=w_text, start=w_start, end=w_end))
        elif top_words:
            seg_words = [
                w
                for w in top_words
                if s_start - 0.1 <= ((w.start + w.end) * 0.5) <= s_end + 0.1
            ]

        if s_text or seg_words:
            segments.append(
                _WhisperSegment(text=s_text, start=s_start, end=s_end, words=seg_words)
            )

    if not segments and top_words:
        # Group top-level words if provider omitted segments array
        full_text = (payload.get("text") or "").strip() or " ".join(w.text for w in top_words)
        segments.append(
            _WhisperSegment(
                text=full_text,
                start=top_words[0].start,
                end=top_words[-1].end,
                words=top_words,
            )
        )
    return segments


def _estimate_global_offset(
    line_starts: list[float],
    seg_starts: list[float],
    max_shift: float = 45.0,
    tol: float = 1.3,
) -> float:
    """Language-independent offset between LRC line starts and detected vocal phrase starts.

    Returns seconds to ADD to lyric times (0.0 when not confident).
    """
    if len(line_starts) < 4 or len(seg_starts) < 4:
        return 0.0
    segs = sorted(seg_starts)

    def score(shift: float) -> int:
        hits = 0
        j = 0
        for ls in line_starts:
            t = ls + shift
            while j < len(segs) and segs[j] < t - tol:
                j += 1
            if j < len(segs) and abs(segs[j] - t) <= tol:
                hits += 1
        return hits

    base = score(0.0)
    best_shift, best_score = 0.0, base
    steps = int(max_shift / 0.25)
    for k in range(-steps, steps + 1):
        shift = k * 0.25
        s = score(shift)
        if s > best_score or (s == best_score and abs(shift) < abs(best_shift)):
            best_shift, best_score = shift, s

    min_hits = max(4, int(0.3 * min(len(line_starts), len(segs))))
    if best_score >= min_hits and best_score >= base + 3 and abs(best_shift) >= 0.5:
        return best_shift
    return 0.0


def _shift_document(doc: LyricsDocument, offset: float) -> LyricsDocument:
    def sh(v: float) -> float:
        return round(max(0.0, v + offset), 3)

    lines: list[LyricLine] = []
    for line in doc.lines:
        toks = [t.model_copy(update={"start": sh(t.start), "end": sh(t.end)}) for t in line.tokens]
        lines.append(line.model_copy(update={"start": sh(line.start), "end": sh(line.end), "tokens": toks}))
    return doc.model_copy(update={"lines": lines})


class WordTimingAligner:
    """Aligns word-level timestamps onto lyrics via Groq, OpenAI, or local faster-whisper."""

    def __init__(self, settings_manager: Any) -> None:
        self.settings_manager = settings_manager

    def _resolve_provider(self) -> tuple[str, str, str, Optional[str]]:
        settings = self.settings_manager.get_settings()
        ai = settings.ai
        provider = (ai.asr_provider or "local").strip().lower()
        api_key = (ai.asr_api_key or "").strip()
        if not api_key and ai.use_shared_key:
            api_key = (ai.shared_api_key or "").strip()
        base_url = (ai.asr_base_url or "").strip()
        proxy = (
            self.settings_manager.get_effective_proxy()
            if hasattr(self.settings_manager, "get_effective_proxy")
            else (getattr(settings, "network_proxy", "") or "").strip() or None
        )

        if provider in ("groq", "openai") and not api_key:
            logger.info("ASR provider '%s' has blank API key; falling back to local faster-whisper", provider)
            provider = "local"
        elif provider == "openai_compat" and not base_url:
            logger.info("ASR provider 'openai_compat' has blank base_url; falling back to local faster-whisper")
            provider = "local"

        return provider, api_key, base_url, proxy

    async def _transcribe_cloud(
        self,
        vocals_path: Path,
        provider: str,
        api_key: str,
        base_url: str,
        proxy: Optional[str],
        language_hint: Optional[str],
    ) -> list[_WhisperSegment]:
        if provider == "groq":
            url = "https://api.groq.com/openai/v1/audio/transcriptions"
            model = "whisper-large-v3-turbo"
        elif provider == "openai":
            url = "https://api.openai.com/v1/audio/transcriptions"
            model = "whisper-1"
        else:
            url = f"{base_url.rstrip('/')}/audio/transcriptions"
            model = "whisper-1"

        with tempfile.TemporaryDirectory(prefix="karaoke_asr_cloud_") as tmp_dir_str:
            tmp_mp3 = Path(tmp_dir_str) / "vocals_16k.mp3"
            await asyncio.to_thread(_run_ffmpeg_audio, vocals_path, tmp_mp3, "mp3")
            audio_bytes = tmp_mp3.read_bytes()

        headers: dict[str, str] = {}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"

        form_data: list[tuple[str, str]] = [
            ("model", model),
            ("response_format", "verbose_json"),
            ("timestamp_granularities[]", "word"),
            ("timestamp_granularities[]", "segment"),
        ]
        if language_hint in ("ja", "zh", "ko", "en"):
            form_data.append(("language", language_hint))

        async with httpx.AsyncClient(timeout=120.0, proxy=proxy) as client:
            resp = await client.post(
                url,
                headers=headers,
                data=form_data,
                files={"file": ("vocals_16k.mp3", audio_bytes, "audio/mpeg")},
            )
            resp.raise_for_status()
            payload = resp.json()

        return _parse_verbose_json_segments(payload)

    async def align(
        self,
        vocals_path: Path,
        existing_lyrics: Optional[LyricsDocument],
        song_id: str,
    ) -> Optional[LyricsDocument]:
        v_path = Path(vocals_path)
        if not v_path.is_file():
            return existing_lyrics

        provider, api_key, base_url, proxy = self._resolve_provider()
        lang_hint = (
            existing_lyrics.language
            if existing_lyrics is not None and existing_lyrics.language in ("ja", "zh", "ko", "en")
            else None
        )

        try:
            if provider == "local":
                segments = await asyncio.to_thread(_transcribe_local_sync, v_path, lang_hint)
            else:
                segments = await self._transcribe_cloud(
                    v_path, provider, api_key, base_url, proxy, lang_hint
                )
        except ImportError:
            logger.info("faster-whisper unavailable; keeping existing lyrics without word timing")
            return existing_lyrics
        except Exception as exc:
            logger.warning("Word timing alignment failed (%s): %s", provider, exc)
            return existing_lyrics

        if not segments:
            return existing_lyrics

        all_words: list[_WhisperWord] = [w for seg in segments for w in seg.words]

        # Case 1: Existing lyrics have synced lines -> align Whisper words onto canonical tokens
        if existing_lyrics is not None and existing_lyrics.lines:
            if not existing_lyrics.synced:
                # Unsynced existing lyrics: retain canonical text, only build synced lines if no timing
                return self._build_lyrics_from_segments(segments, song_id, provider)

            if not all_words:
                return existing_lyrics

            offset = _estimate_global_offset(
                [ln.start for ln in existing_lyrics.lines],
                [s.start for s in segments if s.text.strip() or s.words],
            )
            if offset:
                logger.info("Lyrics global offset detected for %s: %+.2fs", song_id, offset)
                existing_lyrics = _shift_document(existing_lyrics, offset)

            updated_lines: list[LyricLine] = []
            aligned_any = False
            word_cursor = 0

            for line in existing_lyrics.lines:
                win_lo = line.start - 1.5
                win_hi = line.end + 1.5

                # Advance cursor past words clearly before this line's window
                while word_cursor < len(all_words):
                    w_mid = 0.5 * (all_words[word_cursor].start + all_words[word_cursor].end)
                    if w_mid < win_lo:
                        word_cursor += 1
                    else:
                        break

                window_words: list[_WhisperWord] = []
                scan = word_cursor
                while scan < len(all_words):
                    w = all_words[scan]
                    w_mid = 0.5 * (w.start + w.end)
                    if w_mid > win_hi:
                        break
                    window_words.append(w)
                    scan += 1

                # Advance cursor past words consumed up to line.end so adjacent lines don't double-claim
                while word_cursor < scan:
                    w_mid = 0.5 * (all_words[word_cursor].start + all_words[word_cursor].end)
                    if w_mid <= line.end:
                        word_cursor += 1
                    else:
                        break

                tokens = line.tokens
                if not tokens and line.text:
                    tokens = annotate_line_tokens(
                        line.text, line.start, line.end, existing_lyrics.language
                    )

                if window_words and tokens:
                    new_tokens = _align_tokens_to_words(tokens, window_words)
                    aligned_any = True
                    new_start = round(min(line.start, new_tokens[0].start) if line.start > 0 else new_tokens[0].start, 3)
                    new_end = round(max(new_start, new_tokens[-1].end), 3)
                    updated_lines.append(
                        line.model_copy(
                            update={
                                "start": new_start,
                                "end": new_end,
                                "tokens": new_tokens,
                            }
                        )
                    )
                else:
                    updated_lines.append(line)

            return existing_lyrics.model_copy(
                update={
                    "has_word_timing": aligned_any or existing_lyrics.has_word_timing,
                    "lines": updated_lines,
                }
            )

        # Case 2: No existing lyrics or empty lines -> build brand-new synced LyricsDocument
        return self._build_lyrics_from_segments(segments, song_id, provider)

    @staticmethod
    def _build_lyrics_from_segments(
        segments: list[_WhisperSegment],
        song_id: str,
        provider: str,
    ) -> Optional[LyricsDocument]:
        non_empty = [s for s in segments if s.text.strip()]
        if not non_empty:
            return None

        combined_text = "\n".join(s.text.strip() for s in non_empty)
        lang = detect_language(combined_text)

        lines: list[LyricLine] = []
        any_words = False
        for seg in non_empty:
            text = seg.text.strip()
            s_start = round(seg.start, 3)
            s_end = round(max(s_start, seg.end), 3)
            tokens = annotate_line_tokens(text, s_start, s_end, lang)
            if seg.words and tokens:
                tokens = _align_tokens_to_words(tokens, seg.words)
                any_words = True
            lines.append(
                LyricLine(
                    start=s_start,
                    end=s_end,
                    text=text,
                    tokens=tokens,
                )
            )

        return LyricsDocument(
            song_id=song_id,
            language=lang,
            source=f"whisper:{provider}",
            synced=True,
            has_word_timing=any_words,
            lines=lines,
        )
