"""WebSocket real-time broadcast hub.

Broadcasts only meaningful state changes (shelter closure/occupancy/facility change,
new disaster warning, road closure, or recommendation eligibility change).
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket

log = logging.getLogger(__name__)

# Critical emergency events always bypass broadcast throttling
_IMMEDIATE_EVENTS = {"sos_created", "sos_acknowledged", "sos_resolved", "scenario_loaded"}


class RealtimeHub:
    def __init__(self) -> None:
        self._clients: set[WebSocket] = set()
        self._last_sent: dict[str, float] = {}

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self._clients.add(ws)
        await ws.send_json({
            "type": "connected",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "message": "Subscribed to GeoAI real-time shelter & hazard updates.",
        })

    def disconnect(self, ws: WebSocket) -> None:
        self._clients.discard(ws)

    @property
    def active_connections(self) -> int:
        return len(self._clients)

    async def broadcast(self, event_type: str, payload: dict[str, Any]) -> None:
        if not self._clients:
            return
        now_mono = time.monotonic()
        if event_type not in _IMMEDIATE_EVENTS:
            last = self._last_sent.get(event_type, 0.0)
            if now_mono - last < 0.8:
                return
            self._last_sent[event_type] = now_mono
        msg = {
            "type": event_type,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "payload": payload,
        }
        stale: list[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_json(msg)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self._clients.discard(ws)


hub = RealtimeHub()
