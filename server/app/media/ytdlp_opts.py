from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Optional

_ANSI_ESCAPE_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def strip_ansi(text: str) -> str:
    """Remove ANSI terminal color/formatting escape sequences."""
    return _ANSI_ESCAPE_RE.sub("", text).strip()


def apply_ytdlp_auth_and_proxy(
    opts: dict[str, Any],
    *,
    proxy: Optional[str] = None,
    cookies_browser: Optional[str] = None,
    cookies_file: Optional[str] = None,
) -> dict[str, Any]:
    """Attach optional proxy, YouTube cookie auth, and EJS solver options to yt-dlp.

    If ``cookies_file`` is configured, it takes precedence over ``cookies_browser``.
    Enables ``ejs:github`` remote components by default so YouTube JS challenges
    can be solved even when a local challenge solver package is unavailable.
    """
    opts.setdefault("remote_components", ["ejs:github"])

    clean_proxy = (proxy or "").strip()
    if clean_proxy:
        opts["proxy"] = clean_proxy

    clean_file = (cookies_file or "").strip()
    clean_browser = (cookies_browser or "").strip().lower()

    if clean_file:
        expanded = Path(clean_file).expanduser()
        if not expanded.is_file():
            raise FileNotFoundError(f"YouTube cookies file not found: {expanded}")
        opts["cookiefile"] = str(expanded)
    elif clean_browser:
        opts["cookiesfrombrowser"] = (clean_browser,)

    return opts
