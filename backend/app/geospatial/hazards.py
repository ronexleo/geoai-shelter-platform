"""PostGIS spatial hazard queries for shelters and calculated routes."""
from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from typing import Any

from app.core.cache import geo_cache
from app.core.config import get_settings
from app.database import db
from app.schemas.api import RouteHazardHit


async def get_feed_freshness() -> tuple[bool, float | None]:
    """Return (any_hazard_feed_available, age_minutes_of_most_recent_success) — cached 60s."""
    cached = geo_cache.get("feed_freshness")
    if cached is not None:
        return cached
    row = await db.fetchrow(
        """
        SELECT
            bool_or(status IN ('ok', 'degraded')) AS any_ok,
            MAX(last_success_at) AS latest_ok
        FROM data_sources
        WHERE source_key IN ('ndma_sachet_cap', 'gdacs', 'usgs_earthquakes')
        """
    )
    if not row or not row["latest_ok"]:
        res = (False, None)
    else:
        age_min = max(0.0, (datetime.now(timezone.utc) - row["latest_ok"]).total_seconds() / 60.0)
        res = (bool(row["any_ok"]), round(age_min, 1))
    geo_cache.set("feed_freshness", res, ttl_seconds=60.0)
    return res


async def get_shelter_hazard_context(shelter_id: int) -> dict[str, Any]:
    """Fetch active disaster events intersecting or near a shelter, plus nearby road closures and flood model ratio (parallel)."""
    intersecting, nearby, roads, indicator, (feed_ok, feed_age) = await asyncio.gather(
        db.fetch(
            """
            SELECT e.event_id, e.disaster_type, e.event_kind, e.severity, e.title,
                   e.source, e.is_official, e.is_simulated, e.reported_at, e.expires_at
            FROM disaster_events e
            JOIN shelters s ON s.shelter_id = $1
            WHERE e.affected_geometry IS NOT NULL
              AND (e.expires_at IS NULL OR e.expires_at > now())
              AND ST_Intersects(e.affected_geometry, s.geom)
            ORDER BY e.is_official DESC, e.reported_at DESC
            """,
            shelter_id,
        ),
        db.fetch(
            """
            SELECT e.event_id, e.disaster_type, e.event_kind, e.severity, e.title,
                   e.source, e.is_official, e.is_simulated, e.reported_at, e.expires_at,
                   ST_Distance(e.affected_geometry, s.geom) AS distance_m
            FROM disaster_events e
            JOIN shelters s ON s.shelter_id = $1
            WHERE e.affected_geometry IS NOT NULL
              AND (e.expires_at IS NULL OR e.expires_at > now())
              AND NOT ST_Intersects(e.affected_geometry, s.geom)
              AND ST_DWithin(e.affected_geometry, s.geom, 25000)
            ORDER BY distance_m ASC
            LIMIT 10
            """,
            shelter_id,
        ),
        db.fetch(
            """
            SELECT r.road_id, r.road_name, r.accessibility_status, r.hazard_type,
                   r.description, r.source, r.is_official, r.is_simulated, r.last_updated,
                   ST_Distance(r.geometry, s.geom) AS distance_m
            FROM road_conditions r
            JOIN shelters s ON s.shelter_id = $1
            WHERE (r.expires_at IS NULL OR r.expires_at > now())
              AND r.accessibility_status <> 'open'
              AND ST_DWithin(r.geometry, s.geom, 500)
            ORDER BY distance_m ASC
            """,
            shelter_id,
        ),
        db.fetchrow(
            """
            SELECT value, details, fetched_at
            FROM model_indicators
            WHERE shelter_id = $1 AND indicator = 'river_discharge_ratio'
            """,
            shelter_id,
        ),
        get_feed_freshness(),
    )
    return {
        "intersecting_events": [dict(r) for r in intersecting],
        "nearby_events": [dict(r) for r in nearby],
        "nearby_road_closures": [dict(r) for r in roads],
        "river_discharge_ratio": float(indicator["value"]) if indicator and indicator["value"] is not None else None,
        "river_discharge_details": indicator["details"] if indicator else None,
        "hazard_feed_available": feed_ok,
        "hazard_feed_age_minutes": feed_age,
    }


async def get_shelters_hazard_context_batch(shelter_ids: list[int]) -> dict[int, dict[str, Any]]:
    """Batch-fetch spatial hazard context for many shelters in 1 parallel wave (5x faster on serverless)."""
    if not shelter_ids:
        return {}

    intersecting, nearby, roads, indicators, (feed_ok, feed_age) = await asyncio.gather(
        db.fetch(
            """
            SELECT s.shelter_id, e.event_id, e.disaster_type, e.event_kind, e.severity, e.title,
                   e.source, e.is_official, e.is_simulated, e.reported_at, e.expires_at
            FROM shelters s
            JOIN disaster_events e
              ON e.affected_geometry IS NOT NULL
             AND (e.expires_at IS NULL OR e.expires_at > now())
             AND ST_Intersects(e.affected_geometry, s.geom)
            WHERE s.shelter_id = ANY($1::int[])
            ORDER BY s.shelter_id, e.is_official DESC, e.reported_at DESC
            """,
            shelter_ids,
        ),
        db.fetch(
            """
            SELECT s.shelter_id, e.event_id, e.disaster_type, e.event_kind, e.severity, e.title,
                   e.source, e.is_official, e.is_simulated, e.reported_at, e.expires_at,
                   ST_Distance(e.affected_geometry, s.geom) AS distance_m
            FROM shelters s
            JOIN disaster_events e
              ON e.affected_geometry IS NOT NULL
             AND (e.expires_at IS NULL OR e.expires_at > now())
             AND NOT ST_Intersects(e.affected_geometry, s.geom)
             AND ST_DWithin(e.affected_geometry, s.geom, 25000)
            WHERE s.shelter_id = ANY($1::int[])
            ORDER BY s.shelter_id, distance_m ASC
            """,
            shelter_ids,
        ),
        db.fetch(
            """
            SELECT s.shelter_id, r.road_id, r.road_name, r.accessibility_status, r.hazard_type,
                   r.description, r.source, r.is_official, r.is_simulated, r.last_updated,
                   ST_Distance(r.geometry, s.geom) AS distance_m
            FROM shelters s
            JOIN road_conditions r
              ON (r.expires_at IS NULL OR r.expires_at > now())
             AND r.accessibility_status <> 'open'
             AND ST_DWithin(r.geometry, s.geom, 500)
            WHERE s.shelter_id = ANY($1::int[])
            ORDER BY s.shelter_id, distance_m ASC
            """,
            shelter_ids,
        ),
        db.fetch(
            """
            SELECT shelter_id, value, details, fetched_at
            FROM model_indicators
            WHERE shelter_id = ANY($1::int[]) AND indicator = 'river_discharge_ratio'
            """,
            shelter_ids,
        ),
        get_feed_freshness(),
    )

    out: dict[int, dict[str, Any]] = {
        sid: {
            "intersecting_events": [],
            "nearby_events": [],
            "nearby_road_closures": [],
            "river_discharge_ratio": None,
            "river_discharge_details": None,
            "hazard_feed_available": feed_ok,
            "hazard_feed_age_minutes": feed_age,
        }
        for sid in shelter_ids
    }

    for r in intersecting:
        d = dict(r)
        sid = d.pop("shelter_id")
        if sid in out:
            out[sid]["intersecting_events"].append(d)

    for r in nearby:
        d = dict(r)
        sid = d.pop("shelter_id")
        if sid in out and len(out[sid]["nearby_events"]) < 10:
            out[sid]["nearby_events"].append(d)

    for r in roads:
        d = dict(r)
        sid = d.pop("shelter_id")
        if sid in out:
            out[sid]["nearby_road_closures"].append(d)

    for r in indicators:
        sid = r["shelter_id"]
        if sid in out:
            out[sid]["river_discharge_ratio"] = float(r["value"]) if r["value"] is not None else None
            out[sid]["river_discharge_details"] = r["details"]

    return out


async def check_route_hazards(route_geojson: dict[str, Any]) -> list[RouteHazardHit]:
    """Intersect a GeoJSON LineString route against active road closures and disaster hazard polygons in PostGIS (parallel)."""
    geom_str = json.dumps(route_geojson)
    buf_m = get_settings().road_closure_buffer_m
    hits: list[RouteHazardHit] = []

    road_rows, ev_rows = await asyncio.gather(
        db.fetch(
            """
            SELECT road_id, road_name, accessibility_status, hazard_type, source, is_official, is_simulated
            FROM road_conditions
            WHERE (expires_at IS NULL OR expires_at > now())
              AND accessibility_status <> 'open'
              AND ST_DWithin(geometry, ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography, $2)
            """,
            geom_str,
            buf_m,
        ),
        db.fetch(
            """
            SELECT event_id, disaster_type, event_kind, severity, title, source, is_official, is_simulated
            FROM disaster_events
            WHERE affected_geometry IS NOT NULL
              AND (expires_at IS NULL OR expires_at > now())
              AND disaster_type IN ('flood', 'cyclone', 'fire', 'tsunami', 'landslide', 'evacuation_order')
              AND ST_Intersects(affected_geometry, ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography)
            """,
            geom_str,
        ),
    )
    for r in road_rows:
        sev = "extreme" if r["accessibility_status"] in ("closed", "impassable") else "moderate"
        hits.append(RouteHazardHit(
            kind="road_closure",
            id=r["road_id"],
            title=f"{r['road_name'] or 'Road segment'} ({r['hazard_type']} — {r['accessibility_status']})",
            severity=sev,
            accessibility_status=r["accessibility_status"],
            source=r["source"],
            is_official=bool(r["is_official"]),
            is_simulated=bool(r["is_simulated"]),
        ))

    for e in ev_rows:
        hits.append(RouteHazardHit(
            kind="disaster_event",
            id=e["event_id"],
            title=e["title"],
            severity=e["severity"],
            source=e["source"],
            is_official=bool(e["is_official"]),
            is_simulated=bool(e["is_simulated"]),
        ))

    return hits
