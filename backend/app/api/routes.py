"""Public REST endpoints for shelters, scoring, recommendations, routing, hazards, and Gemini assistant."""
from __future__ import annotations

import json
import secrets
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.ai.gemini_service import compare_shelters_ai, generate_shelter_risk_report, run_emergency_assistant
from app.core.cache import geo_cache, grid_key
from app.core.config import get_settings
from app.core.security import get_optional_user
from app.data_ingestion.osm_overpass import geocode_place
from app.database import db
from app.geospatial.hazards import get_feed_freshness
from app.geospatial.region_intel import get_regional_hazard_profile
from app.realtime.hub import hub
from app.recommendation.disaster_resources import predict_member_needs
from app.recommendation.redistribution import FamilyGroupProfile, apply_redistribution_ranking
from app.recommendation.service import get_nearby_scored_shelters, get_shelter_detail, score_shelter_by_row
from app.routing.router import calculate_shelter_route
from app.schemas.api import (
    AssistantRequest,
    AssistantResponse,
    CompareSheltersRequest,
    ReservationCancelRequest,
    ReservationCreate,
    ReservationOut,
    RouteResponse,
    ShelterDetail,
    ShelterRiskReport,
    ShelterSummary,
    SOSAlertOut,
    SOSCreateRequest,
    SupplyInventoryItem,
)

router = APIRouter(prefix="/api", tags=["public"])


@router.get("/health")
async def health():
    s = get_settings()
    db_ok = False
    postgis_ver = None
    try:
        postgis_ver = await db.fetchval("SELECT postgis_lib_version()")
        db_ok = True
    except Exception:
        db_ok = False

    feed_ok, feed_age = await get_feed_freshness()
    sources = await db.fetch(
        "SELECT source_key, name, status, data_nature, reliability_tier, last_success_at, records_last_run FROM data_sources ORDER BY source_key"
    )
    return {
        "status": "ok" if db_ok else "degraded",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "database": {"connected": db_ok, "postgis_version": postgis_ver},
        "hazard_feeds": {"available": feed_ok, "latest_age_minutes": feed_age},
        "ai": {"gemini_configured": s.gemini_enabled, "model": s.gemini_model, "fallback_active": not s.gemini_enabled},
        "realtime": {"websocket_clients": hub.active_connections},
        "demo_mode": s.demo_mode,
        "sources": [dict(r) for r in sources],
    }


@router.get("/shelters/nearby", response_model=list[ShelterSummary])
async def shelters_nearby(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    radius_km: float = Query(50.0, gt=0.5, le=500.0),
    limit: int = Query(30, ge=1, le=100),
    include_demo: bool | None = Query(None),
    pet_friendly: bool | None = Query(None),
    baby_friendly: bool | None = Query(None),
    elderly_friendly: bool | None = Query(None),
):
    return await get_nearby_scored_shelters(
        lat, lon,
        radius_km=radius_km, limit=limit, include_demo=include_demo,
        pet_friendly=pet_friendly, baby_friendly=baby_friendly, elderly_friendly=elderly_friendly,
    )


@router.get("/shelters/{shelter_id}", response_model=ShelterDetail)
async def shelter_detail(
    shelter_id: int,
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
):
    detail = await get_shelter_detail(shelter_id, lat=lat, lon=lon)
    if not detail:
        raise HTTPException(status_code=404, detail="Shelter not found")
    return detail


@router.get("/shelters/{shelter_id}/route", response_model=RouteResponse)
async def shelter_route(
    shelter_id: int,
    origin_lat: float = Query(..., ge=-90, le=90),
    origin_lon: float = Query(..., ge=-180, le=180),
    profile: str = Query("driving", pattern="^(driving|foot)$"),
):
    row = await db.fetchrow(
        "SELECT shelter_id, name, latitude, longitude FROM shelters WHERE shelter_id = $1",
        shelter_id,
    )
    if not row:
        raise HTTPException(status_code=404, detail="Shelter not found")
    return await calculate_shelter_route(
        shelter_id=row["shelter_id"],
        shelter_name=row["name"],
        origin_lat=origin_lat,
        origin_lon=origin_lon,
        dest_lat=row["latitude"],
        dest_lon=row["longitude"],
        profile=profile,
    )


@router.get("/shelters/{shelter_id}/risk-report", response_model=ShelterRiskReport)
async def shelter_risk_report(
    shelter_id: int,
    origin_lat: float | None = Query(None, ge=-90, le=90),
    origin_lon: float | None = Query(None, ge=-180, le=180),
):
    detail = await get_shelter_detail(shelter_id, lat=origin_lat, lon=origin_lon)
    if not detail:
        raise HTTPException(status_code=404, detail="Shelter not found")

    route: RouteResponse | None = None
    if origin_lat is not None and origin_lon is not None:
        route = await calculate_shelter_route(
            shelter_id=detail.shelter_id,
            shelter_name=detail.name,
            origin_lat=origin_lat,
            origin_lon=origin_lon,
            dest_lat=detail.latitude,
            dest_lon=detail.longitude,
        )

    alternatives = await get_nearby_scored_shelters(
        origin_lat if origin_lat is not None else detail.latitude,
        origin_lon if origin_lon is not None else detail.longitude,
        radius_km=50.0,
        limit=10,
    )
    return await generate_shelter_risk_report(detail, alternatives, route=route)


@router.get("/recommendations")
async def recommendations(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    radius_km: float = Query(50.0, gt=0.5, le=500.0),
    profile: str = Query("driving", pattern="^(driving|foot)$"),
    include_demo: bool | None = Query(None),
    adults: int = Query(1, ge=1, le=20),
    children: int = Query(0, ge=0, le=20),
    elderly: int = Query(0, ge=0, le=20),
    disabilities: int = Query(0, ge=0, le=20),
    needs_medical: bool = Query(False),
    disaster_type: str = Query("auto", pattern="^(auto|flood|fire|cyclone|earthquake|landslide|fog)$"),
    pet_friendly: bool | None = Query(None),
    baby_friendly: bool | None = Query(None),
    elderly_friendly: bool | None = Query(None),
):
    # Never block /api/recommendations on slow external feed ingestion; feeds are served directly from PostGIS
    # and refreshed via Admin or /api/admin/ingestion/run.
    shelters = await get_nearby_scored_shelters(
        lat, lon,
        radius_km=radius_km, limit=25, include_demo=include_demo,
        pet_friendly=pet_friendly, baby_friendly=baby_friendly, elderly_friendly=elderly_friendly,
    )
    group = FamilyGroupProfile(
        adults=adults,
        children=children,
        elderly=elderly,
        disabilities=disabilities,
        needs_medical=needs_medical,
    )
    recommended, redistribution_note, fit_map = apply_redistribution_ranking(
        shelters, group, disaster_type=disaster_type
    )
    for sh in shelters:
        sh.group_fit = fit_map.get(sh.shelter_id)
    disaster_needs = predict_member_needs(
        disaster_type=disaster_type,
        adults=adults,
        children=children,
        elderly=elderly,
        disabilities=disabilities,
        needs_medical=needs_medical,
    )

    route: RouteResponse | None = None
    if recommended is not None:
        route = await calculate_shelter_route(
            shelter_id=recommended.shelter_id,
            shelter_name=recommended.name,
            origin_lat=lat,
            origin_lon=lon,
            dest_lat=recommended.latitude,
            dest_lon=recommended.longitude,
            profile=profile,
        )
        # Critical safety rule: if route to top shelter is confirmed blocked, check up to 2 alternatives IN PARALLEL
        if route.route_status == "blocked_by_hazard":
            import asyncio as _asyncio
            eligible_others = [
                s for s in shelters
                if s.shelter_id != recommended.shelter_id
                and (s.group_fit or {}).get("fits_group")
            ]
            eligible_others.sort(key=lambda s: (s.group_fit or {}).get("redistribution_score", 0.0), reverse=True)
            top_alts = eligible_others[:2]
            if top_alts:
                try:
                    alt_routes = await _asyncio.wait_for(
                        _asyncio.gather(
                            *(
                                calculate_shelter_route(
                                    shelter_id=alt.shelter_id,
                                    shelter_name=alt.name,
                                    origin_lat=lat,
                                    origin_lon=lon,
                                    dest_lat=alt.latitude,
                                    dest_lon=alt.longitude,
                                    profile=profile,
                                )
                                for alt in top_alts
                            ),
                            return_exceptions=True,
                        ),
                        timeout=3.5,
                    )
                    for alt, alt_route in zip(top_alts, alt_routes):
                        if isinstance(alt_route, RouteResponse) and alt_route.route_status != "blocked_by_hazard":
                            recommended.is_recommended = False
                            alt.is_recommended = True
                            recommended = alt
                            route = alt_route
                            break
                except Exception:
                    pass

    feed_ok, feed_age = await get_feed_freshness()
    return {
        "origin": {"latitude": lat, "longitude": lon},
        "group": group.to_dict(),
        "disaster_type": disaster_type,
        "disaster_needs": disaster_needs,
        "redistribution_note": redistribution_note,
        "recommended_shelter": recommended.model_dump(mode="json") if recommended else None,
        "recommended_route": route.model_dump(mode="json") if route else None,
        "shelters": [s.model_dump(mode="json") for s in shelters],
        "data_freshness": {
            "hazard_feeds_available": feed_ok,
            "latest_feed_age_minutes": feed_age,
            "evaluated_at": datetime.now(timezone.utc).isoformat(),
        },
        "disclaimer": (
            "Recommendations are ranked by the configurable safety-score and redistribution engine using available data. "
            "Demonstration shelters are clearly marked and are not operational emergency shelters."
        ),
    }


@router.get("/disasters/nearby")
async def disasters_nearby(
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
    radius_km: float = Query(300.0, gt=1.0, le=3000.0),
    limit: int = Query(50, ge=1, le=150),
):
    ck = grid_key("disasters", lat, lon, f"{int(radius_km)}:{limit}")
    cached = geo_cache.get(ck)
    if cached is not None:
        return cached

    if lat is not None and lon is not None:
        rows = await db.fetch(
            """
            SELECT event_id, disaster_type, event_kind, severity, title, description, area_description,
                   ST_AsGeoJSON(affected_geometry::geometry) AS geometry_json,
                   geometry_kind, magnitude, source, source_url, sender,
                   is_official, is_simulated, reported_at, expires_at, confidence,
                   CASE WHEN affected_geometry IS NOT NULL
                        THEN ST_Distance(affected_geometry, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography)
                        ELSE NULL END AS distance_m
            FROM disaster_events
            WHERE (expires_at IS NULL OR expires_at > now())
              AND (
                    affected_geometry IS NULL
                    OR ST_DWithin(affected_geometry, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3 * 1000.0)
                  )
            ORDER BY is_official DESC, distance_m ASC NULLS LAST, reported_at DESC
            LIMIT $4
            """,
            lat, lon, radius_km, limit,
        )
    else:
        rows = await db.fetch(
            """
            SELECT event_id, disaster_type, event_kind, severity, title, description, area_description,
                   ST_AsGeoJSON(affected_geometry::geometry) AS geometry_json,
                   geometry_kind, magnitude, source, source_url, sender,
                   is_official, is_simulated, reported_at, expires_at, confidence, NULL::float AS distance_m
            FROM disaster_events
            WHERE (expires_at IS NULL OR expires_at > now())
            ORDER BY is_official DESC, reported_at DESC
            LIMIT $1
            """,
            limit,
        )

    out = []
    for r in rows:
        d = dict(r)
        gj = d.pop("geometry_json")
        d["geometry"] = json.loads(gj) if gj else None
        out.append(d)
    geo_cache.set(ck, out, ttl_seconds=60.0)
    return out


@router.get("/roads/conditions")
async def road_conditions(
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
    radius_km: float = Query(100.0, gt=1.0, le=1000.0),
):
    ck = grid_key("roads", lat, lon, str(int(radius_km)))
    cached = geo_cache.get(ck)
    if cached is not None:
        return cached
    if lat is not None and lon is not None:
        rows = await db.fetch(
            """
            SELECT road_id, road_name, accessibility_status, hazard_type, description,
                   source, is_official, is_simulated, last_updated, expires_at,
                   ST_AsGeoJSON(geometry::geometry) AS geometry_json
            FROM road_conditions
            WHERE (expires_at IS NULL OR expires_at > now())
              AND ST_DWithin(geometry, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3 * 1000.0)
            ORDER BY last_updated DESC
            """,
            lat, lon, radius_km,
        )
    else:
        rows = await db.fetch(
            """
            SELECT road_id, road_name, accessibility_status, hazard_type, description,
                   source, is_official, is_simulated, last_updated, expires_at,
                   ST_AsGeoJSON(geometry::geometry) AS geometry_json
            FROM road_conditions
            WHERE (expires_at IS NULL OR expires_at > now())
            ORDER BY last_updated DESC
            LIMIT 100
            """
        )

    out = []
    for r in rows:
        d = dict(r)
        d["geometry"] = json.loads(d.pop("geometry_json"))
        out.append(d)
    geo_cache.set(ck, out, ttl_seconds=60.0)
    return out


@router.get("/hospitals/nearby")
async def hospitals_nearby(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
    radius_km: float = Query(50.0, gt=0.5, le=300.0),
):
    ck = grid_key("hospitals", lat, lon, str(int(radius_km)))
    cached = geo_cache.get(ck)
    if cached is not None:
        return cached

    rows = await db.fetch(
        """
        SELECT facility_id, name, facility_type, latitude, longitude, emergency, source, fetched_at,
               ST_Distance(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) AS distance_m
        FROM health_facilities
        WHERE ST_DWithin(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3 * 1000.0)
        ORDER BY distance_m ASC
        LIMIT 80
        """,
        lat, lon, radius_km,
    )
    if len(rows) < 8:
        import asyncio as _asyncio
        from app.data_ingestion.osm_overpass import discover_nearby_osm_hospitals

        hdisc_key = grid_key("osm_hosp_disc", lat, lon)
        if geo_cache.get(hdisc_key) is None:
            geo_cache.set(hdisc_key, True, ttl_seconds=900.0)
            discovered_h = 0
            try:
                discovered_h = await _asyncio.wait_for(discover_nearby_osm_hospitals(lat, lon), timeout=3.0)
            except Exception:
                discovered_h = 0
            if discovered_h > 0:
                rows = await db.fetch(
                    """
                    SELECT facility_id, name, facility_type, latitude, longitude, emergency, source, fetched_at,
                           ST_Distance(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) AS distance_m
                    FROM health_facilities
                    WHERE ST_DWithin(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3 * 1000.0)
                    ORDER BY distance_m ASC
                    LIMIT 80
                    """,
                    lat, lon, radius_km,
                )
    result = [dict(r) for r in rows]
    geo_cache.set(ck, result, ttl_seconds=120.0)
    return result


@router.get("/hospitals/{facility_id}/route", response_model=RouteResponse)
async def hospital_route(
    facility_id: int,
    origin_lat: float = Query(..., ge=-90, le=90),
    origin_lon: float = Query(..., ge=-180, le=180),
    profile: str = Query("driving", pattern="^(driving|foot)$"),
):
    """Calculate hazard-checked turn-by-turn route to any nearby hospital."""
    row = await db.fetchrow(
        "SELECT facility_id, name, latitude, longitude FROM health_facilities WHERE facility_id = $1",
        facility_id,
    )
    if not row:
        raise HTTPException(status_code=404, detail="Hospital not found")
    return await calculate_shelter_route(
        shelter_id=-int(row["facility_id"]),
        shelter_name=f"{row['name']} (Hospital)",
        origin_lat=origin_lat,
        origin_lon=origin_lon,
        dest_lat=float(row["latitude"]),
        dest_lon=float(row["longitude"]),
        profile=profile,
    )


@router.get("/geocode")
async def geocode(q: str = Query(..., min_length=2, max_length=160)):
    try:
        return await geocode_place(q)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Geocoding service unavailable: {type(exc).__name__}")


@router.get("/sources")
async def list_sources():
    rows = await db.fetch("SELECT * FROM data_sources ORDER BY source_key")
    return [dict(r) for r in rows]


@router.post("/ai/assistant", response_model=AssistantResponse)
async def ai_assistant(request: Request, body: AssistantRequest):
    import asyncio

    lat = body.latitude if body.latitude is not None else 20.27
    lon = body.longitude if body.longitude is not None else 85.83

    low_msg = body.message.lower()
    needs_hospitals = any(w in low_msg for w in ("hospital", "hospitals", "trauma", "burn", "burns", "ambulance", "medical", "doctor"))
    needs_region = any(w in low_msg for w in ("region", "predict", "forecast", "fog", "visibility", "landslide", "mudslide", "slope", "weather", "rain"))

    async def _safe_region():
        if not needs_region:
            return None
        try:
            return await asyncio.wait_for(get_regional_hazard_profile(lat, lon), timeout=3.0)
        except Exception:
            return None

    async def _safe_hospitals():
        if not needs_hospitals:
            return []
        try:
            return await asyncio.wait_for(hospitals_nearby(lat=lat, lon=lon, radius_km=30.0), timeout=3.5)
        except Exception:
            return []

    shelters, alerts, region_prof, selected, hospitals = await asyncio.gather(
        get_nearby_scored_shelters(lat, lon, radius_km=60.0, limit=12),
        disasters_nearby(lat=lat, lon=lon, radius_km=400.0, limit=8),
        _safe_region(),
        get_shelter_detail(body.selected_shelter_id, lat=lat, lon=lon) if body.selected_shelter_id is not None else asyncio.sleep(0, result=None),
        _safe_hospitals(),
    )

    # Infer disaster type from message or request body and re-rank shelters for members + disaster resources
    inferred_dtype = body.disaster_type
    if inferred_dtype == "auto":
        for d in ("fire", "flood", "cyclone", "earthquake", "landslide", "fog"):
            if d in low_msg:
                inferred_dtype = d
                break

    group = FamilyGroupProfile(
        adults=body.adults,
        children=body.children,
        elderly=body.elderly,
        disabilities=body.disabilities,
        needs_medical=body.needs_medical,
    )
    apply_redistribution_ranking(shelters, group, disaster_type=inferred_dtype)
    disaster_needs = predict_member_needs(
        disaster_type=inferred_dtype,
        adults=body.adults,
        children=body.children,
        elderly=body.elderly,
        disabilities=body.disabilities,
        needs_medical=body.needs_medical,
    )

    # Calculate route only when the query asks about routes/directions so other queries respond instantly
    route_ctx: RouteResponse | None = None
    if any(k in low_msg for k in ("route", "direction", "shortest", "reach", "navigate", "distance", "way", "road")):
        target_for_route = selected or next((s for s in shelters if s.is_recommended), None)
        if target_for_route is not None and body.latitude is not None and body.longitude is not None:
            try:
                route_ctx = await calculate_shelter_route(
                    shelter_id=target_for_route.shelter_id,
                    shelter_name=target_for_route.name,
                    origin_lat=lat,
                    origin_lon=lon,
                    dest_lat=target_for_route.latitude,
                    dest_lon=target_for_route.longitude,
                )
            except Exception:
                route_ctx = None

    return await run_emergency_assistant(
        message=body.message,
        shelters=shelters,
        alerts=alerts,
        selected_shelter=selected,
        route=route_ctx,
        region_profile=region_prof,
        hospitals=hospitals[:6],
        disaster_needs=disaster_needs,
        language=body.language,
    )


def _format_reservation_row(r: dict[str, Any]) -> ReservationOut:
    return ReservationOut(
        reservation_id=r["reservation_id"],
        booking_code=r["booking_code"],
        shelter_id=r["shelter_id"],
        shelter_name=r["shelter_name"],
        shelter_address=r.get("shelter_address"),
        shelter_latitude=r["shelter_latitude"],
        shelter_longitude=r["shelter_longitude"],
        shelter_contact_person=r.get("shelter_contact_person"),
        shelter_contact_phone=r.get("shelter_contact_phone"),
        shelter_contact_email=r.get("shelter_contact_email"),
        user_name=r["user_name"],
        contact_id=r["contact_id"],
        party_size=r["party_size"],
        special_needs=r.get("special_needs"),
        status=r["status"],
        cancel_reason=r.get("cancel_reason"),
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        cancelled_at=r.get("cancelled_at"),
        cancellation_token=r.get("cancellation_token"),
    )


@router.post("/shelters/{shelter_id}/reservations", response_model=ReservationOut, status_code=status.HTTP_201_CREATED)
async def create_reservation(shelter_id: int, body: ReservationCreate):
    """Reserve space at a shelter ('I am coming') — atomically updates occupancy and notifies Admin live."""
    async with db.transaction() as conn:
        sh = await conn.fetchrow("SELECT * FROM shelters WHERE shelter_id = $1 FOR UPDATE", shelter_id)
        if not sh:
            raise HTTPException(status_code=404, detail="Shelter not found")
        if sh["operational_status"] in ("closed", "unsafe") or sh["structural_verification"] == "unsafe":
            raise HTTPException(status_code=400, detail="Cannot reserve space at a closed or structurally unsafe shelter.")
        if sh["operational_status"] == "full":
            raise HTTPException(status_code=400, detail="Shelter is currently at full capacity.")
        if sh["total_capacity"] is not None and sh["current_occupancy"] is not None:
            if sh["current_occupancy"] + body.party_size > sh["total_capacity"]:
                remaining = max(0, sh["total_capacity"] - sh["current_occupancy"])
                raise HTTPException(
                    status_code=400,
                    detail=f"Not enough remaining capacity ({remaining} spot(s) left, requested {body.party_size}).",
                )

        booking_code = f"RES-{secrets.token_hex(3).upper()}"
        cancellation_token = secrets.token_urlsafe(18)
        is_anon = body.anonymous or not (body.user_name and body.user_name.strip())
        safe_name = "Anonymous Evacuee" if is_anon else body.user_name.strip()
        safe_contact = "Anonymous (No PII Stored)" if (is_anon or not (body.contact_id and body.contact_id.strip())) else body.contact_id.strip()

        res_row = await conn.fetchrow(
            """
            INSERT INTO shelter_reservations (
                booking_code, shelter_id, user_name, contact_id, party_size, special_needs,
                status, origin_lat, origin_lon, cancellation_token
            ) VALUES ($1,$2,$3,$4,$5,$6,'coming',$7,$8,$9)
            RETURNING *
            """,
            booking_code,
            shelter_id,
            safe_name,
            safe_contact,
            body.party_size,
            body.special_needs.strip() if body.special_needs else None,
            body.origin_lat,
            body.origin_lon,
            cancellation_token,
        )

        # Increment occupancy if tracked and flip status to full if capacity reached
        new_occ = (sh["current_occupancy"] or 0) + body.party_size if sh["current_occupancy"] is not None else None
        new_status = sh["operational_status"]
        if new_occ is not None and sh["total_capacity"] and new_occ >= sh["total_capacity"]:
            new_status = "full"

        updated_sh = await conn.fetchrow(
            """
            UPDATE shelters
            SET current_occupancy = COALESCE($2, current_occupancy),
                occupancy_updated_at = CASE WHEN $2 IS NOT NULL THEN now() ELSE occupancy_updated_at END,
                operational_status = $3
            WHERE shelter_id = $1
            RETURNING *
            """,
            shelter_id,
            new_occ,
            new_status,
        )

        # Decrement shelter supply inventory atomically inside a savepoint so a stock error never aborts evacuation booking
        try:
            async with conn.transaction():
                await conn.execute(
                    """
                    UPDATE shelter_supply_inventory
                    SET quantity = GREATEST(0, quantity - CASE
                            WHEN resource_type = 'food_kits' THEN $2
                            WHEN resource_type = 'water_liters' THEN $2 * 3
                            WHEN resource_type = 'blankets' THEN $2
                            ELSE 0
                        END),
                        updated_at = now()
                    WHERE shelter_id = $1 AND resource_type IN ('food_kits', 'water_liters', 'blankets')
                    """,
                    shelter_id,
                    body.party_size,
                )
        except Exception:
            pass

    score, _ = await score_shelter_by_row(dict(updated_sh), persist=True, trigger="reservation_created")
    await hub.broadcast("reservation_created", {
        "reservation_id": res_row["reservation_id"],
        "booking_code": booking_code,
        "shelter_id": shelter_id,
        "shelter_name": updated_sh["name"],
        "user_name": res_row["user_name"],
        "contact_id": res_row["contact_id"],
        "party_size": res_row["party_size"],
        "status": "coming",
        "current_occupancy": updated_sh["current_occupancy"],
        "suitability_score": score.suitability_score,
        "eligibility_status": score.eligibility_status,
    })

    return _format_reservation_row({
        **dict(res_row),
        "shelter_name": updated_sh["name"],
        "shelter_address": updated_sh["address"],
        "shelter_latitude": updated_sh["latitude"],
        "shelter_longitude": updated_sh["longitude"],
        "shelter_contact_person": updated_sh["contact_person"],
        "shelter_contact_phone": updated_sh["contact_phone"],
        "shelter_contact_email": updated_sh["contact_email"],
        "cancellation_token": cancellation_token,
    })


@router.post("/shelters/compare")
async def compare_shelters(body: CompareSheltersRequest):
    """Compare 2-3 shelters side-by-side for a family group profile with AI/grounded explanation."""
    unique_ids = list(dict.fromkeys(body.shelter_ids))
    if len(unique_ids) < 2:
        raise HTTPException(status_code=400, detail="Select at least 2 distinct shelters to compare")

    compared: list[ShelterSummary] = []
    for sid in unique_ids:
        det = await get_shelter_detail(sid, lat=body.latitude, lon=body.longitude)
        if det:
            compared.append(ShelterSummary(**{k: v for k, v in det.model_dump().items() if k in ShelterSummary.model_fields}))

    if len(compared) < 2:
        raise HTTPException(status_code=404, detail="Could not find at least 2 of the requested shelters")

    group = FamilyGroupProfile(
        adults=body.adults,
        children=body.children,
        elderly=body.elderly,
        disabilities=body.disabilities,
        needs_medical=body.needs_medical,
    )
    best, note, fit_map = apply_redistribution_ranking(compared, group)
    for sh in compared:
        sh.group_fit = fit_map.get(sh.shelter_id)

    ai_analysis = await compare_shelters_ai(compared, group.to_dict(), best.shelter_id if best else None)
    return {
        "group": group.to_dict(),
        "redistribution_note": note,
        "shelters": [s.model_dump(mode="json") for s in compared],
        "analysis": ai_analysis,
    }


@router.get("/region/profile")
async def region_profile(
    lat: float = Query(..., ge=-90, le=90),
    lon: float = Query(..., ge=-180, le=180),
):
    """Live regional classification and multi-hazard risk forecast (flood, dense fog, landslide, wind)."""
    return await get_regional_hazard_profile(lat, lon)


@router.get("/heatmap")
async def disaster_heatmap(
    mode: str = Query("flood", pattern="^(flood|fog|landslide|fire|earthquake|roads|availability|supply_shortage)$"),
    lat: float | None = Query(None, ge=-90, le=90),
    lon: float | None = Query(None, ge=-180, le=180),
):
    """Return exact active alert polygons + weighted GeoJSON points for genuine risk heatmaps everywhere."""
    features: list[dict[str, Any]] = []
    polygon_features: list[dict[str, Any]] = []
    sev_w = {"extreme": 1.0, "severe": 0.8, "moderate": 0.55, "minor": 0.3, "unknown": 0.4}

    if mode in ("flood", "fog", "landslide", "fire", "earthquake"):
        types = {
            "flood": ("flood", "heavy_rain", "cyclone", "tsunami"),
            "fog": ("fog", "cold_wave"),
            "landslide": ("landslide", "avalanche", "heavy_rain"),
            "fire": ("fire", "heatwave"),
            "earthquake": ("earthquake", "landslide"),
        }[mode]
        rows = await db.fetch(
            """
            SELECT event_id, disaster_type, severity, title, area_description, source, is_official, is_simulated, magnitude,
                   ST_AsGeoJSON(affected_geometry::geometry) AS geom_json,
                   ST_Y(ST_PointOnSurface(affected_geometry::geometry)) AS cy,
                   ST_X(ST_PointOnSurface(affected_geometry::geometry)) AS cx
            FROM disaster_events
            WHERE affected_geometry IS NOT NULL
              AND (expires_at IS NULL OR expires_at > now())
              AND (disaster_type = ANY($1::text[]) OR ($2 = 'fog' AND title ILIKE '%fog%'))
            LIMIT 200
            """,
            list(types),
            mode,
        )
        for r in rows:
            w = sev_w.get(r["severity"], 0.45)
            if mode == "earthquake" and r["magnitude"]:
                w = min(1.0, max(0.35, float(r["magnitude"]) / 7.0))
            props = {
                "weight": round(w, 2),
                "severity": r["severity"],
                "label": r["title"],
                "area": r["area_description"] or "",
                "source": r["source"],
                "is_official": bool(r["is_official"]),
                "is_simulated": bool(r["is_simulated"]),
            }
            features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [float(r["cx"]), float(r["cy"])]},
                "properties": props,
            })
            if r["geom_json"]:
                try:
                    g = json.loads(r["geom_json"])
                    if g.get("type") in ("Polygon", "MultiPolygon"):
                        polygon_features.append({
                            "type": "Feature",
                            "geometry": g,
                            "properties": props,
                        })
                    rings = []
                    if g.get("type") == "Polygon":
                        rings = [g["coordinates"][0]]
                    elif g.get("type") == "MultiPolygon":
                        rings = [poly[0] for poly in g["coordinates"] if poly]
                    for ring in rings[:3]:
                        step = max(1, len(ring) // 12)
                        for pt in ring[::step][:12]:
                            features.append({
                                "type": "Feature",
                                "geometry": {"type": "Point", "coordinates": [float(pt[0]), float(pt[1])]},
                                "properties": props,
                            })
                except Exception:
                    pass

        # For flood mode, also highlight shelters with genuinely elevated river discharge (>=1.5x) or low coastal elevation (<10m)
        if mode == "flood":
            sh_rows = await db.fetch(
                """
                SELECT s.latitude, s.longitude, s.elevation_m, s.name, m.value AS discharge_ratio
                FROM shelters s
                LEFT JOIN model_indicators m ON m.shelter_id = s.shelter_id AND m.indicator = 'river_discharge_ratio'
                WHERE (m.value IS NOT NULL AND m.value >= 1.5)
                   OR (s.elevation_m IS NOT NULL AND s.elevation_m < 10.0)
                LIMIT 60
                """
            )
            for s in sh_rows:
                w = 0.65
                if s["discharge_ratio"] is not None:
                    w = max(w, min(1.0, float(s["discharge_ratio"]) / 2.2))
                features.append({
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [float(s["longitude"]), float(s["latitude"])]},
                    "properties": {
                        "weight": round(w, 2),
                        "label": f"{s['name']} (Elevated flood exposure indicator)",
                        "source": "openmeteo_flood",
                        "is_simulated": False,
                    },
                })

    elif mode == "roads":
        rows = await db.fetch(
            """
            SELECT road_id, road_name, accessibility_status, hazard_type, source, is_simulated,
                   ST_Y(ST_Centroid(geometry::geometry)) AS cy,
                   ST_X(ST_Centroid(geometry::geometry)) AS cx
            FROM road_conditions
            WHERE (expires_at IS NULL OR expires_at > now())
              AND accessibility_status <> 'open'
            LIMIT 200
            """
        )
        road_w = {"closed": 1.0, "impassable": 1.0, "restricted": 0.65, "caution": 0.4}
        for r in rows:
            features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [float(r["cx"]), float(r["cy"])]},
                "properties": {
                    "weight": road_w.get(r["accessibility_status"], 0.5),
                    "label": f"{r['road_name'] or 'Road'} ({r['accessibility_status']})",
                    "source": r["source"],
                    "is_simulated": bool(r["is_simulated"]),
                },
            })

    elif mode == "availability":
        rows = await db.fetch(
            "SELECT shelter_id, name, latitude, longitude, operational_status, total_capacity, current_occupancy, is_demo FROM shelters LIMIT 200"
        )
        for s in rows:
            if s["operational_status"] in ("closed", "unsafe", "full"):
                w = 1.0  # Red: unavailable / overcrowded
            elif s["total_capacity"] and s["current_occupancy"] is not None:
                ratio = s["current_occupancy"] / max(1, s["total_capacity"])
                w = min(1.0, max(0.15, ratio))
            elif s["operational_status"] == "limited":
                w = 0.7
            else:
                w = 0.35
            features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [float(s["longitude"]), float(s["latitude"])]},
                "properties": {
                    "weight": round(w, 2),
                    "label": s["name"],
                    "source": "demonstration" if s["is_demo"] else "shelters",
                    "is_simulated": bool(s["is_demo"]),
                },
            })

    elif mode == "supply_shortage":
        rows = await db.fetch(
            """
            SELECT s.shelter_id, s.name, s.latitude, s.longitude, s.is_demo,
                   COALESCE(MIN(CASE
                       WHEN i.resource_type = 'water_liters' THEN i.quantity / 500.0
                       WHEN i.resource_type = 'food_kits' THEN i.quantity / 120.0
                       WHEN i.resource_type = 'medicine_kits' THEN i.quantity / 30.0
                       ELSE i.quantity / 100.0
                   END), 0.3) AS stock_ratio
            FROM shelters s
            LEFT JOIN shelter_supply_inventory i ON i.shelter_id = s.shelter_id
            WHERE s.operational_status NOT IN ('closed', 'unsafe')
            GROUP BY s.shelter_id
            LIMIT 200
            """
        )
        for s in rows:
            ratio = float(s["stock_ratio"])
            shortage_w = min(1.0, max(0.15, 1.0 - min(1.0, ratio)))
            features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [float(s["longitude"]), float(s["latitude"])]},
                "properties": {
                    "weight": round(shortage_w, 2),
                    "label": f"{s['name']} (Supply shortage index: {round(shortage_w * 100)}%)",
                    "source": "shelter_supply_inventory",
                    "is_simulated": bool(s["is_demo"]),
                },
            })

    return {
        "mode": mode,
        "type": "FeatureCollection",
        "features": features,
        "polygon_features": polygon_features,
        "count": len(polygon_features) if polygon_features else len(features),
        "has_simulated_data": any(f["properties"].get("is_simulated") for f in (polygon_features or features)),
    }


@router.get("/reservations/{booking_code}", response_model=ReservationOut)
async def get_reservation(booking_code: str):
    row = await db.fetchrow(
        """
        SELECT r.*,
               s.name AS shelter_name, s.address AS shelter_address,
               s.latitude AS shelter_latitude, s.longitude AS shelter_longitude,
               s.contact_person AS shelter_contact_person,
               s.contact_phone AS shelter_contact_phone,
               s.contact_email AS shelter_contact_email
        FROM shelter_reservations r
        JOIN shelters s ON s.shelter_id = r.shelter_id
        WHERE upper(r.booking_code) = upper($1)
        """,
        booking_code.strip(),
    )
    if not row:
        raise HTTPException(status_code=404, detail="Reservation not found")
    return _format_reservation_row(dict(row))


@router.post("/reservations/{booking_code}/cancel", response_model=ReservationOut)
async def cancel_reservation(booking_code: str, body: ReservationCancelRequest | None = None):
    """Cancel a space reservation — frees occupancy and notifies Admin & Map live."""
    async with db.transaction() as conn:
        res = await conn.fetchrow(
            "SELECT * FROM shelter_reservations WHERE upper(booking_code) = upper($1) FOR UPDATE",
            booking_code.strip(),
        )
        if not res:
            raise HTTPException(status_code=404, detail="Reservation not found")
        if res["status"] == "cancelled":
            raise HTTPException(status_code=400, detail="Reservation is already cancelled")
        supplied_token = body.cancellation_token if body else None
        if not supplied_token or not secrets.compare_digest(str(supplied_token), str(res["cancellation_token"] or "")):
            raise HTTPException(status_code=403, detail="This reservation can only be changed from the device that created it.")

        sh = await conn.fetchrow("SELECT * FROM shelters WHERE shelter_id = $1 FOR UPDATE", res["shelter_id"])
        updated_res = await conn.fetchrow(
            """
            UPDATE shelter_reservations
            SET status = 'cancelled', cancel_reason = $2, cancelled_at = now()
            WHERE reservation_id = $1
            RETURNING *
            """,
            res["reservation_id"],
            body.reason.strip() if body and body.reason else "Cancelled by visitor",
        )

        new_occ = (
            max(0, sh["current_occupancy"] - res["party_size"])
            if sh["current_occupancy"] is not None
            else None
        )
        new_status = sh["operational_status"]
        if new_status == "full" and new_occ is not None and sh["total_capacity"] and new_occ < sh["total_capacity"]:
            new_status = "open"

        updated_sh = await conn.fetchrow(
            """
            UPDATE shelters
            SET current_occupancy = COALESCE($2, current_occupancy),
                occupancy_updated_at = CASE WHEN $2 IS NOT NULL THEN now() ELSE occupancy_updated_at END,
                operational_status = $3
            WHERE shelter_id = $1
            RETURNING *
            """,
            sh["shelter_id"],
            new_occ,
            new_status,
        )

    score, _ = await score_shelter_by_row(dict(updated_sh), persist=True, trigger="reservation_cancelled")
    await hub.broadcast("reservation_cancelled", {
        "reservation_id": updated_res["reservation_id"],
        "booking_code": updated_res["booking_code"],
        "shelter_id": updated_sh["shelter_id"],
        "shelter_name": updated_sh["name"],
        "user_name": updated_res["user_name"],
        "party_size": updated_res["party_size"],
        "status": "cancelled",
        "cancel_reason": updated_res["cancel_reason"],
        "current_occupancy": updated_sh["current_occupancy"],
        "suitability_score": score.suitability_score,
        "eligibility_status": score.eligibility_status,
    })

    return _format_reservation_row({
        **dict(updated_res),
        "shelter_name": updated_sh["name"],
        "shelter_address": updated_sh["address"],
        "shelter_latitude": updated_sh["latitude"],
        "shelter_longitude": updated_sh["longitude"],
        "shelter_contact_person": updated_sh["contact_person"],
        "shelter_contact_phone": updated_sh["contact_phone"],
        "shelter_contact_email": updated_sh["contact_email"],
    })


from pydantic import BaseModel as _BaseModel, Field as _Field


class CitizenHazardReportCreate(_BaseModel):
    hazard_type: str = _Field(..., pattern="^(flooded_road|fallen_tree|landslide|fire_smoke|blocked_road)$")
    latitude: float = _Field(..., ge=-90, le=90)
    longitude: float = _Field(..., ge=-180, le=180)
    road_name: str | None = _Field(None, max_length=160)
    description: str | None = _Field(None, max_length=400)
    reporter_name: str | None = _Field(None, max_length=80)


@router.post("/reports/hazard", status_code=status.HTTP_201_CREATED)
async def submit_citizen_hazard_report(body: CitizenHazardReportCreate):
    """Crowdsourced citizen field report for a blocked or hazardous road segment.

    Explicitly stored as unverified (is_official=False) with 6-hour auto-expiry so it never
    impersonates official NDMA/government orders, while alerting nearby users and Admins.
    """
    hazard_map = {
        "flooded_road": ("flooding", "impassable", "Flooded Road"),
        "fallen_tree": ("debris", "restricted", "Fallen Tree / Debris"),
        "landslide": ("landslide", "impassable", "Landslide / Slope Failure"),
        "fire_smoke": ("fire", "restricted", "Fire / Dense Smoke"),
        "blocked_road": ("debris", "impassable", "Blocked Road"),
    }
    db_hazard, acc_status, label = hazard_map[body.hazard_type]
    # Short ~80m LineString centered on the reported GPS coordinate so PostGIS route checks intersect it
    d = 0.0004
    geom = {
        "type": "LineString",
        "coordinates": [
            [body.longitude - d, body.latitude - d],
            [body.longitude + d, body.latitude + d],
        ],
    }
    road_label = (body.road_name or "").strip() or f"{label} ({body.latitude:.4f}, {body.longitude:.4f})"
    reporter = (body.reporter_name or "").strip() or "Field Citizen"
    desc = (body.description or "").strip() or f"Crowdsourced field report ({label}) submitted by {reporter}. Pending admin verification."

    # Anti-spam spatial deduplication: if an unverified report of the same hazard exists within 150m, corroborate it
    existing = await db.fetchrow(
        """
        SELECT road_id, road_name, accessibility_status, hazard_type, description,
               source, is_official, is_simulated, last_updated, expires_at
        FROM road_conditions
        WHERE source = 'field_report'
          AND hazard_type = $1
          AND (expires_at IS NULL OR expires_at > now())
          AND ST_DWithin(geometry, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography, 150)
        ORDER BY last_updated DESC
        LIMIT 1
        """,
        db_hazard,
        body.latitude,
        body.longitude,
    )
    if existing:
        updated_desc = f"{existing['description']} [Corroborated by additional citizen report]"
        row = await db.fetchrow(
            """
            UPDATE road_conditions
            SET description = $2, last_updated = now(), expires_at = now() + interval '6 hours'
            WHERE road_id = $1
            RETURNING road_id, road_name, accessibility_status, hazard_type, description,
                      source, is_official, is_simulated, last_updated, expires_at
            """,
            existing["road_id"],
            updated_desc[:500],
        )
        geo_cache.invalidate_prefix()
        return {
            **dict(row),
            "corroborated": True,
            "verification_note": "Corroborated an existing nearby citizen hazard report (deduplicated within 150m).",
        }

    row = await db.fetchrow(
        """
        INSERT INTO road_conditions (
            road_name, geometry, accessibility_status, hazard_type, description,
            source, is_official, is_simulated, expires_at
        ) VALUES (
            $1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography, $3, $4, $5,
            'field_report', FALSE, FALSE, now() + interval '6 hours'
        )
        RETURNING road_id, road_name, accessibility_status, hazard_type, description,
                  source, is_official, is_simulated, last_updated, expires_at
        """,
        road_label,
        json.dumps(geom),
        acc_status,
        db_hazard,
        desc,
    )
    geo_cache.invalidate_prefix()
    await hub.broadcast("road_condition_updated", {
        "road_id": row["road_id"],
        "road_name": row["road_name"],
        "accessibility_status": row["accessibility_status"],
        "hazard_type": row["hazard_type"],
        "source": row["source"],
        "is_official": False,
    })
    return {
        **dict(row),
        "verification_note": "Recorded as an unverified citizen field report (expires in 6 hours) and flagged for administrator verification.",
    }


# --- SOS Emergency Broadcasts (Public Create / Cancel / Non-PII Map Pins) -----------------

@router.post("/reports/sos", response_model=SOSAlertOut, status_code=status.HTTP_201_CREATED)
async def create_sos_alert(body: SOSCreateRequest):
    """Citizen emergency SOS broadcast — persists in PostGIS and alerts Admin & Map clients live."""
    cancellation_token = secrets.token_urlsafe(18)
    row = await db.fetchrow(
        """
        INSERT INTO sos_alerts (
            user_name, contact_id, latitude, longitude, party_size, medical_needs, message, status, cancellation_token
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
        RETURNING id, user_name, contact_id, latitude, longitude, party_size,
                  medical_needs, message, status, created_at, acknowledged_at, acknowledged_by, cancellation_token
        """,
        (body.user_name or "").strip() or "Anonymous SOS",
        (body.contact_id or "").strip() or "No contact provided",
        body.latitude,
        body.longitude,
        body.party_size,
        (body.medical_needs or "").strip() or None,
        (body.message or "").strip() or "Immediate emergency assistance requested.",
        cancellation_token,
    )
    out = dict(row)
    await hub.broadcast("sos_created", {
        "id": out["id"],
        "latitude": out["latitude"],
        "longitude": out["longitude"],
        "party_size": out["party_size"],
        "medical_needs": out["medical_needs"],
        "message": out["message"],
        "status": out["status"],
        "created_at": out["created_at"].isoformat(),
    })
    return out


@router.get("/sos/active")
async def list_public_active_sos():
    """Return active SOS map markers (PII-stripped: coordinates, party size, status only)."""
    rows = await db.fetch(
        """
        SELECT id, latitude, longitude, party_size, medical_needs, status, created_at
        FROM sos_alerts
        WHERE status IN ('pending', 'acknowledged')
          AND created_at > now() - interval '12 hours'
        ORDER BY created_at DESC
        LIMIT 50
        """
    )
    return [dict(r) for r in rows]


@router.delete("/reports/sos/{sos_id}")
async def cancel_sos_alert(
    sos_id: int,
    contact_id: str | None = Query(default=None),
    cancellation_token: str | None = Query(default=None, max_length=100),
    actor: dict | None = Depends(get_optional_user),
):
    """Cancel/resolve an active SOS alert (verifies matching contact_id or staff role)."""
    existing = await db.fetchrow(
        "SELECT id, contact_id, status, cancellation_token FROM sos_alerts WHERE id = $1",
        sos_id,
    )
    if not existing:
        raise HTTPException(status_code=404, detail="SOS alert not found")
    is_staff = actor is not None and actor.get("role") in ("field_operator", "verifier", "admin")
    stored_contact = (existing["contact_id"] or "").strip()
    if not is_staff:
        stored_token = str(existing["cancellation_token"] or "")
        if not cancellation_token or not stored_token or not secrets.compare_digest(cancellation_token, stored_token):
            raise HTTPException(status_code=403, detail="Only the person who created this alert or emergency staff can close it.")
    row = await db.fetchrow(
        """
        UPDATE sos_alerts
        SET status = 'resolved'
        WHERE id = $1
        RETURNING id, status
        """,
        sos_id,
    )
    await hub.broadcast("sos_resolved", {"id": sos_id, "status": "resolved"})
    return {"id": sos_id, "status": "resolved"}


@router.get("/shelters/{shelter_id}/inventory", response_model=list[SupplyInventoryItem])
async def get_shelter_inventory(shelter_id: int):
    """Fetch current supply inventory (food kits, water liters, blankets, medicine kits) for a shelter."""
    rows = await db.fetch(
        """
        SELECT shelter_id, resource_type, quantity, unit, last_restocked, updated_at
        FROM shelter_supply_inventory
        WHERE shelter_id = $1
        ORDER BY resource_type ASC
        """,
        shelter_id,
    )
    return [dict(r) for r in rows]
