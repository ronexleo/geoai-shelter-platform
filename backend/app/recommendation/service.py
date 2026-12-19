"""Shelter scoring & recommendation orchestration backed by PostgreSQL/PostGIS."""
from __future__ import annotations

from typing import Any

from app.core.config import get_settings
from app.database import db
from app.geospatial.hazards import get_shelter_hazard_context, get_shelters_hazard_context_batch
from app.recommendation.engine import HazardContext, evaluate_shelter, load_scoring_config
from app.recommendation.forecasting import compute_occupancy_forecast, compute_resource_shortages
from app.schemas.api import ScoreResult, ShelterDetail, ShelterSummary


def _compute_occupancy_trend(
    row: dict[str, Any], incoming_people_1h: int
) -> tuple[str, str | None]:
    op = row.get("operational_status")
    cap = row.get("total_capacity")
    occ = row.get("current_occupancy")
    if op == "full" or (cap and occ is not None and occ >= cap):
        return "full", "At full capacity — select an alternative shelter."
    if cap and cap > 0 and occ is not None:
        ratio = occ / cap
        rem = max(0, cap - occ)
        if ratio >= 0.80 or incoming_people_1h >= 4 or (rem <= 25 and ratio >= 0.65):
            note = f"Filling fast — {rem} spot(s) remaining"
            if incoming_people_1h > 0:
                note += f" ({incoming_people_1h} pre-registered in the past hour)"
            return "filling_fast", note + "; depart promptly."
        if ratio >= 0.65:
            return "limited_space", f"Moderate occupancy ({round(ratio * 100)}% full, {rem} spots remaining)."
        return "stable", None
    if incoming_people_1h >= 4:
        return "filling_fast", f"High recent demand ({incoming_people_1h} pre-registered in the past hour); depart promptly."
    return "unknown", None


def _row_to_summary(
    row: dict[str, Any],
    score: ScoreResult,
    is_recommended: bool = False,
    incoming_1h: int = 0,
) -> ShelterSummary:
    trend, urgency_note = _compute_occupancy_trend(row, incoming_1h)
    return ShelterSummary(
        shelter_id=row["shelter_id"],
        name=row["name"],
        latitude=row["latitude"],
        longitude=row["longitude"],
        address=row.get("address"),
        shelter_type=row["shelter_type"],
        total_capacity=row.get("total_capacity"),
        current_occupancy=row.get("current_occupancy"),
        occupancy_updated_at=row.get("occupancy_updated_at"),
        operational_status=row["operational_status"],
        structural_verification=row["structural_verification"],
        medical_facilities=row["medical_facilities"],
        food_availability=row["food_availability"],
        water_availability=row["water_availability"],
        electricity_availability=row["electricity_availability"],
        sanitation=row["sanitation"],
        facilities_updated_at=row.get("facilities_updated_at"),
        accessibility_information=row.get("accessibility_information"),
        wheelchair_accessible=row.get("wheelchair_accessible"),
        pet_friendly=bool(row.get("pet_friendly", False)),
        baby_friendly=bool(row.get("baby_friendly", False)),
        elderly_friendly=bool(row.get("elderly_friendly", False)),
        contact_person=row.get("contact_person"),
        contact_phone=row.get("contact_phone"),
        contact_email=row.get("contact_email"),
        elevation_m=row.get("elevation_m"),
        elevation_source=row.get("elevation_source"),
        source=row["source"],
        source_reference=row.get("source_reference"),
        verification_status=row["verification_status"],
        is_demo=bool(row["is_demo"]),
        last_verified_at=row.get("last_verified_at"),
        updated_at=row.get("updated_at"),
        distance_m=round(float(row["distance_m"]), 1) if row.get("distance_m") is not None else None,
        score=score,
        is_recommended=is_recommended,
        occupancy_trend=trend,
        urgency_note=urgency_note,
        incoming_last_hour=incoming_1h,
        occupancy_forecast=compute_occupancy_forecast(row, incoming_1h),
        resource_shortages=compute_resource_shortages(row),
    )


async def score_shelter_by_row(
    row: dict[str, Any],
    *,
    route_status: str | None = None,
    persist: bool = False,
    trigger: str = "query",
) -> tuple[ScoreResult, dict[str, Any]]:
    cfg = load_scoring_config(get_settings().scoring_config_path)
    hctx_raw = await get_shelter_hazard_context(row["shelter_id"])
    ctx = HazardContext(
        intersecting_events=hctx_raw["intersecting_events"],
        nearby_events=hctx_raw["nearby_events"],
        nearby_road_closures=hctx_raw["nearby_road_closures"],
        route_status=route_status,
        river_discharge_ratio=hctx_raw["river_discharge_ratio"],
        hazard_feed_age_minutes=hctx_raw["hazard_feed_age_minutes"],
        hazard_feed_available=hctx_raw["hazard_feed_available"],
    )
    score = evaluate_shelter(row, ctx, config=cfg)

    if persist:
        await db.execute(
            """
            INSERT INTO shelter_scores (
                shelter_id, suitability_score, confidence_score,
                eligibility_status, risk_classification, scoring_breakdown,
                weights_version, trigger
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            """,
            row["shelter_id"],
            score.suitability_score,
            score.confidence_score,
            score.eligibility_status,
            score.risk_classification,
            score.model_dump(mode="json"),
            score.weights_version,
            trigger,
        )
    return score, hctx_raw


async def get_nearby_scored_shelters(
    lat: float,
    lon: float,
    *,
    radius_km: float = 50.0,
    limit: int = 30,
    include_demo: bool | None = None,
    pet_friendly: bool | None = None,
    baby_friendly: bool | None = None,
    elderly_friendly: bool | None = None,
) -> list[ShelterSummary]:
    if include_demo is None:
        include_demo = get_settings().demo_mode

    rows = await db.fetch(
        """
        SELECT *,
               ST_Distance(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) AS distance_m
        FROM shelters
        WHERE ($4::bool OR NOT is_demo)
          AND ($6::bool IS NULL OR NOT $6::bool OR pet_friendly = TRUE)
          AND ($7::bool IS NULL OR NOT $7::bool OR baby_friendly = TRUE)
          AND ($8::bool IS NULL OR NOT $8::bool OR elderly_friendly = TRUE)
          AND ST_DWithin(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3 * 1000.0)
        ORDER BY distance_m ASC
        LIMIT $5
        """,
        lat, lon, radius_km, include_demo, limit, pet_friendly, baby_friendly, elderly_friendly,
    )

    # If fewer than 5 shelters exist in PostGIS near this location, discover real existing OSM public buildings
    # (community halls, stadiums, colleges, schools, auditoriums) via fast parallel Photon/Nominatim/Overpass.
    if len(rows) < 5:
        import asyncio
        from app.core.cache import geo_cache, grid_key
        from app.data_ingestion.osm_overpass import discover_nearby_osm_shelters

        disc_key = grid_key("osm_shelter_disc", lat, lon)
        if geo_cache.get(disc_key) is None:
            geo_cache.set(disc_key, True, ttl_seconds=1200.0)
            discovered = 0
            try:
                discovered = await asyncio.wait_for(
                    discover_nearby_osm_shelters(lat, lon, include_demo=False),
                    timeout=5.5,
                )
            except Exception:
                discovered = 0

            if discovered > 0:
                rows = await db.fetch(
                    """
                    SELECT *,
                           ST_Distance(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) AS distance_m
                    FROM shelters
                    WHERE ($4::bool OR NOT is_demo)
                      AND ($6::bool IS NULL OR NOT $6::bool OR pet_friendly = TRUE)
                      AND ($7::bool IS NULL OR NOT $7::bool OR baby_friendly = TRUE)
                      AND ($8::bool IS NULL OR NOT $8::bool OR elderly_friendly = TRUE)
                      AND ST_DWithin(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3 * 1000.0)
                    ORDER BY distance_m ASC
                    LIMIT $5
                    """,
                    lat, lon, radius_km, include_demo, limit, pet_friendly, baby_friendly, elderly_friendly,
                )

    # Always keep the experience useful when a city has no shelter records in the selected radius.
    # Use only existing demonstration records already stored in the database; never invent a location.
    # The UI and shelter inspector clearly identify these records as DEMO / demonstration data.
    if not rows:
        rows = await db.fetch(
            """
            SELECT *,
                   ST_Distance(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography) AS distance_m
            FROM shelters
            WHERE is_demo = TRUE
              AND ($6::bool IS NULL OR NOT $6::bool OR pet_friendly = TRUE)
              AND ($7::bool IS NULL OR NOT $7::bool OR baby_friendly = TRUE)
              AND ($8::bool IS NULL OR NOT $8::bool OR elderly_friendly = TRUE)
            ORDER BY distance_m ASC
            LIMIT $5
            """,
            lat, lon, radius_km, True, limit, pet_friendly, baby_friendly, elderly_friendly,
        )

    import asyncio as _aio
    cfg = load_scoring_config(get_settings().scoring_config_path)
    shelter_ids = [int(r["shelter_id"]) for r in rows]
    incoming_rows, batch_ctx = await _aio.gather(
        db.fetch(
            """
            SELECT shelter_id, COALESCE(SUM(party_size), 0)::int AS people_1h
            FROM shelter_reservations
            WHERE status = 'coming' AND created_at > now() - interval '1 hour'
            GROUP BY shelter_id
            """
        ),
        get_shelters_hazard_context_batch(shelter_ids),
    )
    incoming_map = {r["shelter_id"]: int(r["people_1h"]) for r in incoming_rows}

    scored: list[ShelterSummary] = []
    for r in rows:
        d = dict(r)
        hctx_raw = batch_ctx.get(int(d["shelter_id"])) or {
            "intersecting_events": [],
            "nearby_events": [],
            "nearby_road_closures": [],
            "river_discharge_ratio": None,
            "hazard_feed_age_minutes": None,
            "hazard_feed_available": False,
        }
        ctx = HazardContext(
            intersecting_events=hctx_raw["intersecting_events"],
            nearby_events=hctx_raw["nearby_events"],
            nearby_road_closures=hctx_raw["nearby_road_closures"],
            route_status=None,
            river_discharge_ratio=hctx_raw["river_discharge_ratio"],
            hazard_feed_age_minutes=hctx_raw["hazard_feed_age_minutes"],
            hazard_feed_available=hctx_raw["hazard_feed_available"],
        )
        score = evaluate_shelter(d, ctx, config=cfg)
        scored.append(_row_to_summary(d, score, incoming_1h=incoming_map.get(d["shelter_id"], 0)))

    # Identify highest-ranked eligible shelter (eligible first, then eligible_with_caution; never ineligible/unverified)
    eligible = [s for s in scored if s.score and s.score.eligibility_status in ("eligible", "eligible_with_caution")]
    if eligible:
        eligible.sort(
            key=lambda s: (
                1 if s.score.eligibility_status == "eligible" else 0,
                s.score.suitability_score,
                s.score.confidence_score,
                -(s.distance_m or 0.0),
            ),
            reverse=True,
        )
        best_id = eligible[0].shelter_id
        for s in scored:
            if s.shelter_id == best_id:
                s.is_recommended = True
                break

    return scored


async def get_shelter_detail(shelter_id: int, lat: float | None = None, lon: float | None = None) -> ShelterDetail | None:
    if lat is not None and lon is not None:
        row = await db.fetchrow(
            """
            SELECT *, ST_Distance(geom, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography) AS distance_m
            FROM shelters WHERE shelter_id = $1
            """,
            shelter_id, lat, lon,
        )
    else:
        row = await db.fetchrow("SELECT * FROM shelters WHERE shelter_id = $1", shelter_id)

    if not row:
        return None
    d = dict(row)
    score, hctx_raw = await score_shelter_by_row(d)

    inspections = await db.fetch(
        """
        SELECT inspection_id, inspection_authority, structural_status, inspection_date,
               valid_until, verification_document, verification_status, notes, created_at
        FROM shelter_inspections
        WHERE shelter_id = $1
        ORDER BY inspection_date DESC
        LIMIT 10
        """,
        shelter_id,
    )
    updates = await db.fetch(
        """
        SELECT update_id, occupancy, operational_status, food_status, water_status,
               medical_status, note, timestamp
        FROM shelter_updates
        WHERE shelter_id = $1
        ORDER BY timestamp DESC
        LIMIT 10
        """,
        shelter_id,
    )
    indicators = await db.fetch(
        "SELECT indicator, value, details, source, fetched_at FROM model_indicators WHERE shelter_id = $1",
        shelter_id,
    )

    summary = _row_to_summary(d, score)
    return ShelterDetail(
        **summary.model_dump(),
        inspections=[dict(i) for i in inspections],
        recent_updates=[dict(u) for u in updates],
        nearby_hazards=hctx_raw["intersecting_events"] + hctx_raw["nearby_events"],
        model_indicators=[dict(m) for m in indicators],
    )


async def recalculate_all_scores(trigger: str = "event_update") -> int:
    rows = await db.fetch("SELECT * FROM shelters")
    for r in rows:
        await score_shelter_by_row(dict(r), persist=True, trigger=trigger)
    return len(rows)
