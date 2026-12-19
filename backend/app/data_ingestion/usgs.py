"""USGS Real-Time Earthquake GeoJSON feed connector."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core.config import get_settings
from app.data_ingestion.base import BaseConnector
from app.database import db

USGS_URL = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson"


def _mag_to_severity(mag: float | None) -> str:
    if mag is None:
        return "unknown"
    if mag >= 7.0:
        return "extreme"
    if mag >= 6.0:
        return "severe"
    if mag >= 4.5:
        return "moderate"
    return "minor"


class USGSEarthquakeConnector(BaseConnector):
    source_key = "usgs_earthquakes"

    async def ingest(self) -> dict[str, Any]:
        lon_min, lat_min, lon_max, lat_max = get_settings().bbox
        async with self.http_client(timeout=20.0) as client:
            resp = await client.get(USGS_URL)
            resp.raise_for_status()
            data = resp.json()

        count = 0
        for feat in data.get("features") or []:
            geom = feat.get("geometry") or {}
            coords = geom.get("coordinates") or []
            if len(coords) < 2:
                continue
            lon, lat = float(coords[0]), float(coords[1])
            if not (lon_min <= lon <= lon_max and lat_min <= lat <= lat_max):
                continue

            props = feat.get("properties") or {}
            mag = props.get("mag")
            ts_ms = props.get("time")
            reported = (
                datetime.fromtimestamp(ts_ms / 1000, tz=timezone.utc)
                if ts_ms else datetime.now(timezone.utc)
            )
            expires = reported + timedelta(hours=24)
            pt_geojson = json.dumps({"type": "Point", "coordinates": [lon, lat]})
            title = props.get("title") or f"M {mag} Earthquake"

            await db.execute(
                """
                INSERT INTO disaster_events (
                    disaster_type, event_kind, severity, title, description, area_description,
                    affected_geometry, geometry_kind, magnitude, source, source_event_id,
                    source_url, sender, is_official, is_simulated, reported_at, expires_at, confidence
                ) VALUES (
                    'earthquake', 'observation', $1, $2, $3, $4,
                    ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)::geography,
                    'official_point', $6, 'usgs_earthquakes', $7,
                    $8, 'USGS Earthquake Hazards Program', FALSE, FALSE, $9, $10, 0.95
                )
                ON CONFLICT (source, source_event_id) DO UPDATE SET
                    severity = EXCLUDED.severity,
                    magnitude = EXCLUDED.magnitude,
                    title = EXCLUDED.title,
                    ingested_at = now()
                """,
                _mag_to_severity(mag),
                title[:300],
                f"Magnitude {mag} earthquake at depth {coords[2] if len(coords) > 2 else 'unknown'} km. "
                "Epicentre observation only; shaking extent is not an official hazard boundary.",
                props.get("place"),
                pt_geojson,
                float(mag) if mag is not None else None,
                str(feat.get("id")),
                props.get("url"),
                reported,
                expires,
            )
            count += 1

        return {"records": count, "status": "ok"}
