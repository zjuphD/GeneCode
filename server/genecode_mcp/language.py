"""Desktop UI language, separate from user documents, shared data and credentials."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

from .schemas import ApiError


def _path() -> Path:
    return Path.home() / ".local" / "share" / "genecode" / "ui-language"


def system_language() -> str | None:
    """Only pass the supported language to the iframe. None delegates to its host."""
    locale = ""
    try:
        if sys.platform == "darwin":
            import plistlib

            path = Path.home() / "Library/Preferences/.GlobalPreferences.plist"
            with path.open("rb") as prefs:
                locale = plistlib.load(prefs).get("AppleLanguages", [])[0]
        elif sys.platform == "win32":
            import ctypes
            import locale as locales

            locale = locales.windows_locale.get(ctypes.windll.kernel32.GetUserDefaultUILanguage(), "")
        else:
            locale = (os.getenv("LANGUAGE") or os.getenv("LC_ALL") or
                      os.getenv("LC_MESSAGES") or os.getenv("LANG") or "").split(":")[0]
    except (OSError, ValueError, TypeError, AttributeError, IndexError):
        return None
    if not isinstance(locale, str):
        return None
    tag = locale.lower().split(".")[0].split("@")[0].replace("_", "-").split("-")[0]
    if tag in {"zh", "cmn", "yue"}:
        return "zh"
    return "en" if tag.isalpha() and len(tag) in (2, 3) else None


def language_settings(preference: str | None = None) -> dict:
    allowed = ("system", "zh", "en")
    path = _path()
    if preference is None:
        try:
            with path.open(encoding="ascii") as f:
                preference = f.read(16).strip()
        except (OSError, UnicodeError):
            preference = None
        if preference not in allowed:
            preference = "system"
    elif preference not in allowed:
        raise ApiError("Choose system, zh or en.")
    else:
        tmp = None
        try:
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False, encoding="ascii") as f:
                tmp = Path(f.name)
                f.write(preference + "\n")
            os.replace(tmp, path)
        except OSError as exc:
            if tmp is not None:
                tmp.unlink(missing_ok=True)
            raise ApiError("Could not save the language preference.") from exc
    return {"ok": True, "preference": preference, "system": system_language()}


def localize_html(html: str) -> str:
    """Avoid a flash on first paint. The app also refreshes cached host resources by RPC."""
    data = language_settings()
    tag = (f'<meta name="genecode-language" content="{data["preference"]}" '
           f'data-system="{data["system"] or ""}">')
    return html.replace("<head>", "<head>" + tag, 1)
