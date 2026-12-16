from __future__ import annotations

import json
import logging
import re
from typing import Any, Optional

import httpx

from app.lyrics.furigana import (
    _has_kanji,
    _is_kana,
    _kata_to_hira,
    _to_romaji,
)
from app.models import LyricsDocument

logger = logging.getLogger(__name__)

_DEFAULT_OPENCODE_GO_BASE_URL = "https://opencode.ai/zen/go/v1"
_DEFAULT_OPENCODE_GO_MODEL = "deepseek-v4.1-flash"
_DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
_DEFAULT_GEMINI_MODEL = "gemini-2.0-flash"

_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)


def _is_valid_kana_ruby(ruby: str) -> bool:
    if not ruby or len(ruby) > 24:
        return False
    return all(_is_kana(ch) or ch in ("ー", "・", "ゝ", "ゞ") for ch in ruby)


def _strip_json_fences(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        text = _CODE_FENCE_RE.sub("", text).strip()
    # Extract outermost JSON object if extra prose surrounds it
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        return text[start : end + 1]
    return text


def _build_compact_prompt_payload(doc: LyricsDocument, title: str, artist: str) -> tuple[str, str]:
    entries: list[dict[str, Any]] = []
    for idx, line in enumerate(doc.lines):
        kanji_tokens = [
            {"text": tok.text, "ruby": tok.ruby or ""}
            for tok in line.tokens
            if _has_kanji(tok.text)
        ]
        if kanji_tokens:
            entries.append(
                {
                    "line": idx,
                    "text": line.text,
                    "tokens": kanji_tokens,
                }
            )

    if not entries:
        return "", ""

    system_prompt = (
        "You are a Japanese song lyrics furigana specialist. "
        "Review the tokenized kanji readings for the specified song. "
        "Fix ANY kanji reading that is wrong for how the song is actually sung — including: "
        "(1) unnatural formal dictionary defaults (e.g., 私->わたし instead of わたくし, 明日->あした instead of あす), "
        "(2) context-dependent readings (e.g., 何->なに/なん, 方->ほう/かた, 行->い/ゆ, 空->そら/から, 風->かぜ/ふう), and "
        "(3) poetic, song-specific, or ateji readings (e.g., 宇宙->そら, 運命->さだめ, 本気->マジ). "
        "Keep already-correct readings unchanged. Return ONLY strict JSON with no markdown: "
        '{"corrections": [{"line": <int>, "text": "<kanji token>", "ruby": "<hiragana reading>"}]} '
        'or {"corrections": []} if all readings are already accurate.'
    )
    user_payload = json.dumps(
        {
            "title": title,
            "artist": artist,
            "lines": entries,
        },
        ensure_ascii=False,
    )
    return system_prompt, user_payload


class FuriganaPolisher:
    """Polishes poetic/ateji Japanese furigana readings using an optional LLM provider."""

    def __init__(self, settings_manager: Any) -> None:
        self.settings_manager = settings_manager

    def _resolve_provider(self) -> tuple[str, str, str, str, Optional[str]]:
        settings = self.settings_manager.get_settings()
        ai = settings.ai
        provider = (ai.llm_provider or "local").strip().lower()
        api_key = (ai.llm_api_key or "").strip()
        if not api_key and ai.use_shared_key:
            api_key = (ai.shared_api_key or "").strip()
        base_url = (ai.llm_base_url or "").strip()
        model = (ai.llm_model or "").strip()
        proxy = (
            self.settings_manager.get_effective_proxy()
            if hasattr(self.settings_manager, "get_effective_proxy")
            else (getattr(settings, "network_proxy", "") or "").strip() or None
        )
        return provider, api_key, base_url, model, proxy

    def is_configured(self) -> bool:
        provider, api_key, base_url, _model, _proxy = self._resolve_provider()
        if provider == "local":
            return False
        if provider in ("opencode_go", "openai", "gemini") and not api_key:
            return False
        if provider == "openai_compat" and not base_url:
            return False
        return True

    async def polish_with_stats(
        self,
        doc: LyricsDocument,
        title: str,
        artist: str,
        *,
        raise_on_error: bool = False,
    ) -> tuple[LyricsDocument, int]:
        if doc.language not in ("ja", "mixed") or not doc.lines:
            return doc, 0

        provider, api_key, base_url, model, proxy = self._resolve_provider()
        if provider == "local":
            return doc, 0

        if provider in ("opencode_go", "openai", "gemini") and not api_key:
            return doc, 0
        if provider == "openai_compat" and not base_url:
            return doc, 0

        system_prompt, user_payload = _build_compact_prompt_payload(doc, title, artist)
        if not user_payload:
            return doc, 0

        try:
            raw_content = await self._call_llm(
                provider=provider,
                api_key=api_key,
                base_url=base_url,
                model=model,
                proxy=proxy,
                system_prompt=system_prompt,
                user_payload=user_payload,
            )
            parsed = json.loads(_strip_json_fences(raw_content))
            return self._apply_corrections_with_count(doc, parsed)
        except Exception as exc:
            logger.warning("Furigana LLM polish failed (%s); preserving baseline readings: %s", provider, exc)
            if raise_on_error:
                raise
            return doc, 0

    async def polish(self, doc: LyricsDocument, title: str, artist: str) -> LyricsDocument:
        polished, _count = await self.polish_with_stats(doc, title, artist)
        return polished

    async def _call_llm(
        self,
        provider: str,
        api_key: str,
        base_url: str,
        model: str,
        proxy: Optional[str],
        system_prompt: str,
        user_payload: str,
    ) -> str:
        async with httpx.AsyncClient(timeout=45.0, proxy=proxy) as client:
            if provider == "gemini":
                target_model = model or _DEFAULT_GEMINI_MODEL
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{target_model}:generateContent"
                resp = await client.post(
                    url,
                    params={"key": api_key},
                    json={
                        "systemInstruction": {"parts": [{"text": system_prompt}]},
                        "contents": [{"role": "user", "parts": [{"text": user_payload}]}],
                        "generationConfig": {
                            "temperature": 0.1,
                            "responseMimeType": "application/json",
                        },
                    },
                )
                resp.raise_for_status()
                data = resp.json()
                candidates = data.get("candidates") or []
                parts = candidates[0].get("content", {}).get("parts", [])
                return str(parts[0].get("text", ""))

            if provider == "opencode_go":
                base = (base_url or _DEFAULT_OPENCODE_GO_BASE_URL).rstrip("/")
                target_model = model or _DEFAULT_OPENCODE_GO_MODEL
                headers = {
                    "Authorization": f"Bearer {api_key}",
                    "x-opencode-session": "livekaraoke-furigana",
                }
            elif provider == "openai":
                base = "https://api.openai.com/v1"
                target_model = model or _DEFAULT_OPENAI_MODEL
                headers = {"Authorization": f"Bearer {api_key}"}
            elif provider == "openai_compat":
                base = base_url.rstrip("/")
                target_model = model or _DEFAULT_OPENAI_MODEL
                headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
            else:
                raise ValueError(f"Unsupported LLM provider: {provider}")

            body: dict[str, Any] = {
                "model": target_model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_payload},
                ],
                "temperature": 0.1,
            }
            if provider in ("openai", "openai_compat"):
                body["response_format"] = {"type": "json_object"}

            resp = await client.post(
                f"{base}/chat/completions",
                headers=headers,
                json=body,
            )
            resp.raise_for_status()
            data = resp.json()
            choices = data.get("choices") or []
            return str(choices[0]["message"]["content"])

    @staticmethod
    def _apply_corrections(doc: LyricsDocument, parsed: Any) -> LyricsDocument:
        updated, _count = FuriganaPolisher._apply_corrections_with_count(doc, parsed)
        return updated

    @staticmethod
    def _apply_corrections_with_count(doc: LyricsDocument, parsed: Any) -> tuple[LyricsDocument, int]:
        if not isinstance(parsed, dict):
            return doc, 0
        corrections = parsed.get("corrections")
        if not isinstance(corrections, list) or not corrections:
            return doc, 0

        new_doc = doc.model_copy(deep=True)
        applied = 0
        for item in corrections:
            if not isinstance(item, dict):
                continue
            line_idx = item.get("line")
            tok_text = item.get("text")
            new_ruby = item.get("ruby")

            if not isinstance(line_idx, int) or isinstance(line_idx, bool):
                continue
            if line_idx < 0 or line_idx >= len(new_doc.lines):
                continue
            if not isinstance(tok_text, str) or not tok_text:
                continue
            if not isinstance(new_ruby, str) or not new_ruby.strip():
                continue

            normalized_ruby = _kata_to_hira(new_ruby.strip())
            if not _is_valid_kana_ruby(normalized_ruby):
                continue
            if normalized_ruby == tok_text:
                continue

            line = new_doc.lines[line_idx]
            for i, tok in enumerate(line.tokens):
                if tok.text == tok_text and _has_kanji(tok.text):
                    if tok.ruby != normalized_ruby:
                        applied += 1
                    line.tokens[i] = tok.model_copy(
                        update={
                            "ruby": normalized_ruby,
                            "roman": _to_romaji(normalized_ruby) or tok.roman,
                        }
                    )

        return new_doc, applied
