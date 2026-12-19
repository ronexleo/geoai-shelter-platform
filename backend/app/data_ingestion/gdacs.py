"""GDACS (Global Disaster Alert and Coordination System) live connector.

Verified endpoint:
  https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC;FL;EQ&alertlevel=Green;Orange;Red
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core.config import get_settings
from app.data_ingestion.base import BaseConnector
from app.database import db

GDACS_URL = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH"
TYPE_MAP = {"TC": "cyclone", "FL": "flood", "EQ": "earthquake", "WF": "fire", "TS": "tsunami"}
SEV_MAP = {"red": "extreme", "orange": "severe", "green": "moderate"}


def _parse_dt(val: str | None) -> datetime | None:
    if not val:
        return None
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(val[:19], fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


class GDACSConnector(BaseConnector):
    source_key = "gdacs"

    async def ingest(self) -> dict[str, Any]:
        lon_min, lat_min, lon_max, lat_max = get_settings().bbox
        # Expand region bbox slightly for cyclones approaching India
        lon_min, lat_min, lon_max, lat_max = lon_min - 10, lat_min - 10, lon_max + 10, lat_max + 10

        async with self.http_client(timeout=25.0) as client:
            resp = await client.get(
                GDACS_URL,
                params={"eventlist": "TC;FL;EQ", "alertlevel": "Green;Orange;Red"},
            )
            resp.raise_for_status()
            payload = resp.json()

        features = payload.get("features") or []
        count = 0
        for feat in features:
            geom = feat.get("geometry") or {}
            props = feat.get("properties") or {}
            coords = geom.get("coordinates")
            if geom.get("type") == "Point" and isinstance(coords, list) and len(coords) >= 2:
                lon, lat = float(coords[0]), float(coords[1])
                if not (lon_min <= lon <= lon_max and lat_min <= lat <= lat_max):
                    continue
            else:
                continue

            etype = TYPE_MAP.get(props.get("eventtype", ""), "other")
            alert_level = (props.get("alertlevel") or "green").lower()
            severity = SEV_MAP.get(alert_level, "moderate")
            event_id = f"gdacs-{props.get('eventtype')}-{props.get('eventid')}-{props.get('episodeid', 1)}"
            reported = _parse_dt(props.get("fromdate")) or datetime.now(timezone.utc)
            expires = _parse_dt(props.get("todate")) or (reported + timedelta(days=3))
            if expires < datetime.now(timezone.utc) - timedelta(days=7):
                continue

            title = props.get("name") or props.get("description") or f"GDACS {etype} alert"
            desc = props.get("htmldescription") or props.get("description")
            url_obj = props.get("url") or {}
            report_url = url_obj.get("report") if isinstance(url_obj, dict) else None

            await db.execute(
                """
                INSERT INTO disaster_events (
                    disaster_type, event_kind, severity, title, description, area_description,
                    affected_geometry, geometry_kind, source, source_event_id, source_url,
                    sender, is_official, is_simulated, reported_at, expires_at, confidence
                ) VALUES (
                    $1, 'advisory', $2, $3, $4, $5,
                    ST_SetSRID(ST_GeomFromGeoJSON($6), 4326)::geography,
                    'official_point', 'gdacs', $7, $8,
                    'GDACS (EC-JRC / UN OCHA)', FALSE, FALSE, $9, $10, 0.8
                )
                ON CONFLICT (source, source_event_id) DO UPDATE SET
                    severity = EXCLUDED.severity,
                    title = EXCLUDED.title,
                    description = EXCLUDED.description,
                    expires_at = EXCLUDED.expires_at,
                    ingested_at = now()
                """,
                etype, severity, title[:300], desc, props.get("country"),
                json.dumps(geom), event_id, report_url, reported, expires,
            )
            count += 1

        return {"records": count, "status": "ok"}
