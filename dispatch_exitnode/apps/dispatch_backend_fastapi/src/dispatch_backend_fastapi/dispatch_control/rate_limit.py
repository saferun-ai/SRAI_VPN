from __future__ import annotations

import time
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from threading import Lock


@dataclass(frozen=True)
class LimitRule:
    window_ms: int
    max_hits: int


@dataclass(frozen=True)
class LimitHit:
    bucket: str
    retry_after_ms: int


class MemorySlidingWindowLimiter:
    def __init__(self) -> None:
        self._buckets: dict[str, list[int]] = defaultdict(list)
        self._last_seen: dict[str, int] = {}
        self._lock = Lock()

    def consume(self, bucket: str, rule: LimitRule, now_ms: int | None = None) -> LimitHit | None:
        if rule.max_hits <= 0:
            return None
        now = now_ms if now_ms is not None else int(time.time() * 1000)
        floor = now - rule.window_ms
        with self._lock:
            hits = [hit for hit in self._buckets.get(bucket, []) if hit > floor]
            if len(hits) >= rule.max_hits:
                self._buckets[bucket] = hits
                self._last_seen[bucket] = now
                return LimitHit(
                    bucket=bucket,
                    retry_after_ms=max(1, hits[0] + rule.window_ms - now),
                )
            hits.append(now)
            self._buckets[bucket] = hits
            self._last_seen[bucket] = now
        return None

    def sweep(self, max_window_ms: int, now_ms: int | None = None) -> int:
        now = now_ms if now_ms is not None else int(time.time() * 1000)
        stale_before = now - max_window_ms
        removed = 0
        with self._lock:
            for bucket in list(self._buckets):
                hits = [hit for hit in self._buckets[bucket] if hit > stale_before]
                last_seen = self._last_seen.get(bucket, 0)
                if not hits and last_seen <= stale_before:
                    self._buckets.pop(bucket, None)
                    self._last_seen.pop(bucket, None)
                    removed += 1
                    continue
                self._buckets[bucket] = hits
        return removed


def retry_after_seconds(retry_after_ms: int) -> int:
    return max(1, (retry_after_ms + 999) // 1000)


def first_hit(hits: Iterable[LimitHit | None]) -> LimitHit | None:
    for hit in hits:
        if hit is not None:
            return hit
    return None
