from __future__ import annotations

import logging
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from typing import Optional

from app.models import LyricToken

logger = logging.getLogger(__name__)

_WORD_SPACE_RE = re.compile(r"\S+\s*|\s+")
_ZH_SEGMENT_RE = re.compile(
    r"([\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]+)|([^\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]+)"
)
_PUNCT_ONLY_RE = re.compile(r"^[\s\W_]+$", re.UNICODE)


def _is_hiragana(ch: str) -> bool:
    return "\u3040" <= ch <= "\u309f"


def _is_katakana(ch: str) -> bool:
    return (
        "\u30a0" <= ch <= "\u30ff"
        or "\u31f0" <= ch <= "\u31ff"
        or "\uff65" <= ch <= "\uff9f"
    )


def _is_kana(ch: str) -> bool:
    return _is_hiragana(ch) or _is_katakana(ch)


def _is_hangul(ch: str) -> bool:
    return (
        "\uac00" <= ch <= "\ud7af"
        or "\u1100" <= ch <= "\u11ff"
        or "\u3130" <= ch <= "\u318f"
    )


def _is_cjk(ch: str) -> bool:
    return (
        "\u4e00" <= ch <= "\u9fff"
        or "\u3400" <= ch <= "\u4dbf"
        or "\uf900" <= ch <= "\ufaff"
    )


def _is_kanji_like(ch: str) -> bool:
    return _is_cjk(ch) or ch in ("\u3005", "\u3006", "\u30f6")  # 々, 〆, ヶ


def _is_latin(ch: str) -> bool:
    return ("A" <= ch <= "Z") or ("a" <= ch <= "z") or (
        "\u00c0" <= ch <= "\u00ff" and ch not in ("\u00d7", "\u00f7")
    )


def _has_kanji(text: str) -> bool:
    return any(_is_kanji_like(ch) for ch in text)


def _has_kana(text: str) -> bool:
    return any(_is_kana(ch) for ch in text)


def _kata_to_hira(text: str) -> str:
    out: list[str] = []
    for ch in text:
        code = ord(ch)
        if 0x30A1 <= code <= 0x30F6:
            out.append(chr(code - 0x60))
        else:
            out.append(ch)
    return "".join(out)


def detect_language(text: str) -> str:
    """Detect primary lyric language from Unicode character ranges."""
    if not text:
        return "en"

    kana_count = 0
    hangul_count = 0
    cjk_count = 0
    latin_count = 0

    for ch in text:
        if _is_kana(ch):
            kana_count += 1
        elif _is_hangul(ch):
            hangul_count += 1
        elif _is_cjk(ch):
            cjk_count += 1
        elif _is_latin(ch):
            latin_count += 1

    if kana_count > 0 and hangul_count > 0:
        return "mixed"
    if kana_count > 0:
        return "ja"
    if hangul_count > 0:
        return "ko"
    if cjk_count > 0:
        return "zh"
    if latin_count > 0:
        return "en"
    return "en"


@lru_cache(maxsize=1)
def _get_tagger():
    import fugashi

    return fugashi.Tagger()


@lru_cache(maxsize=1)
def _get_kakasi():
    import pykakasi

    return pykakasi.kakasi()


def _to_romaji(text: str) -> Optional[str]:
    if not text or not text.strip() or _PUNCT_ONLY_RE.match(text):
        return None
    try:
        kks = _get_kakasi()
        converted = kks.convert(text)
        roman = "".join(item.get("hepburn", "") for item in converted).strip()
        return roman or None
    except Exception:
        return None


@dataclass
class _Piece:
    text: str
    ruby: Optional[str] = None
    roman: Optional[str] = None


def _split_okurigana(surface: str, reading_hira: str) -> list[_Piece]:
    """Strip matching leading/trailing hiragana okurigana so only kanji gets ruby."""
    if not _has_kanji(surface):
        roman = _to_romaji(surface) if _has_kana(surface) else None
        return [_Piece(text=surface, ruby=None, roman=roman)]

    if not reading_hira or reading_hira == surface:
        return [_Piece(text=surface, ruby=None, roman=_to_romaji(surface))]

    prefix = ""
    suffix = ""
    core = surface
    core_reading = reading_hira

    # Strip leading kana matching the start of the reading.
    while len(core) > 1 and _is_kana(core[0]):
        lead_hira = _kata_to_hira(core[0])
        if len(core_reading) > 1 and core_reading.startswith(lead_hira) and _has_kanji(core[1:]):
            prefix += core[0]
            core = core[1:]
            core_reading = core_reading[1:]
        else:
            break

    # Strip trailing kana matching the end of the reading.
    while len(core) > 1 and _is_kana(core[-1]):
        trail_hira = _kata_to_hira(core[-1])
        if len(core_reading) > 1 and core_reading.endswith(trail_hira) and _has_kanji(core[:-1]):
            suffix = core[-1] + suffix
            core = core[:-1]
            core_reading = core_reading[:-1]
        else:
            break

    pieces: list[_Piece] = []
    if prefix:
        pieces.append(_Piece(text=prefix, ruby=None, roman=_to_romaji(prefix)))

    # Handle single-span internal kana like 女の子 (女 + の + 子) when unambiguous.
    middle_match = re.match(r"^([^\u3040-\u30ff]+)([\u3040-\u309f]+)([^\u3040-\u30ff]+)$", core)
    if middle_match and _has_kanji(middle_match.group(1)) and _has_kanji(middle_match.group(3)):
        left_k, mid_kana, right_k = middle_match.groups()
        first_idx = core_reading.find(mid_kana, 1)
        last_idx = core_reading.rfind(mid_kana, 1, len(core_reading) - 1)
        if first_idx > 0 and first_idx == last_idx and first_idx + len(mid_kana) < len(core_reading):
            left_r = core_reading[:first_idx]
            right_r = core_reading[first_idx + len(mid_kana) :]
            pieces.append(_Piece(text=left_k, ruby=left_r, roman=_to_romaji(left_r)))
            pieces.append(_Piece(text=mid_kana, ruby=None, roman=_to_romaji(mid_kana)))
            pieces.append(_Piece(text=right_k, ruby=right_r, roman=_to_romaji(right_r)))
        else:
            pieces.append(_Piece(text=core, ruby=core_reading, roman=_to_romaji(core_reading)))
    else:
        pieces.append(_Piece(text=core, ruby=core_reading, roman=_to_romaji(core_reading)))

    if suffix:
        pieces.append(_Piece(text=suffix, ruby=None, roman=_to_romaji(suffix)))

    return pieces


def _extract_unidic_reading(word, surface: str) -> str:
    """Extract hiragana reading from fugashi Unidic feature with pykakasi fallback."""
    feature = getattr(word, "feature", None)
    raw_kana: Optional[str] = None
    if feature is not None:
        raw_kana = getattr(feature, "kana", None) or getattr(feature, "pron", None)
        if raw_kana in (None, "*", ""):
            raw_kana = getattr(feature, "lForm", None)

    if raw_kana and raw_kana != "*":
        return _kata_to_hira(raw_kana)

    # Graceful fallback via pykakasi when Unidic lacks a reading.
    try:
        kks = _get_kakasi()
        hira = "".join(item.get("hira", "") for item in kks.convert(surface))
        return _kata_to_hira(hira)
    except Exception:
        return ""


def _tokenize_japanese(text: str) -> list[_Piece]:
    tagger = _get_tagger()
    pieces: list[_Piece] = []
    cursor = 0

    for word in tagger(text):
        surface = word.surface
        if not surface:
            continue

        idx = text.find(surface, cursor)
        if idx > cursor:
            gap = text[cursor:idx]
            pieces.append(_Piece(text=gap, ruby=None, roman=None))
        cursor = (idx if idx >= 0 else cursor) + len(surface)

        reading_hira = _extract_unidic_reading(word, surface)
        pieces.extend(_split_okurigana(surface, reading_hira))

    if cursor < len(text):
        pieces.append(_Piece(text=text[cursor:], ruby=None, roman=None))

    return pieces


def _tokenize_chinese(text: str) -> list[_Piece]:
    from pypinyin import Style, pinyin

    pieces: list[_Piece] = []
    for match in _ZH_SEGMENT_RE.finditer(text):
        cjk_seg, non_cjk_seg = match.groups()
        if cjk_seg:
            py_list = pinyin(cjk_seg, style=Style.TONE, heteronym=False)
            for idx, ch in enumerate(cjk_seg):
                syllable = py_list[idx][0] if idx < len(py_list) and py_list[idx] else None
                pieces.append(_Piece(text=ch, ruby=None, roman=syllable))
        elif non_cjk_seg:
            for chunk in _WORD_SPACE_RE.findall(non_cjk_seg):
                pieces.append(_Piece(text=chunk, ruby=None, roman=None))
    return pieces


def _tokenize_space_delimited(text: str) -> list[_Piece]:
    chunks = _WORD_SPACE_RE.findall(text)
    if not chunks:
        return [_Piece(text=text, ruby=None, roman=None)]
    return [_Piece(text=chunk, ruby=None, roman=None) for chunk in chunks]


def _token_weight(piece: _Piece, lang: str) -> float:
    stripped = piece.text.strip()
    if not stripped:
        return 0.0
    if _PUNCT_ONLY_RE.match(stripped):
        return 0.05
    if piece.ruby:
        return float(max(1, len(piece.ruby)))
    if lang == "ja" and _has_kanji(stripped):
        return float(len(stripped) * 2)
    return float(max(1, len(stripped)))


def annotate_line_tokens(text: str, start: float, end: float, lang: str) -> list[LyricToken]:
    """Tokenize and annotate a lyric line with furigana/pinyin and smooth timing."""
    if not text:
        return []
    text = unicodedata.normalize("NFKC", text)

    resolved_lang = lang if lang in ("ja", "zh", "ko", "en", "mixed") else detect_language(text)
    if resolved_lang == "mixed":
        resolved_lang = detect_language(text)

    if resolved_lang == "ja":
        pieces = _tokenize_japanese(text)
    elif resolved_lang == "zh":
        pieces = _tokenize_chinese(text)
    else:
        pieces = _tokenize_space_delimited(text)

    if not pieces:
        return []

    safe_start = round(float(start), 3)
    safe_end = round(max(float(end), safe_start), 3)
    span = max(0.0, safe_end - safe_start)

    weights = [_token_weight(p, resolved_lang) for p in pieces]
    total_weight = sum(weights)
    if total_weight <= 0.0:
        weights = [1.0] * len(pieces)
        total_weight = float(len(pieces))

    tokens: list[LyricToken] = []
    cum = 0.0
    for idx, (piece, weight) in enumerate(zip(pieces, weights)):
        t_start = safe_start if idx == 0 else round(safe_start + span * (cum / total_weight), 3)
        cum += weight
        t_end = safe_end if idx == len(pieces) - 1 else round(safe_start + span * (cum / total_weight), 3)
        if t_end < t_start:
            t_end = t_start
        tokens.append(
            LyricToken(
                text=piece.text,
                start=t_start,
                end=t_end,
                ruby=piece.ruby,
                roman=piece.roman,
            )
        )

    return tokens
