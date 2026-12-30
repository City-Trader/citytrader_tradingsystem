"""HMAC-SHA256 authentication & nonce replay-protection helpers for the read-only MT5 bridge."""

from __future__ import annotations

import hashlib
import hmac
import threading
import time
from typing import Dict


MAX_TIMESTAMP_SKEW_SEC = 60
MAX_REPLAY_CACHE_SIZE = 10000


class ReplayGuard:
    """Bounded thread-safe TTL cache preventing reuse of signed nonces within the skew window."""

    def __init__(self, ttl_sec: int = MAX_TIMESTAMP_SKEW_SEC * 2, max_entries: int = MAX_REPLAY_CACHE_SIZE) -> None:
        self._ttl_sec = ttl_sec
        self._max_entries = max_entries
        self._seen: Dict[str, float] = {}
        self._lock = threading.Lock()

    def check_and_record(self, nonce: str, now_sec: float | None = None) -> bool:
        """Return True if nonce is fresh and newly recorded; False if replayed."""
        now = float(now_sec if now_sec is not None else time.time())
        with self._lock:
            expired = [k for k, exp in self._seen.items() if exp <= now]
            for k in expired:
                del self._seen[k]
            if nonce in self._seen:
                return False
            if len(self._seen) >= self._max_entries:
                oldest = min(self._seen.items(), key=lambda kv: kv[1])[0]
                del self._seen[oldest]
            self._seen[nonce] = now + self._ttl_sec
            return True


def compute_signature(
    secret: str,
    method: str,
    path: str,
    timestamp_sec: str,
    nonce: str = "",
) -> str:
    """Compute canonical HMAC-SHA256 hex digest matching NestJS MT5BridgeMarketDataProvider."""
    canonical = (
        f"{timestamp_sec}:{nonce}:{method.upper()}:{path}"
        if nonce
        else f"{timestamp_sec}:{method.upper()}:{path}"
    )
    return hmac.new(secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_signature(
    secret: str,
    method: str,
    path: str,
    timestamp_sec: str | None,
    signature: str | None,
    nonce: str | None = None,
    replay_guard: ReplayGuard | None = None,
    now_sec: float | None = None,
    max_skew_sec: int = MAX_TIMESTAMP_SKEW_SEC,
) -> tuple[bool, str]:
    """Verify HMAC signature, timestamp freshness, and optional nonce replay protection."""
    if not secret or len(secret) < 16:
        return False, "Bridge HMAC secret is not properly configured."
    if not timestamp_sec or not signature:
        return False, "Missing X-Bridge-Timestamp or X-Bridge-Signature."
    try:
        ts = int(timestamp_sec)
    except ValueError:
        return False, "Invalid X-Bridge-Timestamp format."

    current = int(now_sec if now_sec is not None else time.time())
    if abs(current - ts) > max_skew_sec:
        return False, "Bridge request timestamp outside allowed skew window."

    clean_nonce = (nonce or "").strip()
    expected = compute_signature(secret, method, path, timestamp_sec, clean_nonce)
    if not hmac.compare_digest(expected, signature.strip().lower()):
        return False, "Invalid bridge HMAC signature."

    if replay_guard is not None and clean_nonce:
        if not replay_guard.check_and_record(clean_nonce, now_sec=current):
            return False, "Replayed bridge request nonce rejected."

    return True, "ok"
