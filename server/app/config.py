from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import httpx

from app.models import AppSettings

_API_KEY_FIELDS = ("shared_api_key", "stems_api_key", "asr_api_key", "llm_api_key")
_DEFAULT_OPENCODE_GO_BASE_URL = "https://opencode.ai/zen/go/v1"
_DEFAULT_OPENCODE_GO_MODEL = "deepseek-v4.1-flash"


def _mask_key(value: str) -> str:
    if not value:
        return ""
    if len(value) <= 8:
        return "***"
    return f"{value[:4]}***{value[-4:]}"


def _is_masked_or_placeholder(value: Any) -> bool:
    if not isinstance(value, str):
        return True
    stripped = value.strip()
    if stripped == "":
        return False
    if "***" in stripped or "••" in stripped:
        return True
    if set(stripped) <= {"*", "•"}:
        return True
    return False


class SettingsManager:
    def __init__(self, config_path: Path | str) -> None:
        self.config_path = Path(config_path)
        self._settings = self._load()

    def _load(self) -> AppSettings:
        if self.config_path.exists():
            try:
                raw = json.loads(self.config_path.read_text(encoding="utf-8"))
                return AppSettings.model_validate(raw)
            except Exception:
                pass
        return AppSettings()

    def _save(self) -> None:
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self.config_path.with_suffix(".tmp")
        tmp_path.write_text(
            self._settings.model_dump_json(indent=2),
            encoding="utf-8",
        )
        tmp_path.replace(self.config_path)

    def get_settings(self) -> AppSettings:
        return self._settings.model_copy(deep=True)

    def get_effective_proxy(self) -> str | None:
        raw = (self._settings.network_proxy or "").strip()
        return raw or None

    def get_effective_ytdlp_cookies(self) -> tuple[str | None, str | None]:
        browser = (self._settings.ytdlp_cookies_browser or "").strip().lower() or None
        cookie_file = (self._settings.ytdlp_cookies_file or "").strip() or None
        return browser, cookie_file

    def get_public_settings(self) -> dict[str, Any]:
        data = self._settings.model_dump()
        ai = data.get("ai", {})
        public_ai: dict[str, Any] = {
            "use_shared_key": bool(ai.get("use_shared_key", False)),
            "shared_api_key_masked": _mask_key(ai.get("shared_api_key", "")),
            "has_shared_key": bool(ai.get("shared_api_key")),
            "stems_provider": ai.get("stems_provider", "local"),
            "stems_api_key_masked": _mask_key(ai.get("stems_api_key", "")),
            "has_stems_key": bool(ai.get("stems_api_key")),
            "asr_provider": ai.get("asr_provider", "local"),
            "asr_api_key_masked": _mask_key(ai.get("asr_api_key", "")),
            "has_asr_key": bool(ai.get("asr_api_key")),
            "asr_base_url": ai.get("asr_base_url", ""),
            "llm_provider": ai.get("llm_provider", "local"),
            "llm_api_key_masked": _mask_key(ai.get("llm_api_key", "")),
            "has_llm_key": bool(ai.get("llm_api_key")),
            "llm_base_url": ai.get("llm_base_url", ""),
            "llm_model": ai.get("llm_model", ""),
        }
        data["ai"] = public_ai
        return data

    def update_settings(self, patch: dict[str, Any]) -> AppSettings:
        current = self._settings.model_dump()

        if "storage" in patch and isinstance(patch["storage"], dict):
            storage_patch = {
                k: v for k, v in patch["storage"].items() if v is not None
            }
            current["storage"].update(storage_patch)

        if "ai" in patch and isinstance(patch["ai"], dict):
            ai_patch = dict(patch["ai"])
            for field in _API_KEY_FIELDS:
                if field not in ai_patch:
                    continue
                val = ai_patch[field]
                if val is None or _is_masked_or_placeholder(val):
                    ai_patch.pop(field, None)
            # Strip public-only masked/indicator keys if echoed back by clients
            for k in list(ai_patch.keys()):
                if k.endswith("_masked") or k.startswith("has_"):
                    ai_patch.pop(k, None)
            current["ai"].update(ai_patch)

        for top_field in (
            "network_proxy",
            "ytdlp_cookies_browser",
            "ytdlp_cookies_file",
            "video_max_height",
            "default_mic_mode",
            "default_mic_latency_ms",
            "lyric_font",
            "ai_scoring_enabled",
            "region_mode",
            "china_show_youtube",
            "china_show_nicokara",
        ):
            if top_field in patch and patch[top_field] is not None:
                val = patch[top_field]
                if top_field == "ytdlp_cookies_browser" and isinstance(val, str):
                    current[top_field] = val.strip().lower()
                else:
                    current[top_field] = val.strip() if isinstance(val, str) else val

        self._settings = AppSettings.model_validate(current)
        self._save()
        return self.get_settings()

    def _resolve_test_key(self, api_key: str, role: str | None) -> str:
        candidate = (api_key or "").strip()
        if candidate and not _is_masked_or_placeholder(candidate):
            return candidate
        ai = self._settings.ai
        if role == "stems" and ai.stems_api_key:
            return ai.stems_api_key.strip()
        if role == "asr" and ai.asr_api_key:
            return ai.asr_api_key.strip()
        if role == "llm" and ai.llm_api_key:
            return ai.llm_api_key.strip()
        if ai.use_shared_key and ai.shared_api_key:
            return ai.shared_api_key.strip()
        return ""

    async def test_provider_key(
        self,
        provider: str,
        api_key: str,
        base_url: str | None = None,
        model: str | None = None,
        role: str | None = None,
    ) -> dict[str, Any]:
        norm = provider.strip().lower()
        if norm == "local":
            return {
                "ok": True,
                "provider": norm,
                "message": "Local provider does not require an API key.",
            }

        key = self._resolve_test_key(api_key, role)
        if not key or _is_masked_or_placeholder(key):
            return {
                "ok": False,
                "provider": norm,
                "message": "A valid API key is required.",
            }

        proxy = self.get_effective_proxy()
        try:
            async with httpx.AsyncClient(timeout=15.0, proxy=proxy) as client:
                if norm == "openai":
                    resp = await client.get(
                        "https://api.openai.com/v1/models",
                        headers={"Authorization": f"Bearer {key}"},
                    )
                elif norm == "groq":
                    resp = await client.get(
                        "https://api.groq.com/openai/v1/models",
                        headers={"Authorization": f"Bearer {key}"},
                    )
                elif norm == "replicate":
                    resp = await client.get(
                        "https://api.replicate.com/v1/account",
                        headers={"Authorization": f"Bearer {key}"},
                    )
                elif norm == "fal":
                    resp = await client.get(
                        "https://api.fal.ai/v1/models",
                        headers={"Authorization": f"Key {key}"},
                    )
                elif norm == "gemini":
                    resp = await client.get(
                        "https://generativelanguage.googleapis.com/v1beta/models",
                        params={"key": key},
                    )
                elif norm == "opencode_go":
                    raw_base = (
                        base_url
                        or self._settings.ai.llm_base_url
                        or _DEFAULT_OPENCODE_GO_BASE_URL
                    ).strip()
                    base = (raw_base or _DEFAULT_OPENCODE_GO_BASE_URL).rstrip("/")
                    headers = {
                        "Authorization": f"Bearer {key}",
                        "x-opencode-session": "utabox-key-check",
                    }
                    resp = await client.get(f"{base}/models", headers=headers)
                    if resp.status_code in (404, 405):
                        target_model = (
                            model
                            or self._settings.ai.llm_model
                            or _DEFAULT_OPENCODE_GO_MODEL
                        ).strip() or _DEFAULT_OPENCODE_GO_MODEL
                        resp = await client.post(
                            f"{base}/chat/completions",
                            headers=headers,
                            json={
                                "model": target_model,
                                "messages": [{"role": "user", "content": "hi"}],
                                "max_tokens": 1,
                            },
                        )
                elif norm == "openai_compat":
                    fallback_base = (
                        self._settings.ai.asr_base_url
                        if role == "asr"
                        else self._settings.ai.llm_base_url
                    )
                    raw_base = (base_url or fallback_base or "").strip()
                    if not raw_base:
                        return {
                            "ok": False,
                            "provider": norm,
                            "message": "Base URL is required for Custom OpenAI-compatible providers.",
                        }
                    base = raw_base.rstrip("/")
                    resp = await client.get(
                        f"{base}/models",
                        headers={"Authorization": f"Bearer {key}"},
                    )
                else:
                    return {
                        "ok": False,
                        "provider": norm,
                        "message": f"Unsupported provider: {provider}",
                    }

            if 200 <= resp.status_code < 300:
                return {
                    "ok": True,
                    "provider": norm,
                    "status_code": resp.status_code,
                    "message": "API key verified successfully.",
                }
            snippet = " ".join(resp.text.strip().split())[:140]
            detail_suffix = f" — {snippet}" if snippet else ""
            return {
                "ok": False,
                "provider": norm,
                "status_code": resp.status_code,
                "message": f"Authentication failed (HTTP {resp.status_code}){detail_suffix}.",
            }
        except httpx.HTTPError as exc:
            detail = str(exc).strip() or "connection failed or timed out"
            return {
                "ok": False,
                "provider": norm,
                "message": f"Network error verifying key ({type(exc).__name__}): {detail}",
            }
        except (ImportError, ValueError) as exc:
            return {
                "ok": False,
                "provider": norm,
                "message": f"Invalid network proxy ({type(exc).__name__}): {exc}. Try http://127.0.0.1:<port>.",
            }

    async def test_network_proxy(self, proxy_url: str | None = None) -> dict[str, Any]:
        raw = proxy_url if proxy_url is not None else self._settings.network_proxy
        proxy = (raw or "").strip() or None
        started = time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=10.0, proxy=proxy) as client:
                resp = await client.get("https://www.youtube.com/generate_204")
            latency_ms = int(round((time.monotonic() - started) * 1000))
            if 200 <= resp.status_code < 400:
                via = f"via proxy ({latency_ms} ms)" if proxy else f"directly ({latency_ms} ms)"
                return {
                    "ok": True,
                    "proxy": proxy or "direct",
                    "status_code": resp.status_code,
                    "latency_ms": latency_ms,
                    "message": f"YouTube reachable {via}.",
                }
            return {
                "ok": False,
                "proxy": proxy or "direct",
                "status_code": resp.status_code,
                "latency_ms": latency_ms,
                "message": f"YouTube check returned HTTP {resp.status_code}.",
            }
        except (httpx.HTTPError, ImportError, ValueError) as exc:
            detail = str(exc).strip() or "connection failed or timed out"
            hint = " Try http://127.0.0.1:<port>." if isinstance(exc, (ImportError, ValueError)) else ""
            return {
                "ok": False,
                "proxy": proxy or "direct",
                "message": f"Proxy check failed ({type(exc).__name__}): {detail}.{hint}",
            }
