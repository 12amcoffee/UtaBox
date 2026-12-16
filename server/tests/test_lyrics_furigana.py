from __future__ import annotations

from typing import Any

import httpx
import pytest

from app.lyrics.fetcher import LyricsService
from app.lyrics.furigana import annotate_line_tokens, detect_language
from app.lyrics.parser import parse_lrc


def test_lrc_standard_parsing_and_metadata_stripping() -> None:
    lrc = """
    [ti:夜に駆ける]
    [ar:YOASOBI]
    [al:THE BOOK]
    [offset:500]
    [00:10.50]沈むように溶けてゆくように
    [00:15.50]二人だけの空が広がる夜に
    [00:20.00]
    """
    parsed = parse_lrc(lrc, duration_sec=260.0)
    assert parsed.synced is True
    assert parsed.has_word_timing is False
    assert parsed.metadata["ti"] == "夜に駆ける"
    assert parsed.metadata["ar"] == "YOASOBI"
    assert len(parsed.lines) == 2

    # offset:500 shifts timestamps earlier by 0.5s
    assert parsed.lines[0].start == pytest.approx(10.0)
    assert parsed.lines[0].end == pytest.approx(15.0)
    assert parsed.lines[0].text == "沈むように溶けてゆくように"

    assert parsed.lines[1].start == pytest.approx(15.0)
    # Blank [00:20.00] end-marker sets sensible end time minus offset
    assert parsed.lines[1].end == pytest.approx(19.5)


def test_lrc_enhanced_word_tags_and_duration_end() -> None:
    lrc = (
        "[00:01.00]<00:01.00>Hello <00:01.50>karaoke <00:02.20>world<00:03.00>\n"
        "[00:05.00]Final line\n"
    )
    parsed = parse_lrc(lrc, duration_sec=10.0)
    assert parsed.synced is True
    assert parsed.has_word_timing is True
    assert len(parsed.lines) == 2

    line0 = parsed.lines[0]
    assert line0.text == "Hello karaoke world"
    assert line0.start == pytest.approx(1.0)
    assert line0.end == pytest.approx(3.0)
    assert line0.words is not None
    assert [w.text for w in line0.words] == ["Hello ", "karaoke ", "world"]
    assert line0.words[0].start == pytest.approx(1.0)
    assert line0.words[0].end == pytest.approx(1.5)
    assert line0.words[1].start == pytest.approx(1.5)
    assert line0.words[1].end == pytest.approx(2.2)
    assert line0.words[2].start == pytest.approx(2.2)
    assert line0.words[2].end == pytest.approx(3.0)

    line1 = parsed.lines[1]
    assert line1.start == pytest.approx(5.0)
    assert line1.end == pytest.approx(10.0)


def test_detect_language() -> None:
    assert detect_language("沈むように溶けてゆくように") == "ja"
    assert detect_language("カタカナのテスト") == "ja"
    assert detect_language("月亮代表我的心") == "zh"
    assert detect_language("사랑을 했다 우리가 만나") == "ko"
    assert detect_language("Bohemian Rhapsody") == "en"
    assert detect_language("東京の夜와 서울") == "mixed"


def test_real_fugashi_japanese_furigana_okurigana_stripping() -> None:
    line = "沈むように溶けてゆくように"
    tokens = annotate_line_tokens(line, 10.0, 15.0, "ja")

    assert len(tokens) > 0
    assert "".join(t.text for t in tokens) == line

    by_text = {t.text: t for t in tokens}
    assert "沈" in by_text
    assert by_text["沈"].ruby == "しず"
    assert by_text["沈"].roman is not None and len(by_text["沈"].roman) > 0

    assert "溶" in by_text
    assert by_text["溶"].ruby == "と"
    assert by_text["溶"].roman is not None and len(by_text["溶"].roman) > 0

    # Okurigana & pure kana tokens must have ruby=None and roman populated
    assert "む" in by_text
    assert by_text["む"].ruby is None
    assert by_text["む"].roman == "mu"

    kana_tokens = [t for t in tokens if t.text not in ("沈", "溶")]
    assert len(kana_tokens) >= 3
    for tok in kana_tokens:
        assert tok.ruby is None
        assert tok.roman is not None and len(tok.roman) > 0

    # Timing must be monotonic and span [10.0, 15.0]
    assert tokens[0].start == pytest.approx(10.0)
    assert tokens[-1].end == pytest.approx(15.0)
    for prev, curr in zip(tokens, tokens[1:]):
        assert prev.start <= prev.end <= curr.start <= curr.end

    # Internal kana splitting (e.g. 女の子)
    girl_tokens = annotate_line_tokens("女の子", 0.0, 3.0, "ja")
    assert [(t.text, t.ruby) for t in girl_tokens] == [
        ("女", "おんな"),
        ("の", None),
        ("子", "こ"),
    ]


def test_chinese_pypinyin_and_en_ko_tokenization() -> None:
    zh_tokens = annotate_line_tokens("月亮代表我的心", 0.0, 4.0, "zh")
    assert "".join(t.text for t in zh_tokens) == "月亮代表我的心"
    assert len(zh_tokens) == 7
    for tok in zh_tokens:
        assert tok.ruby is None
        assert tok.roman is not None and len(tok.roman) > 0
    # Tone-marked pinyin check (non-ASCII tone vowel present)
    assert any(ord(ch) > 127 for tok in zh_tokens for ch in (tok.roman or ""))

    en_tokens = annotate_line_tokens("Never gonna give you up", 0.0, 5.0, "en")
    assert "".join(t.text for t in en_tokens) == "Never gonna give you up"
    assert len(en_tokens) == 5
    assert all(t.ruby is None for t in en_tokens)
    assert en_tokens[0].start == pytest.approx(0.0)
    assert en_tokens[-1].end == pytest.approx(5.0)

    ko_tokens = annotate_line_tokens("사랑을 했다", 1.0, 3.0, "ko")
    assert "".join(t.text for t in ko_tokens) == "사랑을 했다"
    assert len(ko_tokens) == 2
    assert all(t.ruby is None for t in ko_tokens)


class _MockResponse:
    def __init__(self, status_code: int, payload: Any) -> None:
        self.status_code = status_code
        self._payload = payload

    def json(self) -> Any:
        return self._payload


async def test_lyrics_service_fetch_synced_plain_and_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeAsyncClient:
        responses: dict[str, _MockResponse] = {}

        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "FakeAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            pass

        async def get(self, url: str, params: dict[str, Any] | None = None) -> _MockResponse:
            if url.endswith("/get"):
                return self.responses.get("get", _MockResponse(404, {}))
            return self.responses.get("search", _MockResponse(200, []))

    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)
    svc = LyricsService()

    # 1. Synced LRC response
    FakeAsyncClient.responses = {
        "get": _MockResponse(
            200,
            {
                "syncedLyrics": "[00:01.00]沈むように溶けてゆくように\n[00:05.00]夜に駆ける",
                "plainLyrics": "plain",
            },
        )
    }
    doc = await svc.fetch_and_annotate("yt:yoasobi", "YOASOBI「夜に駆ける」【Official MV】", "")
    assert doc.song_id == "yt:yoasobi"
    assert doc.synced is True
    assert doc.language == "ja"
    assert doc.source == "lrclib"
    assert len(doc.lines) == 2
    assert any(t.text == "沈" and t.ruby == "しず" for t in doc.lines[0].tokens)

    # 2. Plain lyrics fallback when /get returns 404 and /search has plainLyrics only
    FakeAsyncClient.responses = {
        "get": _MockResponse(404, {}),
        "search": _MockResponse(
            200,
            [
                {
                    "trackName": "Test Song",
                    "artistName": "Test Artist",
                    "plainLyrics": "First line\nSecond line",
                }
            ],
        ),
    }
    plain_doc = await svc.fetch_and_annotate("song:plain", "Test Song", "Test Artist", duration_sec=8.0)
    assert plain_doc.synced is False
    assert plain_doc.source == "lrclib_plain"
    assert plain_doc.language == "en"
    assert len(plain_doc.lines) == 2
    assert plain_doc.lines[0].start == pytest.approx(0.0)
    assert plain_doc.lines[1].end == pytest.approx(8.0)

    # 3. Clean empty document when nothing found
    FakeAsyncClient.responses = {
        "get": _MockResponse(404, {}),
        "search": _MockResponse(200, []),
    }
    empty_doc = await svc.fetch_and_annotate("song:missing", "Unknown Track", "Nobody")
    assert empty_doc.synced is False
    assert empty_doc.source == "none"
    assert empty_doc.lines == []


async def test_lyrics_service_prefers_native_script_over_romaji_or_english(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.lyrics.fetcher import _pick_best_search_match

    candidates = [
        {
            "trackName": "怪獣の花唄",
            "artistName": "Vaundy",
            "duration": 225,
            "syncedLyrics": "[00:05.00]Omoide shite kimi no uta",
        },
        {
            "trackName": "怪獣の花唄",
            "artistName": "Vaundy",
            "duration": 227,
            "syncedLyrics": "[00:05.00]思い出すのは君の歌",
        },
    ]
    best = _pick_best_search_match(candidates, "怪獣の花唄", "Vaundy", 225.0, prefer_native=True)
    assert best is not None
    assert "思い出すのは君の歌" in best["syncedLyrics"]

    class FakeAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "FakeAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def get(self, url: str, params: Any = None) -> _MockResponse:
            if url.endswith("/get"):
                # /api/get returns an English translation first
                return _MockResponse(
                    200,
                    {
                        "trackName": "満ちてゆく",
                        "artistName": "Fujii Kaze",
                        "duration": 310,
                        "syncedLyrics": "[00:10.00]Overflowing into the light",
                    },
                )
            if url.endswith("/search"):
                return _MockResponse(
                    200,
                    [
                        {
                            "trackName": "満ちてゆく",
                            "artistName": "Fujii Kaze",
                            "duration": 310,
                            "syncedLyrics": "[00:10.00]Overflowing into the light",
                        },
                        {
                            "trackName": "満ちてゆく",
                            "artistName": "藤井 風",
                            "duration": 312,
                            "syncedLyrics": "[00:10.00]走り出した午後も重ね合う日々も",
                        },
                    ],
                )
            return _MockResponse(404, {})

    async def _no_native_lookup(*args: Any, **kwargs: Any):
        return None

    monkeypatch.setattr("app.lyrics.fetcher.lookup_native_title", _no_native_lookup)
    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)

    svc = LyricsService()
    doc = await svc.fetch_and_annotate(
        "yt:ptiK8U4WlSc", "藤井 風 - 満ちてゆく Official Video", "Fujii Kaze", duration_sec=310.0
    )
    assert doc.language == "ja"
    assert doc.synced is True
    assert doc.lines[0].text == "走り出した午後も重ね合う日々も"

