"""NDMA SACHET Common Alerting Protocol (CAP 1.2) live connector.

Verified live feed:
  - Index: https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml
  - CAP XML: https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier=<id>
  - Official Polygon XML: https://sachet.ndma.gov.in/cap_public_website/FetchPolygonXMLFile?identifier=<id>

Aggregates official Indian warnings from IMD regional centres, CWC, INCOIS, and SDMAs.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from typing import Any

from shapely.geometry import Polygon, mapping

from app.data_ingestion.base import BaseConnector
from app.database import db

log = logging.getLogger(__name__)
CAP_NS = {"cap": "urn:oasis:names:tc:emergency:cap:1.2"}
RSS_URL = "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml"
CAP_URL = "https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier={ident}"


def _map_disaster_type(event_text: str) -> str:
    t = (event_text or "").lower()
    if "cyclone" in t or "storm surge" in t or "depression" in t:
        return "cyclone"
    if "flood" in t or "inundation" in t:
        return "flood"
    if "earthquake" in t or "tremor" in t:
        return "earthquake"
    if "tsunami" in t:
        return "tsunami"
    if "fire" in t:
        return "fire"
    if "landslide" in t or "mudslide" in t:
        return "landslide"
    if "avalanche" in t:
        return "avalanche"
    if "heavy rain" in t or "rainfall" in t or "rain" in t:
        return "heavy_rain"
    if "thunderstorm" in t or "lightning" in t or "squall" in t:
        return "thunderstorm"
    if "heat" in t:
        return "heatwave"
    if "cold" in t:
        return "cold_wave"
    if "fog" in t:
        return "fog"
    if "evacuat" in t:
        return "evacuation_order"
    return "other"


def _map_severity(sev: str) -> str:
    s = (sev or "").strip().lower()
    return s if s in ("extreme", "severe", "moderate", "minor") else "unknown"


def _parse_iso(val: str | None) -> datetime | None:
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(val.strip())
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _parse_cap_polygon(poly_str: str) -> dict[str, Any] | None:
    """CAP polygon format is space-separated 'lat,lon' pairs; convert to GeoJSON [lon, lat] and simplify."""
    pts: list[tuple[float, float]] = []
    for token in poly_str.strip().split():
        parts = token.split(",")
        if len(parts) != 2:
            continue
        try:
            lat, lon = float(parts[0]), float(parts[1])
            if -90 <= lat <= 90 and -180 <= lon <= 180:
                pts.append((lon, lat))
        except ValueError:
            continue
    if len(pts) < 4:
        return None
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    try:
        geom = Polygon(pts)
        if not geom.is_valid:
            geom = geom.buffer(0)
        if geom.is_empty:
            return None
        # Simplify high-vertex official district polygons (~0.005 deg ≈ 500m) for fast PostGIS & map rendering.
        geom = geom.simplify(0.005, preserve_topology=True)
        return mapping(geom)
    except Exception:
        return None


class NDMASachetConnector(BaseConnector):
    source_key = "ndma_sachet_cap"

    async def ingest(self, max_alerts: int = 25) -> dict[str, Any]:
        async with self.http_client(timeout=30.0) as client:
            resp = await client.get(RSS_URL)
            resp.raise_for_status()
            ids = list(dict.fromkeys(re.findall(r"FetchXMLFile\?identifier=(\d+)", resp.text)))[:max_alerts]
            if not ids:
                return {"records": 0, "status": "ok", "note": "No active CAP identifiers in SACHET feed"}

            sem = asyncio.Semaphore(5)

            async def fetch_one(ident: str) -> dict[str, Any] | None:
                async with sem:
                    try:
                        r = await client.get(CAP_URL.format(ident=ident))
                        if r.status_code != 200:
                            return None
                        root = ET.fromstring(r.content)
                    except Exception:
                        return None

                    alert_id = root.findtext("cap:identifier", default=f"sachet-{ident}", namespaces=CAP_NS)
                    sender = root.findtext("cap:sender", default="NDMA-SACHET", namespaces=CAP_NS)
                    sent = _parse_iso(root.findtext("cap:sent", namespaces=CAP_NS)) or datetime.now(timezone.utc)

                    infos = root.findall("cap:info", namespaces=CAP_NS)
                    info = next(
                        (i for i in infos if (i.findtext("cap:language", default="", namespaces=CAP_NS) or "").lower().startswith("en")),
                        infos[0] if infos else None,
                    )
                    if info is None:
                        return None

                    event_name = info.findtext("cap:event", default="Weather Alert", namespaces=CAP_NS)
                    severity = _map_severity(info.findtext("cap:severity", default="", namespaces=CAP_NS))
                    headline = info.findtext("cap:headline", default=event_name, namespaces=CAP_NS) or event_name
                    description = info.findtext("cap:description", default="", namespaces=CAP_NS) or ""
                    instruction = info.findtext("cap:instruction", default="", namespaces=CAP_NS) or ""
                    expires = _parse_iso(info.findtext("cap:expires", namespaces=CAP_NS)) or (sent + timedelta(hours=24))
                    area_desc = info.findtext("cap:area/cap:areaDesc", default="", namespaces=CAP_NS)

                    # Extract inline polygon or fetch official Polygon URL
                    geojson: dict[str, Any] | None = None
                    inline_poly = info.findtext("cap:area/cap:polygon", default="", namespaces=CAP_NS)
                    if inline_poly.strip():
                        geojson = _parse_cap_polygon(inline_poly)
                    if geojson is None:
                        poly_url = None
                        for param in info.findall("cap:parameter", namespaces=CAP_NS):
                            if param.findtext("cap:valueName", default="", namespaces=CAP_NS) == "Polygon URL":
                                poly_url = param.findtext("cap:value", default="", namespaces=CAP_NS)
                                break
                        if poly_url:
                            try:
                                pr = await client.get(poly_url)
                                if pr.status_code == 200:
                                    proot = ET.fromstring(pr.content)
                                    ptxt = proot.findtext(".//polygon") or ""
                                    if ptxt.strip():
                                        geojson = _parse_cap_polygon(ptxt)
                            except Exception:
                                pass

                    full_desc = " ".join(x for x in [description.strip(), instruction.strip()] if x) or None
                    return {
                        "source_event_id": alert_id,
                        "disaster_type": _map_disaster_type(f"{event_name} {headline}"),
                        "severity": severity,
                        "title": headline[:300],
                        "description": full_desc,
                        "area_description": area_desc or None,
                        "geojson": geojson,
                        "sender": sender,
                        "source_url": CAP_URL.format(ident=ident),
                        "reported_at": sent,
                        "expires_at": expires,
                    }

            parsed = [x for x in await asyncio.gather(*(fetch_one(i) for i in ids)) if x is not None]

        count = 0
        for item in parsed:
            geom_json = json.dumps(item["geojson"]) if item["geojson"] else None
            geom_kind = "official_polygon" if geom_json else "none"
            await db.execute(
                """
                INSERT INTO disaster_events (
                    disaster_type, event_kind, severity, title, description, area_description,
                    affected_geometry, geometry_kind, source, source_event_id, source_url,
                    sender, is_official, is_simulated, reported_at, expires_at, confidence
                ) VALUES (
                    $1, 'warning', $2, $3, $4, $5,
                    CASE WHEN $6::text IS NOT NULL THEN ST_SetSRID(ST_GeomFromGeoJSON($6), 4326)::geography ELSE NULL END,
                    $7, 'ndma_sachet_cap', $8, $9, $10, TRUE, FALSE, $11, $12, 0.95
                )
                ON CONFLICT (source, source_event_id) DO UPDATE SET
                    severity = EXCLUDED.severity,
                    title = EXCLUDED.title,
                    description = EXCLUDED.description,
                    area_description = EXCLUDED.area_description,
                    affected_geometry = COALESCE(EXCLUDED.affected_geometry, disaster_events.affected_geometry),
                    geometry_kind = CASE WHEN EXCLUDED.affected_geometry IS NOT NULL THEN EXCLUDED.geometry_kind ELSE disaster_events.geometry_kind END,
                    expires_at = EXCLUDED.expires_at,
                    ingested_at = now()
                """,
                item["disaster_type"], item["severity"], item["title"], item["description"], item["area_description"],
                geom_json, geom_kind, item["source_event_id"], item["source_url"],
                item["sender"], item["reported_at"], item["expires_at"],
            )
            count += 1

        return {"records": count, "status": "ok"}
