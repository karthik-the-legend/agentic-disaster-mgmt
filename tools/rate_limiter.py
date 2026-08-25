"""
tools/rate_limiter.py — simple in-memory sliding-window rate limiter.

Each call to /process or /ingest/poll triggers several real LLM API
calls (summarizer, classifier, allocator, alert generator) against a
metered provider — an unthrottled endpoint is a real cost/quota risk,
not just an abuse vector. This is intentionally simple (in-process,
per-worker memory, no Redis) — adequate for a single-instance demo
deployment; a multi-worker production deployment would need a shared
store instead (see KNOWN_ISSUES.md).
"""

import time
from collections import defaultdict


class RateLimiter:
    def __init__(self, requests_per_minute: int):
        self.limit = requests_per_minute
        self._hits: dict[str, list[float]] = defaultdict(list)

    def allow(self, key: str, now: float | None = None) -> bool:
        """Return True and record a hit if `key` is under the limit."""
        now = now if now is not None else time.time()
        window_start = now - 60.0
        hits = self._hits[key]
        while hits and hits[0] < window_start:
            hits.pop(0)
        if len(hits) >= self.limit:
            return False
        hits.append(now)
        return True

    def remaining(self, key: str, now: float | None = None) -> int:
        now = now if now is not None else time.time()
        window_start = now - 60.0
        hits = [h for h in self._hits[key] if h >= window_start]
        return max(0, self.limit - len(hits))
