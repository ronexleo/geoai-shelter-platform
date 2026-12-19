"""Hazard-aware routing service (OSRM + PostGIS hazard intersection checks + Real OSM road names).

IMPORTANT:
- Standard OSRM does NOT know whether a road is flooded or closed.
- We request alternatives from OSRM and intersect every candidate LineString against
  PostGIS road_conditions and active disaster_events.
- If a primary route hits a confirmed road closure or extreme hazard polygon, we
  automatically prefer a non-blocked alternative when available.
- We enrich missing OSRM step names using OSRM ref/destinations/rotary metadata plus
  fast cached OpenStreetMap (Photon) reverse lookup — and never label roads "unnamed road".
- We NEVER label an ordinary calculated route as a "verified safe evacuation route".
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

import httpx

from app.core.cache import geo_cache
from app.core.config import get_settings
from app.database import db
from app.geospatial.hazards import check_route_hazards
from app.schemas.api import RouteCandidate, RouteResponse

log = logging.getLogger(__name__)


def _classify_route(hits) -> tuple[str, str]:
    blocked = any(
        (h.kind == "road_closure" and h.accessibility_status in ("closed", "impassable"))
        or (h.kind == "disaster_event" and h.severity == "extreme")
        for h in hits
    )
    if blocked:
        return "blocked_by_hazard", "Blocked / Unsafe — intersects confirmed road closure or extreme hazard"
    if hits:
        return "caution_hazards_nearby", "Caution — passes through reported hazard or restricted road (unverified)"
    return (
        "unverified_clear_of_known_hazards",
        "Unverified road route — no known closures recorded along this path",
    )


def _extract_osrm_road_name(st: dict[str, Any]) -> str:
    """Extract the clearest real road name from OSRM step fields (name, ref, rotary, destinations)."""
    raw_name = (st.get("name") or "").strip()
    ref = (st.get("ref") or "").strip()
    rotary = (st.get("rotary_name") or "").strip()
    dest = (st.get("destinations") or "").strip()

    if raw_name and raw_name.lower() != "unnamed road":
        if ref and ref.lower() not in raw_name.lower():
            return f"{raw_name} ({ref})"
        return raw_name
    if ref:
        return ref
    if rotary:
        return rotary
    if dest:
        first_dest = dest.split(",")[0].split(";")[0].strip()
        if first_dest:
            return f"toward {first_dest}"
    return ""


def _format_step_instruction(mtype: str, mod: str, road: str, shelter_name: str) -> str:
    """Build clean, natural Google Maps-style navigation instructions (never 'unnamed road')."""
    mt = (mtype or "").lower().replace("_", " ").strip()
    md = (mod or "").lower().replace("_", " ").strip()
    rd = (road or "").strip()
    if rd.lower() in ("unnamed", "unnamed road"):
        rd = ""

    if mt == "arrive":
        return f"Arrive at {shelter_name}"
    if mt == "depart":
        direction = md or "forward"
        if rd.startswith("toward "):
            return f"Head {direction} {rd}"
        return f"Head {direction} on {rd}" if rd else f"Head {direction} on the road"
    if mt in ("roundabout", "rotary", "exit roundabout", "exit rotary"):
        if rd.startswith("toward "):
            return f"Take the roundabout {rd}"
        return f"Take the roundabout onto {rd}" if rd else "Continue through the roundabout"
    if mt in ("fork", "off ramp", "on ramp"):
        direction = md or "straight"
        if rd.startswith("toward "):
            return f"Keep {direction} {rd}"
        return f"Keep {direction} onto {rd}" if rd else f"Keep {direction} on the road"
    if mt == "merge":
        direction = f" {md}" if md else ""
        if rd.startswith("toward "):
            return f"Merge{direction} {rd}"
        return f"Merge{direction} onto {rd}" if rd else f"Merge{direction} onto the road"
    if mt in ("new name", "continue"):
        if rd.startswith("toward "):
            return f"Continue {rd}"
        return f"Continue on {rd}" if rd else "Continue straight on the road"
    if mt in ("turn", "end of road"):
        if md == "uturn":
            return f"Make a U-turn onto {rd}" if rd and not rd.startswith("toward ") else "Make a U-turn"
        direction = md or "ahead"
        if rd.startswith("toward "):
            return f"Turn {direction} {rd}"
        return f"Turn {direction} onto {rd}" if rd else f"Turn {direction} onto the road"

    verb = mt.capitalize() if mt else "Continue"
    if md:
        verb = f"{verb} {md}"
    if rd.startswith("toward "):
        return f"{verb} {rd}"
    return f"{verb} onto {rd}" if rd else f"{verb} on the road"


async def _reverse_lookup_road_name(client: httpx.AsyncClient, lat: float, lon: float) -> str:
    """Fast cached OpenStreetMap (Photon) reverse lookup for real street/road names."""
    ck = f"roadrev:{lat:.4f}:{lon:.4f}"
    cached = geo_cache.get(ck)
    if cached is not None:
        return str(cached)

    resolved = ""
    try:
        r = await client.get(
            "https://photon.komoot.io/reverse",
            params={"lat": f"{lat:.5f}", "lon": f"{lon:.5f}", "limit": 4},
        )
        if r.status_code == 200:
            for feat in r.json().get("features") or []:
                props = feat.get("properties") or {}
                street = (props.get("street") or "").strip()
                if street and street.lower() != "unnamed road":
                    resolved = street
                    break
                if props.get("osm_key") == "highway":
                    nm = (props.get("name") or "").strip()
                    if nm and nm.lower() != "unnamed road":
                        resolved = nm
                        break
            if not resolved:
                # Fall back to locality/district road label if exact street missing
                for feat in r.json().get("features") or []:
                    props = feat.get("properties") or {}
                    dist = (props.get("district") or props.get("locality") or "").strip()
                    if dist:
                        resolved = f"{dist} Road"
                        break
    except Exception:
        resolved = ""

    geo_cache.set(ck, resolved, ttl_seconds=86400.0)
    return resolved


async def _enrich_unnamed_steps(steps: list[dict[str, Any]], shelter_name: str, user_agent: str) -> None:
    """Resolve real OSM road names in parallel for up to 6 key unnamed route steps (<2.2s budget)."""
    targets: list[tuple[int, float, float]] = []
    for idx, st in enumerate(steps):
        if st.get("maneuver_type") == "arrive":
            continue
        if st.get("_has_real_name"):
            continue
        loc = st.get("location")
        if not loc or len(loc) != 2:
            continue
        if float(st.get("distance_m") or 0) < 30 and idx > 0:
            continue
        targets.append((idx, float(loc[1]), float(loc[0])))
        if len(targets) >= 6:
            break

    if not targets:
        return

    try:
        async with httpx.AsyncClient(headers={"User-Agent": user_agent}, timeout=0.9) as client:
            results = await asyncio.wait_for(
                asyncio.gather(*(_reverse_lookup_road_name(client, lat, lon) for _, lat, lon in targets)),
                timeout=1.0,
            )
        for (idx, _, _), real_name in zip(targets, results):
            if real_name:
                st = steps[idx]
                st["road_name"] = real_name
                st["instruction"] = _format_step_instruction(
                    st.get("maneuver_type", ""),
                    st.get("modifier", ""),
                    real_name,
                    shelter_name,
                )
    except Exception:
        pass


async def _parse_osrm_route(rt: dict[str, Any], idx: int, shelter_name: str) -> RouteCandidate:
    geom = rt.get("geometry") or {}
    hits = await check_route_hazards(geom) if geom.get("type") == "LineString" else []
    rstatus, label = _classify_route(hits)
    steps: list[dict[str, Any]] = []
    for leg in rt.get("legs") or []:
        for st in leg.get("steps") or []:
            maneuver = st.get("maneuver") or {}
            mtype = maneuver.get("type", "")
            mod = maneuver.get("modifier", "")
            road = _extract_osrm_road_name(st)
            instr = _format_step_instruction(mtype, mod, road, shelter_name)
            steps.append({
                "instruction": " ".join(instr.split()),
                "maneuver_type": mtype,
                "modifier": mod,
                "road_name": road if road and not road.startswith("toward ") else (road[7:].strip() if road.startswith("toward ") else "Road"),
                "_has_real_name": bool(road),
                "location": maneuver.get("location"),
                "distance_m": round(float(st.get("distance", 0.0)), 1),
                "duration_s": round(float(st.get("duration", 0.0)), 1),
            })
    return RouteCandidate(
        route_index=idx,
        distance_m=round(float(rt.get("distance", 0.0)), 1),
        duration_s=round(float(rt.get("duration", 0.0)), 1),
        geometry=geom,
        steps=steps,
        route_status=rstatus,
        status_label=label,
        hazard_intersections=hits,
        is_selected=False,
    )


async def _compute_closure_detours(
    *,
    base_url: str,
    osrm_profile: str,
    origin_lat: float,
    origin_lon: float,
    dest_lat: float,
    dest_lon: float,
    blocked_hits: list[Any],
    shelter_name: str,
    start_idx: int,
    user_agent: str,
) -> list[RouteCandidate]:
    """When all direct OSRM routes cross a closed road, compute perpendicular detour waypoints to route around it."""
    road_ids = [
        int(h.entity_id)
        for h in blocked_hits
        if getattr(h, "kind", None) == "road_closure"
        and getattr(h, "accessibility_status", None) in ("closed", "impassable")
        and getattr(h, "entity_id", None) is not None
    ]
    if not road_ids:
        return []

    try:
        row = await db.fetchrow(
            """
            SELECT ST_Y(ST_Centroid(geometry::geometry)) AS clat,
                   ST_X(ST_Centroid(geometry::geometry)) AS clon
            FROM road_conditions
            WHERE road_id = $1
            """,
            road_ids[0],
        )
    except Exception:
        row = None
    if not row or row["clat"] is None or row["clon"] is None:
        return []

    clat, clon = float(row["clat"]), float(row["clon"])
    # Perpendicular vector to origin->destination
    dlat = dest_lat - origin_lat
    dlon = dest_lon - origin_lon
    norm = (dlat ** 2 + dlon ** 2) ** 0.5 or 1.0
    plat, plon = -dlon / norm, dlat / norm

    waypoints = [
        (clat + plat * 0.0055, clon + plon * 0.0055),
        (clat - plat * 0.0055, clon - plon * 0.0055),
        (clat + plat * 0.0095, clon + plon * 0.0095),
        (clat - plat * 0.0095, clon - plon * 0.0095),
    ]

    async def _fetch_detour(client: httpx.AsyncClient, wlat: float, wlon: float) -> dict[str, Any] | None:
        coords = f"{origin_lon:.6f},{origin_lat:.6f};{wlon:.6f},{wlat:.6f};{dest_lon:.6f},{dest_lat:.6f}"
        url = f"{base_url.rstrip('/')}/route/v1/{osrm_profile}/{coords}"
        try:
            r = await client.get(url, params={"steps": "true", "geometries": "geojson", "overview": "full"})
            if r.status_code == 200:
                p = r.json()
                if p.get("code") == "Ok" and p.get("routes"):
                    return p["routes"][0]
        except Exception:
            pass
        return None

    detours: list[RouteCandidate] = []
    try:
        async with httpx.AsyncClient(headers={"User-Agent": user_agent}, timeout=4.0) as client:
            raws = await asyncio.wait_for(
                asyncio.gather(*(_fetch_detour(client, wl, wn) for wl, wn in waypoints)),
                timeout=4.5,
            )
        next_idx = start_idx
        for rt in raws:
            if not rt:
                continue
            cand = await _parse_osrm_route(rt, next_idx, shelter_name)
            next_idx += 1
            detours.append(cand)
    except Exception:
        pass
    return detours


async def calculate_shelter_route(
    *,
    shelter_id: int,
    shelter_name: str,
    origin_lat: float,
    origin_lon: float,
    dest_lat: float,
    dest_lon: float,
    profile: str = "driving",
) -> RouteResponse:
    # Fast 5-minute route cache (~150 m origin grid) — invalidated immediately on any road closure or disaster update
    route_ck = f"route:{shelter_id}:{profile}:{round(origin_lat, 3):.3f}:{round(origin_lon, 3):.3f}"
    cached_route = geo_cache.get(route_ck)
    if cached_route is not None:
        return cached_route

    s = get_settings()
    base_url = s.osrm_foot_url if profile == "foot" else s.osrm_driving_url
    osrm_profile = "foot" if profile == "foot" else "driving"
    coords = f"{origin_lon:.6f},{origin_lat:.6f};{dest_lon:.6f},{dest_lat:.6f}"
    url = f"{base_url.rstrip('/')}/route/v1/{osrm_profile}/{coords}"

    warnings: list[str] = []
    raw_routes: list[dict[str, Any]] = []

    try:
        async with httpx.AsyncClient(headers={"User-Agent": s.http_user_agent}, timeout=s.routing_timeout_seconds) as client:
            r = await client.get(
                url,
                params={
                    "alternatives": "true",
                    "steps": "true",
                    "geometries": "geojson",
                    "overview": "full",
                },
            )
            r.raise_for_status()
            payload = r.json()
            if payload.get("code") == "Ok":
                raw_routes = payload.get("routes") or []
            else:
                warnings.append(f"OSRM routing returned status: {payload.get('code')}")
    except Exception as exc:
        log.warning("OSRM routing failed: %s", exc)
        warnings.append(f"Routing service temporarily unavailable ({type(exc).__name__}).")

    if not raw_routes:
        return RouteResponse(
            shelter_id=shelter_id,
            shelter_name=shelter_name,
            origin={"latitude": origin_lat, "longitude": origin_lon},
            destination={"latitude": dest_lat, "longitude": dest_lon},
            profile=profile,
            routing_engine="osrm",
            route_status="unavailable",
            status_banner="No verified accessible route could be calculated. Follow official local emergency guidance.",
            warnings=warnings or ["No road route found between origin and shelter."],
            calculated_at=datetime.now(timezone.utc),
        )

    candidates: list[RouteCandidate] = []
    for idx, rt in enumerate(raw_routes):
        candidates.append(await _parse_osrm_route(rt, idx, shelter_name))

    # Prefer clear > caution > blocked, breaking ties by SHORTEST distance then shortest duration
    rank = {"unverified_clear_of_known_hazards": 0, "caution_hazards_nearby": 1, "blocked_by_hazard": 2, "unavailable": 3}
    best = min(candidates, key=lambda c: (rank[c.route_status], c.distance_m, c.duration_s))

    # If ALL standard OSRM routes cross a published road closure, actively calculate detour routes around the closed street!
    if best.route_status == "blocked_by_hazard":
        detours = await _compute_closure_detours(
            base_url=base_url,
            osrm_profile=osrm_profile,
            origin_lat=origin_lat,
            origin_lon=origin_lon,
            dest_lat=dest_lat,
            dest_lon=dest_lon,
            blocked_hits=best.hazard_intersections,
            shelter_name=shelter_name,
            start_idx=len(candidates),
            user_agent=s.http_user_agent,
        )
        if detours:
            candidates.extend(detours)
            best = min(candidates, key=lambda c: (rank[c.route_status], c.distance_m, c.duration_s))
            if best.route_status != "blocked_by_hazard":
                warnings.append(
                    "Direct street is closed — routing automatically detoured around the published road closure."
                )

    best.is_selected = True
    if best.route_status == "unverified_clear_of_known_hazards":
        best.status_label = "Shortest accessible route (unverified road conditions — no known closures)"

    # Enrich any missing step road names on the selected route via fast cached OSM reverse lookup
    await _enrich_unnamed_steps(best.steps, shelter_name, s.http_user_agent)

    # Strip internal marker key from all candidate steps before serialization
    for cand in candidates:
        for st in cand.steps:
            st.pop("_has_real_name", None)

    if best.route_index != 0 and candidates[0].route_status == "blocked_by_hazard" and not any("detoured" in w for w in warnings):
        warnings.append(
            "Shortest route intersects a confirmed road closure or extreme hazard; "
            "switched to an alternative route without known closures."
        )

    if best.route_status == "blocked_by_hazard":
        banner = (
            "WARNING: All calculated routes intersect confirmed road closures or extreme hazards. "
            "No verified accessible route exists — follow official emergency guidance immediately."
        )
        warnings.append(banner)
    elif best.route_status == "caution_hazards_nearby":
        banner = "Caution: Best available route passes through a reported hazard or restricted road. Verify locally."
    else:
        banner = "Unverified route: No known closures recorded along this path, but real-time road conditions are not guaranteed."

    resp = RouteResponse(
        shelter_id=shelter_id,
        shelter_name=shelter_name,
        origin={"latitude": origin_lat, "longitude": origin_lon},
        destination={"latitude": dest_lat, "longitude": dest_lon},
        profile=profile,
        routing_engine="osrm",
        route_status=best.route_status,
        status_banner=banner,
        selected_route=best,
        alternatives=[c for c in candidates if not c.is_selected],
        warnings=warnings,
        calculated_at=datetime.now(timezone.utc),
    )
    geo_cache.set(route_ck, resp, ttl_seconds=300.0)
    return resp
