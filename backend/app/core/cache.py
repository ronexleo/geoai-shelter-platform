"""Lightweight bounded in-memory TTL cache for read-heavy geospatial endpoints.

Keyed by rounded grid cells (~2 km) so repeated map pans and multi-user bursts in the same
region return in <50ms without hitting PostGIS or external APIs repeatedly. Automatically
invalidated whenever any shelter, disaster event, or road condition changes.
"""
from __future__ import annotations

import time
from collections import OrderedDict
from typing import Any


class GeoTTLCache:
    def __init__(self, max_entries: int = 128) -> None:
        self._max = max_entries
        self._store: OrderedDict[str, tuple[float, Any]] = OrderedDict()

    def get(self, key: str) -> Any | None:
        item = self._store.get(key)
        if item is None:
            return None
        expires_at, val = item
        if time.monotonic() > expires_at:
            self._store.pop(key, None)
            return None
        self._store.move_to_end(key)
        return val

    def set(self, key: str, value: Any, ttl_seconds: float = 60.0) -> None:
        self._store[key] = (time.monotonic() + ttl_seconds, value)
        self._store.move_to_end(key)
        while len(self._store) > self._max:
            self._store.popitem(last=False)

    def invalidate_prefix(self, prefix: str | None = None) -> None:
        if prefix is None:
            self._store.clear()
            return
        for k in [k for k in self._store if k.startswith(prefix)]:
            self._store.pop(k, None)


geo_cache = GeoTTLCache(max_entries=160)


def grid_key(prefix: str, lat: float | None, lon: float | None, extra: str = "") -> str:
    """Quantize coordinates to ~2 km grid cells (0.02 deg) for high cache hit rate."""
    if lat is None or lon is None:
        return f"{prefix}:global:{extra}"
    qlat = round(lat / 0.02) * 0.02
    qlon = round(lon / 0.02) * 0.02
    return f"{prefix}:{qlat:.2f}:{qlon:.2f}:{extra}"
