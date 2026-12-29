"""Configuration, remote NCBI/Ensembl/BLAST HTTP client, and SQLite cache for GeneCode."""
from __future__ import annotations

import json
import math
import os
import re
import sqlite3
import ssl
import threading
import time
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from .schemas import ApiError

try:
    import certifi
except ImportError:
    certifi = None


def _default_data_dir() -> Path:
    raw = os.environ.get("GENECODE_DATA_DIR") or os.environ.get("PRIMER_DATA_DIR")
    if raw:
        return Path(raw).expanduser().resolve()
    xdg = os.environ.get("XDG_DATA_HOME")
    base = Path(xdg).expanduser() if xdg else Path.home() / ".local" / "share"
    return (base / "genecode").resolve()


BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = _default_data_dir()

NCBI_BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
ENSEMBL_BASE = "https://rest.ensembl.org"
BLAST_BASE = "https://blast.ncbi.nlm.nih.gov/Blast.cgi"


def build_ssl_context() -> ssl.SSLContext:
    if os.environ.get("GENECODE_SSL_VERIFY", os.environ.get("PRIMER_SSL_VERIFY", "1")) == "0":
        return ssl._create_unverified_context()
    if certifi is not None:
        return ssl.create_default_context(cafile=certifi.where())
    return ssl.create_default_context()


SSL_CONTEXT = build_ssl_context()
ACCESSION_RE = re.compile(r"^[A-Z]{1,4}_[0-9]+(?:\.[0-9]+)?$")
MAX_REQUEST_BODY_BYTES = 10 * 1024 * 1024

MAX_SEQUENCE_LENGTH = {
    "rtqpcr": 10_000,
    "sgrna": 50_000,
    "sirna": 20_000,
    "mutagenesis": 10_000,
    "cloning": 50_000,
    "default": 100_000,
}

NCBI_CACHE_TTL = 6 * 60 * 60
ENSEMBL_CACHE_TTL = 24 * 60 * 60
BLAST_CACHE_TTL = 24 * 60 * 60
PERSISTENT_CACHE_FILE = DATA_DIR / ".runtime-cache" / "api_cache.db"
HTTP_RETRY_ATTEMPTS = 3

REQUEST_MIN_GAP = {
    "ncbi": 0.34,
    "ensembl": 0.12,
    "blast": 1.0,
}

_CACHE_LOCK = threading.Lock()
_REQUEST_LOCK = threading.Lock()
_LAST_REQUEST_AT: dict[str, float] = {}
_REMOTE_DIAGNOSTICS = threading.local()

REMOTE_SERVICE_LABELS = {
    "ncbi": "NCBI",
    "ensembl": "Ensembl",
    "blast": "NCBI BLAST",
}

CLONING_COMMON_INSERT_ALIASES = {
    "GFP", "EGFP", "EYFP", "ECFP", "CFP", "YFP", "BFP", "RFP", "MCHERRY", "DSRED",
    "MNEONGREEN", "SCARLET", "LUC", "LUC2", "LUCIFERASE", "FLAG", "HA", "MYC", "V5", "HIS",
}

_DB_CONN: sqlite3.Connection | None = None


def _get_db_conn() -> sqlite3.Connection | None:
    global _DB_CONN
    if _DB_CONN is not None:
        return _DB_CONN
    try:
        PERSISTENT_CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(PERSISTENT_CACHE_FILE, check_same_thread=False)
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT, expires_at REAL)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_expires_at ON cache(expires_at)")
        conn.commit()
        _DB_CONN = conn
        return _DB_CONN
    except (OSError, sqlite3.DatabaseError):
        return None


def cache_key(namespace: str, payload: dict[str, Any]) -> str:
    return f"{namespace}:{json.dumps(payload, ensure_ascii=False, sort_keys=True)}"


def cache_fetch(key: str, allow_stale: bool = False) -> tuple[bool, Any | None, bool]:
    now = time.time()
    with _CACHE_LOCK:
        conn = _get_db_conn()
        if conn is None:
            return False, None, False
        try:
            row = conn.execute("SELECT value, expires_at FROM cache WHERE key = ?", (key,)).fetchone()
        except sqlite3.Error:
            return False, None, False
        if not row:
            return False, None, False
        value_raw, expires_at = row
        try:
            value = json.loads(value_raw)
        except Exception:
            try:
                conn.execute("DELETE FROM cache WHERE key = ?", (key,))
                conn.commit()
            except sqlite3.Error:
                pass
            return False, None, False
        if expires_at < now:
            if allow_stale:
                return True, value, True
            try:
                conn.execute("DELETE FROM cache WHERE key = ?", (key,))
                conn.commit()
            except sqlite3.Error:
                pass
            return False, None, False
        return True, value, False


def cache_get(key: str) -> Any | None:
    found, value, is_stale = cache_fetch(key)
    if not found or is_stale:
        return None
    return value


def cache_set(key: str, value: Any, ttl: int = NCBI_CACHE_TTL) -> Any:
    now = time.time()
    with _CACHE_LOCK:
        conn = _get_db_conn()
        if conn is None:
            return value
        try:
            value_raw = json.dumps(value, ensure_ascii=False)
            conn.execute(
                "INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES (?, ?, ?)",
                (key, value_raw, now + ttl),
            )
            if id(value) % 10 == 0:
                conn.execute("DELETE FROM cache WHERE expires_at < ?", (now,))
            conn.commit()
        except Exception:
            pass
    return value


def wait_for_request_slot(service: str) -> None:
    delay = REQUEST_MIN_GAP.get(service, 0)
    if delay <= 0:
        return
    with _REQUEST_LOCK:
        now = time.time()
        wait_time = max(0.0, delay - (now - _LAST_REQUEST_AT.get(service, 0.0)))
        if wait_time > 0:
            time.sleep(wait_time)
        _LAST_REQUEST_AT[service] = time.time()


def retryable_http_status(code: int) -> bool:
    return code in {408, 425, 429, 500, 502, 503, 504}


def retry_delay_seconds(service: str, attempt: int, retry_after: float | None = None) -> float:
    base = 0.6 if service == "ensembl" else 1.0 if service == "ncbi" else 1.8
    suggested = base * (attempt + 1)
    if retry_after is not None and retry_after > 0:
        suggested = max(suggested, retry_after)
    return min(12.0, suggested)


def parse_retry_after_seconds(raw_value: str | None) -> float | None:
    if raw_value in (None, ""):
        return None
    try:
        return max(0.0, float(str(raw_value).strip()))
    except (TypeError, ValueError):
        return None


def begin_remote_diagnostics() -> None:
    _REMOTE_DIAGNOSTICS.state = {"services": {}}


def clear_remote_diagnostics() -> None:
    if hasattr(_REMOTE_DIAGNOSTICS, "state"):
        delattr(_REMOTE_DIAGNOSTICS, "state")


def remote_diagnostics_state() -> dict[str, Any] | None:
    return getattr(_REMOTE_DIAGNOSTICS, "state", None)


def remote_diagnostics_service(service: str) -> dict[str, Any] | None:
    state = remote_diagnostics_state()
    if state is None:
        return None
    services = state.setdefault("services", {})
    return services.setdefault(
        service,
        {
            "fresh_cache_hits": 0,
            "stale_cache_hits": 0,
            "retries": 0,
            "rate_limit_hits": 0,
            "retry_after_sec": 0.0,
            "last_error": "",
            "last_status": None,
        },
    )


def record_remote_cache_hit(service: str, *, stale: bool = False) -> None:
    stats = remote_diagnostics_service(service)
    if stats:
        stats["stale_cache_hits" if stale else "fresh_cache_hits"] += 1


def record_remote_retry(service: str, *, status_code: int | None = None, retry_after_sec: float | None = None) -> None:
    stats = remote_diagnostics_service(service)
    if not stats:
        return
    stats["retries"] += 1
    if status_code == 429:
        stats["rate_limit_hits"] += 1
    if status_code is not None:
        stats["last_status"] = status_code
    if retry_after_sec and retry_after_sec > stats["retry_after_sec"]:
        stats["retry_after_sec"] = retry_after_sec


def record_remote_error(service: str, message: str, *, status_code: int | None = None, rate_limited: bool = False) -> None:
    stats = remote_diagnostics_service(service)
    if not stats:
        return
    stats["last_error"] = message
    if status_code is not None:
        stats["last_status"] = status_code
    if rate_limited:
        stats["rate_limit_hits"] += 1


def summarize_remote_diagnostics() -> dict[str, Any] | None:
    state = remote_diagnostics_state()
    services = state.get("services") if isinstance(state, dict) else None
    if not services:
        return None
    summary: dict[str, dict[str, Any]] = {}
    messages: list[str] = []
    used_stale_cache = False
    for service, raw in services.items():
        label = REMOTE_SERVICE_LABELS.get(service, service.upper())
        item = {
            "label": label,
            "freshCacheHits": int(raw.get("fresh_cache_hits") or 0),
            "staleCacheHits": int(raw.get("stale_cache_hits") or 0),
            "retries": int(raw.get("retries") or 0),
            "rateLimitHits": int(raw.get("rate_limit_hits") or 0),
            "retryAfterSec": round(float(raw.get("retry_after_sec") or 0), 2),
            "lastStatus": raw.get("last_status"),
            "lastError": raw.get("last_error") or "",
        }
        summary[service] = item
        if item["staleCacheHits"] > 0:
            used_stale_cache = True
            messages.append(f"{label} fell back to cached data due to transient upstream issues.")
        elif item["rateLimitHits"] > 0 and item["retries"] > 0:
            wait_hint = f" (waited ~{math.ceil(item['retryAfterSec'])}s)" if item["retryAfterSec"] >= 1 else ""
            messages.append(f"{label} hit rate limits and succeeded after retry{wait_hint}.")
        elif item["retries"] > 0:
            messages.append(f"{label} succeeded after {item['retries']} automatic retries.")
    return {"services": summary, "usedStaleCache": used_stale_cache, "messages": messages}


def merge_remote_diagnostics(body: dict[str, Any], diagnostics: dict[str, Any] | None) -> dict[str, Any]:
    if not diagnostics or not diagnostics.get("services"):
        return body
    meta = body.setdefault("meta", {})
    meta["remoteDiagnostics"] = diagnostics
    messages = diagnostics.get("messages") or []
    if messages:
        existing = body.get("messages")
        if isinstance(existing, list):
            for message in messages:
                if message not in existing:
                    existing.append(message)
        elif isinstance(existing, str) and existing.strip():
            body["messages"] = [existing, *[m for m in messages if m != existing]]
        elif existing in (None, ""):
            body["messages"] = list(messages)
    return body


def remote_text_request(
    url: str,
    *,
    headers: dict[str, str],
    timeout: int,
    service: str,
    rate_limit_message: str,
    http_error_label: str,
    connection_message: str,
) -> str:
    if os.environ.get("GENECODE_ALLOW_REMOTE") != "1":
        raise ApiError("External database access is disabled. Enable --allow-remote explicitly.")
    last_http: HTTPError | None = None
    last_url_error: URLError | None = None
    for attempt in range(HTTP_RETRY_ATTEMPTS):
        wait_for_request_slot(service)
        req = Request(url, headers=headers)
        try:
            with urlopen(req, timeout=timeout, context=SSL_CONTEXT) as response:
                return response.read().decode("utf-8", "ignore")
        except HTTPError as exc:
            last_http = exc
            retry_after = parse_retry_after_seconds(exc.headers.get("Retry-After") if exc.headers else None)
            if retryable_http_status(exc.code) and attempt < HTTP_RETRY_ATTEMPTS - 1:
                record_remote_retry(service, status_code=exc.code, retry_after_sec=retry_after)
                time.sleep(retry_delay_seconds(service, attempt, retry_after))
                continue
            if exc.code == 429:
                record_remote_error(service, rate_limit_message, status_code=exc.code, rate_limited=True)
                wait_hint = f" Retry in ~{math.ceil(retry_after)}s." if retry_after and retry_after >= 1 else ""
                raise ApiError(f"{rate_limit_message}{wait_hint}") from exc
            record_remote_error(service, f"{http_error_label}: HTTP {exc.code}", status_code=exc.code)
            raise ApiError(f"{http_error_label}: HTTP {exc.code}") from exc
        except URLError as exc:
            last_url_error = exc
            if attempt < HTTP_RETRY_ATTEMPTS - 1:
                record_remote_retry(service)
                time.sleep(retry_delay_seconds(service, attempt))
                continue
            record_remote_error(service, connection_message)
            raise ApiError(connection_message) from exc
    if last_http:
        raise ApiError(f"{http_error_label}: HTTP {last_http.code}") from last_http
    if last_url_error:
        raise ApiError(connection_message) from last_url_error
    raise ApiError(connection_message)
