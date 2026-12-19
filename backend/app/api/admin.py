"""Role-protected administrative API endpoints with full audit trail and real-time broadcasts.

Permission levels:
- field_operator: update occupancy/facilities, report road conditions, submit inspection reports
- verifier: verify/reject shelters & inspections
- admin: create shelters, bulk CSV/GeoJSON import, report official disasters, trigger ingestion, view audit log
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status

from app.core.audit import record_audit
from app.core.cache import geo_cache
from app.core.security import client_ip, require_role
from app.data_ingestion.manager import run_all_connectors
from app.database import db
from app.realtime.hub import hub
from app.recommendation.service import _row_to_summary, recalculate_all_scores, score_shelter_by_row
from app.schemas.api import (
    AdminReservationStatusRequest,
    DisasterEventCreate,
    RoadConditionCreate,
    ShelterCreate,
    ShelterUpdateRequest,
    SupplyInventoryPatchRequest,
)
from app.services.shelter_import import import_shelters_bytes
from app.services.storage import save_upload

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/shelters")
async def list_admin_shelters(
    limit: int = Query(150, ge=1, le=500),
    actor=Depends(require_role("field_operator")),
):
    """Return all shelters in the database (regardless of map viewport) with fast DSSI evaluation."""
    from app.recommendation.engine import HazardContext, evaluate_shelter

    rows = await db.fetch("SELECT * FROM shelters ORDER BY updated_at DESC LIMIT $1", limit)
    out = []
    for r in rows:
        d = dict(r)
        sc = evaluate_shelter(d, HazardContext())
        out.append(_row_to_summary(d, sc).model_dump(mode="json"))
    return out


@router.post("/shelters", status_code=status.HTTP_201_CREATED)
async def create_shelter(
    request: Request,
    body: ShelterCreate,
    actor=Depends(require_role("admin")),
):
    is_demo = body.verification_status == "demonstration"
    now = datetime.now(timezone.utc)
    async with db.transaction() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO shelters (
                name, latitude, longitude, address, shelter_type,
                total_capacity, current_occupancy, occupancy_updated_at,
                operational_status, structural_verification,
                medical_facilities, food_availability, water_availability,
                electricity_availability, sanitation, facilities_updated_at,
                accessibility_information, wheelchair_accessible,
                contact_person, contact_phone, contact_email,
                source, verification_status, is_demo, last_verified_at, verified_by
            ) VALUES (
                $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26
            )
            RETURNING *
            """,
            body.name, body.latitude, body.longitude, body.address, body.shelter_type,
            body.total_capacity, body.current_occupancy, now if body.current_occupancy is not None else None,
            body.operational_status, body.structural_verification,
            body.medical_facilities, body.food_availability, body.water_availability,
            body.electricity_availability, body.sanitation, now,
            body.accessibility_information, body.wheelchair_accessible,
            body.contact_person or "Shelter Coordinator", body.contact_phone or "112 / 1078", body.contact_email,
            body.source, body.verification_status, is_demo,
            now if body.verification_status in ("official", "verified") else None,
            actor["user_id"] if body.verification_status in ("official", "verified") else None,
        )
        await record_audit(
            actor=actor,
            action="shelter_create",
            entity_type="shelter",
            entity_id=row["shelter_id"],
            after_state=body.model_dump(mode="json"),
            ip_address=client_ip(request),
            conn=conn,
        )

    score, _ = await score_shelter_by_row(dict(row), persist=True, trigger="admin_create")
    await hub.broadcast("shelter_created", {
        "shelter_id": row["shelter_id"],
        "name": row["name"],
        "eligibility_status": score.eligibility_status,
        "suitability_score": score.suitability_score,
    })
    return {"shelter_id": row["shelter_id"], "name": row["name"], "score": score.model_dump(mode="json")}


@router.post("/shelters/{shelter_id}/update")
async def update_shelter(
    shelter_id: int,
    request: Request,
    body: ShelterUpdateRequest,
    actor=Depends(require_role("field_operator")),
):
    existing = await db.fetchrow("SELECT * FROM shelters WHERE shelter_id = $1", shelter_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Shelter not found")

    # Only verifier/admin may change verification_status or structural_verification
    if (body.verification_status is not None or body.structural_verification is not None) and actor["role"] == "field_operator":
        raise HTTPException(status_code=403, detail="Only verifiers or admins can change verification or structural status")

    # Optimistic concurrency guard: prevent silent overwrites when two operators edit concurrently
    if body.expected_updated_at is not None and existing["updated_at"] is not None:
        exp = body.expected_updated_at if body.expected_updated_at.tzinfo else body.expected_updated_at.replace(tzinfo=timezone.utc)
        cur = existing["updated_at"] if existing["updated_at"].tzinfo else existing["updated_at"].replace(tzinfo=timezone.utc)
        if (cur - exp).total_seconds() > 1.0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Conflict: this shelter was modified by another operator since you loaded it. Refresh and retry.",
            )

    updates = body.model_dump(exclude_none=True, exclude={"note", "expected_updated_at"})
    if not updates:
        raise HTTPException(status_code=400, detail="No fields supplied to update")

    now = datetime.now(timezone.utc)
    if "current_occupancy" in updates:
        updates["occupancy_updated_at"] = now
    if any(k in updates for k in ("medical_facilities", "food_availability", "water_availability", "electricity_availability", "sanitation")):
        updates["facilities_updated_at"] = now
    if "verification_status" in updates:
        updates["is_demo"] = updates["verification_status"] == "demonstration"
        if updates["verification_status"] in ("official", "verified"):
            updates["last_verified_at"] = now
            updates["verified_by"] = actor["user_id"]

    cols = list(updates.keys())
    set_clause = ", ".join(f"{c} = ${i + 2}" for i, c in enumerate(cols))
    vals = [updates[c] for c in cols]

    before_snapshot = {k: existing[k] for k in cols if k in existing}
    before_score, _ = await score_shelter_by_row(dict(existing))

    async with db.transaction() as conn:
        updated = await conn.fetchrow(
            f"UPDATE shelters SET {set_clause} WHERE shelter_id = $1 RETURNING *",
            shelter_id, *vals,
        )
        await conn.execute(
            """
            INSERT INTO shelter_updates (
                shelter_id, occupancy, operational_status, food_status, water_status, medical_status, note, updated_by
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            """,
            shelter_id,
            updated["current_occupancy"],
            updated["operational_status"],
            updated["food_availability"],
            updated["water_availability"],
            updated["medical_facilities"],
            body.note,
            actor["user_id"],
        )
        await record_audit(
            actor=actor,
            action="shelter_update",
            entity_type="shelter",
            entity_id=shelter_id,
            before_state={k: str(v) for k, v in before_snapshot.items()},
            after_state={k: str(v) for k, v in updates.items()},
            ip_address=client_ip(request),
            conn=conn,
        )

    after_score, _ = await score_shelter_by_row(dict(updated), persist=True, trigger="admin_update")

    # Broadcast meaningful updates (and explicitly flag if shelter became ineligible)
    became_ineligible = (
        before_score.eligibility_status in ("eligible", "eligible_with_caution")
        and after_score.eligibility_status == "ineligible"
    )
    await hub.broadcast("shelter_updated", {
        "shelter_id": shelter_id,
        "name": updated["name"],
        "operational_status": updated["operational_status"],
        "eligibility_status": after_score.eligibility_status,
        "suitability_score": after_score.suitability_score,
        "became_ineligible": became_ineligible,
        "critical_flags": after_score.critical_flags,
    })

    return {
        "shelter_id": shelter_id,
        "name": updated["name"],
        "became_ineligible": became_ineligible,
        "score": after_score.model_dump(mode="json"),
    }


@router.delete("/shelters/{shelter_id}")
async def delete_shelter(
    shelter_id: int,
    request: Request,
    actor=Depends(require_role("admin")),
):
    """Permanently delete a shelter record (admin only) with immutable audit log and live broadcast."""
    async with db.transaction() as conn:
        existing = await conn.fetchrow("SELECT shelter_id, name, source, verification_status FROM shelters WHERE shelter_id = $1", shelter_id)
        if not existing:
            raise HTTPException(status_code=404, detail="Shelter not found")
        await conn.execute("DELETE FROM shelters WHERE shelter_id = $1", shelter_id)
        await record_audit(
            actor=actor,
            action="shelter_deleted",
            entity_type="shelter",
            entity_id=shelter_id,
            before_state=dict(existing),
            ip_address=client_ip(request),
            conn=conn,
        )

    await hub.broadcast("shelter_deleted", {"shelter_id": shelter_id, "name": existing["name"]})
    return {"deleted": True, "shelter_id": shelter_id, "name": existing["name"]}


@router.post("/simulation/reset")
async def reset_simulations(
    request: Request,
    actor=Depends(require_role("admin")),
):
    """Remove all clearly-labelled simulated disaster events and simulated road closures."""
    async with db.transaction() as conn:
        ev_del = await conn.fetch("DELETE FROM disaster_events WHERE is_simulated = TRUE RETURNING event_id")
        rd_del = await conn.fetch("DELETE FROM road_conditions WHERE is_simulated = TRUE RETURNING road_id")
        await record_audit(
            actor=actor,
            action="simulation_reset",
            entity_type="simulation",
            entity_id="all",
            after_state={"deleted_events": len(ev_del), "deleted_roads": len(rd_del)},
            ip_address=client_ip(request),
            conn=conn,
        )

    recalculated = await recalculate_all_scores(trigger="simulation_reset")
    await hub.broadcast("simulation_reset", {
        "deleted_events": len(ev_del),
        "deleted_roads": len(rd_del),
        "recalculated_shelters": recalculated,
    })
    return {"deleted_events": len(ev_del), "deleted_roads": len(rd_del), "recalculated_shelters": recalculated}


@router.post("/shelters/{shelter_id}/inspections", status_code=status.HTTP_201_CREATED)
async def upload_inspection(
    shelter_id: int,
    request: Request,
    inspection_authority: str = Form(...),
    structural_status: str = Form(...),
    inspection_date: str = Form(...),
    notes: str | None = Form(None),
    document: UploadFile | None = File(None),
    actor=Depends(require_role("verifier")),
):
    if structural_status not in ("verified_safe", "minor_damage", "unsafe", "pending"):
        raise HTTPException(status_code=400, detail="Invalid structural_status")
    exists = await db.fetchval("SELECT 1 FROM shelters WHERE shelter_id = $1", shelter_id)
    if not exists:
        raise HTTPException(status_code=404, detail="Shelter not found")

    doc_uri, doc_sha = (await save_upload(document, subdir="inspections")) if document else (None, None)
    insp_date = None
    raw_date = inspection_date.strip().split("T")[0]
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%d-%m-%Y"):
        try:
            insp_date = datetime.strptime(raw_date, fmt).date()
            break
        except ValueError:
            continue
    if insp_date is None:
        raise HTTPException(
            status_code=400,
            detail="Invalid inspection_date format. Use YYYY-MM-DD (e.g., 2026-12-19).",
        )

    async with db.transaction() as conn:
        insp_id = await conn.fetchval(
            """
            INSERT INTO shelter_inspections (
                shelter_id, inspection_authority, structural_status, inspection_date,
                verification_document, document_sha256, verification_status, notes, submitted_by, verified_by
            ) VALUES ($1,$2,$3,$4,$5,$6,'verified',$7,$8,$8)
            RETURNING inspection_id
            """,
            shelter_id, inspection_authority, structural_status, insp_date, doc_uri, doc_sha, notes, actor["user_id"],
        )
        updated = await conn.fetchrow(
            """
            UPDATE shelters
            SET structural_verification = $2, last_verified_at = now(), verified_by = $3
            WHERE shelter_id = $1
            RETURNING *
            """,
            shelter_id, structural_status, actor["user_id"],
        )
        await record_audit(
            actor=actor,
            action="inspection_recorded",
            entity_type="shelter",
            entity_id=shelter_id,
            after_state={"inspection_id": insp_id, "structural_status": structural_status, "document": doc_uri},
            ip_address=client_ip(request),
            conn=conn,
        )

    score, _ = await score_shelter_by_row(dict(updated), persist=True, trigger="inspection")
    await hub.broadcast("shelter_updated", {
        "shelter_id": shelter_id,
        "name": updated["name"],
        "eligibility_status": score.eligibility_status,
        "suitability_score": score.suitability_score,
        "became_ineligible": score.eligibility_status == "ineligible",
        "critical_flags": score.critical_flags,
    })
    return {"inspection_id": insp_id, "document_uri": doc_uri, "score": score.model_dump(mode="json")}


@router.post("/shelters/import")
async def import_shelters(
    request: Request,
    file: UploadFile = File(...),
    verification_status: str = Form("unverified"),
    actor=Depends(require_role("admin")),
):
    raw = await file.read()
    try:
        res = await import_shelters_bytes(
            raw,
            file.filename or "import.csv",
            verification_status=verification_status,
            actor=actor,
            ip_address=client_ip(request),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    await recalculate_all_scores(trigger="bulk_import")
    await hub.broadcast("shelters_imported", res)
    return res


@router.post("/roads", status_code=status.HTTP_201_CREATED)
async def report_road_condition(
    request: Request,
    body: RoadConditionCreate,
    actor=Depends(require_role("field_operator")),
):
    if body.is_official and actor["role"] not in ("verifier", "admin"):
        raise HTTPException(status_code=403, detail="Only verifiers or admins can mark road reports as official")
    expires = datetime.now(timezone.utc) + timedelta(hours=body.expires_hours) if body.expires_hours else None
    source = "admin_manual" if actor["role"] in ("verifier", "admin") else "field_report"

    async with db.transaction() as conn:
        road_id = await conn.fetchval(
            """
            INSERT INTO road_conditions (
                geometry, road_name, accessibility_status, hazard_type, description,
                source, is_official, is_simulated, reported_by, expires_at
            ) VALUES (
                ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography,
                $2,$3,$4,$5,$6,$7,$8,$9,$10
            )
            RETURNING road_id
            """,
            json.dumps(body.geometry_geojson),
            body.road_name, body.accessibility_status, body.hazard_type, body.description,
            source, body.is_official, body.is_simulated, actor["user_id"], expires,
        )
        await record_audit(
            actor=actor,
            action="road_condition_reported",
            entity_type="road_condition",
            entity_id=road_id,
            after_state=body.model_dump(mode="json"),
            ip_address=client_ip(request),
            conn=conn,
        )

    await recalculate_all_scores(trigger="road_update")
    await hub.broadcast("road_condition_updated", {
        "road_id": road_id,
        "road_name": body.road_name,
        "accessibility_status": body.accessibility_status,
        "hazard_type": body.hazard_type,
    })
    return {"road_id": road_id, "accessibility_status": body.accessibility_status}


@router.post("/disasters", status_code=status.HTTP_201_CREATED)
async def report_disaster_event(
    request: Request,
    body: DisasterEventCreate,
    actor=Depends(require_role("admin")),
):
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=body.expires_hours)
    geom_str = json.dumps(body.geometry_geojson) if body.geometry_geojson else None
    gtype = (body.geometry_geojson or {}).get("type", "")
    gkind = (
        ("official_polygon" if body.is_official else "reported_polygon") if "Polygon" in gtype
        else ("official_point" if body.is_official else "reported_point") if gtype == "Point"
        else "reported_line" if "Line" in gtype else "none"
    )
    src_event_id = f"admin-{int(now.timestamp() * 1000)}"

    async with db.transaction() as conn:
        event_id = await conn.fetchval(
            """
            INSERT INTO disaster_events (
                disaster_type, event_kind, severity, title, description, area_description,
                affected_geometry, geometry_kind, source, source_event_id,
                sender, is_official, is_simulated, reported_at, expires_at, confidence, created_by
            ) VALUES (
                $1,$2,$3,$4,$5,$6,
                CASE WHEN $7::text IS NOT NULL THEN ST_SetSRID(ST_GeomFromGeoJSON($7), 4326)::geography ELSE NULL END,
                $8,'admin_manual',$9,$10,$11,$12,$13,$14,$15,$16
            )
            RETURNING event_id
            """,
            body.disaster_type, body.event_kind, body.severity, body.title, body.description, body.area_description,
            geom_str, gkind, src_event_id, actor["email"], body.is_official, body.is_simulated,
            now, expires, body.confidence, actor["user_id"],
        )
        await record_audit(
            actor=actor,
            action="disaster_event_reported",
            entity_type="disaster_event",
            entity_id=event_id,
            after_state=body.model_dump(mode="json"),
            ip_address=client_ip(request),
            conn=conn,
        )

    recalculated = await recalculate_all_scores(trigger="disaster_event")
    geo_cache.invalidate_prefix()
    await hub.broadcast("disaster_event_created", {
        "event_id": event_id,
        "disaster_type": body.disaster_type,
        "severity": body.severity,
        "title": body.title,
        "recalculated_shelters": recalculated,
    })
    return {"event_id": event_id, "recalculated_shelters": recalculated}


@router.post("/ingestion/run")
async def trigger_ingestion(
    request: Request,
    include_overpass: bool = Query(False),
    actor=Depends(require_role("admin")),
):
    results = await run_all_connectors(include_overpass=include_overpass)
    recalculated = await recalculate_all_scores(trigger="manual_ingestion")
    await record_audit(
        actor=actor,
        action="ingestion_triggered",
        entity_type="data_sources",
        entity_id="all",
        after_state={"results": results, "recalculated": recalculated},
        ip_address=client_ip(request),
    )
    await hub.broadcast("feeds_refreshed", {"results": results, "recalculated_shelters": recalculated})
    return {"results": results, "recalculated_shelters": recalculated}


@router.get("/audit-log")
async def get_audit_log(
    limit: int = Query(50, ge=1, le=200),
    actor=Depends(require_role("admin")),
):
    rows = await db.fetch(
        """
        SELECT audit_id, actor_email, action, entity_type, entity_id,
               before_state, after_state, ip_address, created_at
        FROM audit_log
        ORDER BY created_at DESC
        LIMIT $1
        """,
        limit,
    )
    return [dict(r) for r in rows]


@router.get("/score-history/{shelter_id}")
async def get_score_history(
    shelter_id: int,
    limit: int = Query(20, ge=1, le=100),
    actor=Depends(require_role("field_operator")),
):
    rows = await db.fetch(
        """
        SELECT score_id, suitability_score, confidence_score, eligibility_status,
               risk_classification, scoring_breakdown, weights_version, trigger, calculated_at
        FROM shelter_scores
        WHERE shelter_id = $1
        ORDER BY calculated_at DESC
        LIMIT $2
        """,
        shelter_id, limit,
    )
    return [dict(r) for r in rows]


def _mask_contact_pii(contact: str | None) -> str:
    if not contact or contact.startswith("Anonymous"):
        return contact or "Anonymous"
    s = contact.strip()
    if "@" in s:
        user, dom = s.split("@", 1)
        return f"{user[:2]}••••@{dom}"
    if len(s) <= 4:
        return "••••"
    return f"{'•' * max(4, len(s) - 4)}{s[-4:]}"


@router.get("/reservations")
async def list_admin_reservations(
    status_filter: str | None = Query(None, pattern="^(coming|arrived|cancelled)$"),
    reveal_pii: bool = Query(False),
    limit: int = Query(100, ge=1, le=300),
    actor=Depends(require_role("field_operator")),
):
    if status_filter:
        rows = await db.fetch(
            """
            SELECT r.*, s.name AS shelter_name, s.operational_status AS shelter_status,
                   s.current_occupancy, s.total_capacity
            FROM shelter_reservations r
            JOIN shelters s ON s.shelter_id = r.shelter_id
            WHERE r.status = $1
            ORDER BY r.created_at DESC
            LIMIT $2
            """,
            status_filter, limit,
        )
    else:
        rows = await db.fetch(
            """
            SELECT r.*, s.name AS shelter_name, s.operational_status AS shelter_status,
                   s.current_occupancy, s.total_capacity
            FROM shelter_reservations r
            JOIN shelters s ON s.shelter_id = r.shelter_id
            ORDER BY r.created_at DESC
            LIMIT $1
            """,
            limit,
        )
    out = []
    for r in rows:
        d = dict(r)
        if not reveal_pii:
            d["contact_id"] = _mask_contact_pii(d.get("contact_id"))
        out.append(d)
    return out


@router.post("/reservations/{reservation_id}/status")
async def update_admin_reservation_status(
    reservation_id: int,
    request: Request,
    body: AdminReservationStatusRequest,
    actor=Depends(require_role("field_operator")),
):
    async with db.transaction() as conn:
        res = await conn.fetchrow(
            "SELECT * FROM shelter_reservations WHERE reservation_id = $1 FOR UPDATE",
            reservation_id,
        )
        if not res:
            raise HTTPException(status_code=404, detail="Reservation not found")

        prev_status = res["status"]
        sh = await conn.fetchrow("SELECT * FROM shelters WHERE shelter_id = $1 FOR UPDATE", res["shelter_id"])

        updated_res = await conn.fetchrow(
            """
            UPDATE shelter_reservations
            SET status = $2,
                cancel_reason = CASE WHEN $2 = 'cancelled' THEN COALESCE($3, 'Cancelled by administrator') ELSE cancel_reason END,
                cancelled_at = CASE WHEN $2 = 'cancelled' THEN now() ELSE cancelled_at END
            WHERE reservation_id = $1
            RETURNING *
            """,
            reservation_id, body.status, body.reason,
        )

        # Adjust occupancy if transitioning into or out of cancelled
        new_occ = sh["current_occupancy"]
        new_sh_status = sh["operational_status"]
        if new_occ is not None:
            if prev_status != "cancelled" and body.status == "cancelled":
                new_occ = max(0, new_occ - res["party_size"])
                if new_sh_status == "full" and sh["total_capacity"] and new_occ < sh["total_capacity"]:
                    new_sh_status = "open"
            elif prev_status == "cancelled" and body.status != "cancelled":
                new_occ = new_occ + res["party_size"]
                if sh["total_capacity"] and new_occ >= sh["total_capacity"]:
                    new_sh_status = "full"

        updated_sh = await conn.fetchrow(
            """
            UPDATE shelters
            SET current_occupancy = $2,
                occupancy_updated_at = now(),
                operational_status = $3
            WHERE shelter_id = $1
            RETURNING *
            """,
            sh["shelter_id"], new_occ, new_sh_status,
        )

        await record_audit(
            actor=actor,
            action="reservation_status_updated",
            entity_type="reservation",
            entity_id=reservation_id,
            before_state={"status": prev_status},
            after_state={"status": body.status, "booking_code": res["booking_code"]},
            ip_address=client_ip(request),
            conn=conn,
        )

    score, _ = await score_shelter_by_row(dict(updated_sh), persist=True, trigger="admin_reservation_status")
    await hub.broadcast("reservation_status_updated", {
        "reservation_id": reservation_id,
        "booking_code": updated_res["booking_code"],
        "shelter_id": updated_sh["shelter_id"],
        "shelter_name": updated_sh["name"],
        "user_name": updated_res["user_name"],
        "party_size": updated_res["party_size"],
        "status": body.status,
        "current_occupancy": updated_sh["current_occupancy"],
        "suitability_score": score.suitability_score,
    })
    return {"reservation_id": reservation_id, "status": body.status, "booking_code": updated_res["booking_code"]}


@router.post("/simulate/cascade")
async def simulate_crisis_cascade(
    request: Request,
    actor=Depends(require_role("field_operator")),
):
    """One-click stage demo: triggers a realistic Cyclone + Flood cascade on demonstration shelters
    so judges can watch live DSSI safety overrides, overcrowding redistribution, and route diversion."""
    demos = await db.fetch(
        """
        SELECT shelter_id, name, latitude, longitude, total_capacity, current_occupancy
        FROM shelters
        WHERE is_demo = TRUE AND operational_status IN ('open', 'limited')
        ORDER BY shelter_id ASC
        LIMIT 3
        """
    )
    if not demos:
        raise HTTPException(status_code=404, detail="No demonstration shelters available for cascade simulation.")

    primary = demos[0]
    secondary = demos[1] if len(demos) > 1 else None
    lat, lon = float(primary["latitude"]), float(primary["longitude"])

    # 1. Inject simulated Extreme Flood polygon directly over primary shelter
    d = 0.008
    flood_poly = {
        "type": "Polygon",
        "coordinates": [[
            [lon - d, lat - d],
            [lon + d, lat - d],
            [lon + d, lat + d],
            [lon - d, lat + d],
            [lon - d, lat - d],
        ]],
    }
    ev = await db.fetchrow(
        """
        INSERT INTO disaster_events (
            disaster_type, event_kind, severity, title, description, area_description,
            affected_geometry, geometry_kind, source, source_event_id, is_official, is_simulated,
            reported_at, expires_at, confidence
        ) VALUES (
            'flood', 'warning', 'extreme',
            $1,
            'Simulated Cyclone + Flash Flood Surge covering shelter perimeter for live crisis demonstration.',
            'Simulated Crisis Zone',
            ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography,
            'reported_polygon',
            'admin_manual',
            $3,
            FALSE, TRUE,
            now(), now() + interval '4 hours', 0.90
        )
        RETURNING event_id, title
        """,
        f"[SIMULATED] Flash Flood Surge over {primary['name']}",
        json.dumps(flood_poly),
        f"sim-cascade-{int(datetime.now(timezone.utc).timestamp())}-{primary['shelter_id']}",
    )

    # 2. Mark primary shelter's access road impassable
    road_line = {
        "type": "LineString",
        "coordinates": [[lon - 0.003, lat - 0.002], [lon + 0.003, lat + 0.002]],
    }
    rd = await db.fetchrow(
        """
        INSERT INTO road_conditions (
            road_name, geometry, accessibility_status, hazard_type, description,
            source, is_official, is_simulated, expires_at
        ) VALUES (
            $1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography,
            'impassable', 'flooding',
            'Simulated floodwater submerging primary access corridor.',
            'admin_manual',
            FALSE, TRUE, now() + interval '4 hours'
        )
        RETURNING road_id, road_name
        """,
        f"[SIMULATED] Flooded Access Road — {primary['name']}",
        json.dumps(road_line),
    )

    # 3. Push secondary shelter to ~95% capacity to showcase Intelligent Redistribution
    sec_msg = ""
    if secondary and secondary["total_capacity"]:
        cap = int(secondary["total_capacity"])
        surge_occ = max(int(cap * 0.95), cap - 5)
        await db.execute(
            """
            UPDATE shelters
            SET current_occupancy = $2,
                operational_status = 'limited',
                occupancy_updated_at = now()
            WHERE shelter_id = $1
            """,
            secondary["shelter_id"],
            surge_occ,
        )
        sec_msg = f" {secondary['name']} surged to {surge_occ}/{cap} (95% full)."

    await record_audit(
        actor=actor,
        action="simulate_crisis_cascade",
        entity_type="disaster_event",
        entity_id=ev["event_id"],
        before_state=None,
        after_state={"event_id": ev["event_id"], "road_id": rd["road_id"], "primary_shelter": primary["name"]},
        ip_address=client_ip(request),
    )
    geo_cache.invalidate_prefix()
    await hub.broadcast("disaster_event_created", {
        "event_id": ev["event_id"],
        "title": ev["title"],
        "severity": "extreme",
        "is_simulated": True,
    })

    return {
        "status": "cascade_active",
        "event_id": ev["event_id"],
        "road_id": rd["road_id"],
        "summary": (
            f"Cyclone + Flood Cascade active: {primary['name']} inundated & access road impassable.{sec_msg} "
            "Switch to Map view to see live DSSI safety override & automatic re-routing."
        ),
    }


@router.post("/simulate/reset-all")
async def reset_all_simulations_and_demo_baselines(
    request: Request,
    actor=Depends(require_role("field_operator")),
):
    """Remove all simulated hazards/roads and restore baseline occupancies on core demonstration shelters."""
    ev_del = await db.execute("DELETE FROM disaster_events WHERE is_simulated = TRUE")
    rd_del = await db.execute("DELETE FROM road_conditions WHERE is_simulated = TRUE")

    baselines = [
        ("[DEMO] Unit-6 Multipurpose Cyclone & Flood Shelter", "open", 210, 600, "staffed_clinic", "adequate", "adequate"),
        ("[DEMO] Saheed Nagar Community Relief Centre", "limited", 305, 350, "first_aid", "limited", "adequate"),
        ("[DEMO] Old Town Low-Lying School Shelter (Closed - Structural)", "closed", 0, 250, "none", "none", "none"),
        ("[DEMO] Khandagiri High-Ground Relief Complex", "open", 180, 800, "staffed_clinic", "adequate", "adequate"),
        ("[DEMO] Rasulgarh Transit Relief Camp (At Capacity)", "full", 300, 300, "first_aid", "limited", "adequate"),
        ("[DEMO] Puri Coastal Cyclone Shelter #4", "open", 290, 500, "first_aid", "adequate", "adequate"),
        ("[DEMO] Cuttack Riverfront Flood Shelter", "open", 120, 450, "first_aid", "adequate", "adequate"),
    ]
    for name, op, occ, cap, med, food, water in baselines:
        await db.execute(
            """
            UPDATE shelters
            SET operational_status = $2,
                current_occupancy = $3,
                total_capacity = $4,
                medical_facilities = $5,
                food_availability = $6,
                water_availability = $7,
                occupancy_updated_at = now(),
                facilities_updated_at = now()
            WHERE name = $1 AND is_demo = TRUE
            """,
            name, op, occ, cap, med, food, water,
        )

    await record_audit(
        actor=actor,
        action="simulate_reset_all",
        entity_type="system",
        entity_id=None,
        before_state=None,
        after_state={"deleted_events": ev_del, "deleted_roads": rd_del, "demo_baselines_restored": True},
        ip_address=client_ip(request),
    )
    geo_cache.invalidate_prefix()
    await hub.broadcast("feeds_refreshed", {"reset_simulations": True})
    return {
        "status": "reset_complete",
        "deleted_events": ev_del,
        "deleted_roads": rd_del,
        "summary": "All simulated hazards & road closures removed and core demonstration shelter baselines restored.",
    }


@router.get("/reports/pending")
async def list_pending_citizen_reports(
    actor=Depends(require_role("field_operator")),
):
    """List unverified citizen field hazard reports awaiting administrator verification."""
    rows = await db.fetch(
        """
        SELECT road_id, road_name, accessibility_status, hazard_type, description,
               source, is_official, last_updated, expires_at,
               ST_Y(ST_Centroid(geometry::geometry)) AS latitude,
               ST_X(ST_Centroid(geometry::geometry)) AS longitude
        FROM road_conditions
        WHERE source = 'field_report' AND is_official = FALSE
          AND (expires_at IS NULL OR expires_at > now())
        ORDER BY last_updated DESC
        LIMIT 100
        """
    )
    return [dict(r) for r in rows]


@router.post("/reports/{road_id}/verify")
async def verify_citizen_report(
    road_id: int,
    request: Request,
    decision: str = Query(..., pattern="^(approve|reject)$"),
    actor=Depends(require_role("field_operator")),
):
    """Approve (upgrade to official verified road hazard) or Reject (remove) a citizen field report."""
    row = await db.fetchrow("SELECT * FROM road_conditions WHERE road_id = $1", road_id)
    if not row:
        raise HTTPException(status_code=404, detail="Citizen report not found")

    if decision == "approve":
        updated = await db.fetchrow(
            """
            UPDATE road_conditions
            SET is_official = TRUE, source = 'admin_manual', last_updated = now(),
                expires_at = now() + interval '24 hours'
            WHERE road_id = $1
            RETURNING road_id, road_name, accessibility_status, hazard_type, is_official
            """,
            road_id,
        )
        await record_audit(
            actor=actor,
            action="citizen_report_approved",
            entity_type="road_condition",
            entity_id=road_id,
            before_state={"source": row["source"], "is_official": row["is_official"]},
            after_state={"source": "admin_manual", "is_official": True},
            ip_address=client_ip(request),
        )
        geo_cache.invalidate_prefix()
        await hub.broadcast("road_condition_updated", dict(updated))
        return {"status": "approved", "road_id": road_id}

    await db.execute("DELETE FROM road_conditions WHERE road_id = $1", road_id)
    await record_audit(
        actor=actor,
        action="citizen_report_rejected",
        entity_type="road_condition",
        entity_id=road_id,
        before_state={"road_name": row["road_name"], "hazard_type": row["hazard_type"]},
        after_state={"deleted": True},
        ip_address=client_ip(request),
    )
    geo_cache.invalidate_prefix()
    await hub.broadcast("feeds_refreshed", {"removed_road_id": road_id})
    return {"status": "rejected", "road_id": road_id}


# --- T1.1: Pre-seeded Demo Disaster Scenario (18 Bhubaneswar/Khurda Shelters) ------------

DEMO_SCENARIO_SHELTERS = [
    ("demo-scn-01", "[DEMO] Unit-6 Govt Multipurpose Cyclone Shelter", 20.2644, 85.8286, "multipurpose", 600, 210, "open", "verified_safe", "staffed_clinic", "adequate", "adequate", "adequate", "adequate", True, True, True, True, "official"),
    ("demo-scn-02", "[DEMO] Khandagiri High-Ground Relief Complex", 20.2569, 85.7792, "cyclone_shelter", 800, 180, "open", "verified_safe", "staffed_clinic", "adequate", "adequate", "adequate", "adequate", True, True, True, True, "official"),
    ("demo-scn-03", "[DEMO] Saheed Nagar Community Relief Centre", 20.2908, 85.8452, "community_hall", 350, 315, "limited", "verified_safe", "first_aid", "limited", "adequate", "adequate", "adequate", True, False, True, True, "verified"),
    ("demo-scn-04", "[DEMO] Old Town Low-Lying School (Closed - Structural)", 20.2412, 85.8345, "school", 250, 0, "closed", "unsafe", "none", "none", "none", "none", "none", False, False, False, False, "official"),
    ("demo-scn-05", "[DEMO] Rasulgarh Transit Relief Camp (At Capacity)", 20.2935, 85.8620, "relief_camp", 300, 300, "full", "verified_safe", "first_aid", "limited", "limited", "adequate", "limited", False, False, True, False, "verified"),
    ("demo-scn-06", "[DEMO] Patia Public Assembly Hall (Unverified)", 20.3533, 85.8266, "assembly_point", 220, 40, "open", "pending", "none", "limited", "adequate", "limited", "limited", None, False, False, False, "unverified"),
    ("demo-scn-07", "[DEMO] Jayadev Vihar Indoor Sports Complex", 20.3012, 85.8214, "stadium", 700, 240, "open", "verified_safe", "staffed_clinic", "adequate", "adequate", "adequate", "adequate", True, True, True, True, "official"),
    ("demo-scn-08", "[DEMO] Nayapalli Civic Centre Shelter", 20.2875, 85.8118, "community_hall", 400, 195, "open", "verified_safe", "first_aid", "adequate", "adequate", "adequate", "adequate", True, True, True, True, "verified"),
    ("demo-scn-09", "[DEMO] Chandrasekharpur Govt High School", 20.3254, 85.8178, "school", 450, 340, "limited", "minor_damage", "first_aid", "limited", "limited", "limited", "limited", False, False, True, True, "verified"),
    ("demo-scn-10", "[DEMO] Kalinga Nagar Cyclone Resilience Hub", 20.2478, 85.7582, "cyclone_shelter", 650, 110, "open", "verified_safe", "staffed_clinic", "adequate", "adequate", "adequate", "adequate", True, True, True, True, "official"),
    ("demo-scn-11", "[DEMO] Baramunda Bus Terminal Relief Wing", 20.2768, 85.7995, "multipurpose", 500, 455, "limited", "verified_safe", "first_aid", "limited", "adequate", "adequate", "limited", True, False, False, True, "verified"),
    ("demo-scn-12", "[DEMO] Laxmisagar Flood Relief Hall", 20.2682, 85.8548, "flood_shelter", 320, 290, "limited", "minor_damage", "none", "limited", "limited", "none", "limited", False, False, False, False, "verified"),
    ("demo-scn-13", "[DEMO] Mancheswar Industrial Relief Shelter", 20.3065, 85.8535, "multipurpose", 380, 145, "open", "verified_safe", "first_aid", "adequate", "adequate", "adequate", "adequate", True, True, False, True, "verified"),
    ("demo-scn-14", "[DEMO] Pokhariput Community Auditorium", 20.2495, 85.8058, "community_hall", 280, 95, "open", "verified_safe", "first_aid", "adequate", "adequate", "adequate", "adequate", True, True, True, True, "official"),
    ("demo-scn-15", "[DEMO] Sundarpada Low-Lying Relief School", 20.2238, 85.8180, "school", 200, 0, "closed", "unsafe", "none", "none", "none", "none", "none", False, False, False, False, "official"),
    ("demo-scn-16", "[DEMO] Infocity Tech Park Emergency Annex", 20.3442, 85.8065, "multipurpose", 550, 130, "open", "verified_safe", "staffed_clinic", "adequate", "adequate", "adequate", "adequate", True, True, True, True, "official"),
    ("demo-scn-17", "[DEMO] Raghunathpur Rural Relief Centre", 20.3620, 85.8412, "community_hall", 160, 65, "open", "pending", "none", "limited", "adequate", "limited", "limited", None, True, False, False, "unverified"),
    ("demo-scn-18", "[DEMO] Jatni / Khurda Highway Relief Camp", 20.1755, 85.7120, "relief_camp", 420, 150, "open", "verified_safe", "first_aid", "adequate", "adequate", "adequate", "adequate", True, True, True, True, "official"),
]


@router.post("/simulation/load-demo-scenario")
async def load_demo_disaster_scenario(
    request: Request,
    actor=Depends(require_role("field_operator")),
):
    """T1.1: One-click Bhubaneswar Cyclone & Flood Scenario (18 shelters, 4 hazards, 5 road closures, 3 reservations)."""
    import secrets as _secrets

    # Run all demo scenario inserts inside ONE transaction using executemany (~10x faster on serverless!)
    ts = int(datetime.now(timezone.utc).timestamp())
    hazards = [
        ("flood", "extreme", "[SIMULATED] Kuakhai–Daya River Extreme Flash Flood Zone", "Southeast Bhubaneswar / Old Town / Sundarpada",
         json.dumps({"type": "Polygon", "coordinates": [[[85.818, 20.222], [85.830, 20.214], [85.847, 20.213], [85.864, 20.219], [85.875, 20.231], [85.872, 20.244], [85.859, 20.252], [85.842, 20.251], [85.826, 20.246], [85.816, 20.235], [85.818, 20.222]]]}),
         f"demo-scn-ev-{ts}-0"),
        ("cyclone", "severe", "[SIMULATED] Severe Cyclonic Storm Landfall Corridor (115 km/h)", "Bhubaneswar–Puri Coastal Belt",
         json.dumps({"type": "Polygon", "coordinates": [[[85.798, 20.218], [85.818, 20.203], [85.848, 20.199], [85.876, 20.212], [85.891, 20.242], [85.887, 20.278], [85.869, 20.304], [85.838, 20.312], [85.808, 20.299], [85.792, 20.268], [85.791, 20.240], [85.798, 20.218]]]}),
         f"demo-scn-ev-{ts}-1"),
        ("flood", "severe", "[SIMULATED] Laxmisagar–Rasulgarh Urban Waterlogging Belt", "Central-East Bhubaneswar",
         json.dumps({"type": "Polygon", "coordinates": [[[85.847, 20.267], [85.858, 20.261], [85.870, 20.268], [85.873, 20.282], [85.866, 20.295], [85.854, 20.298], [85.845, 20.289], [85.843, 20.276], [85.847, 20.267]]]}),
         f"demo-scn-ev-{ts}-2"),
        ("landslide", "moderate", "[SIMULATED] Chandaka–Khandagiri Hill Slope Instability", "West Bhubaneswar Foothills",
         json.dumps({"type": "Polygon", "coordinates": [[[85.748, 20.282], [85.758, 20.274], [85.771, 20.278], [85.776, 20.291], [85.768, 20.303], [85.754, 20.305], [85.745, 20.294], [85.748, 20.282]]]}),
         f"demo-scn-ev-{ts}-3"),
    ]
    road_blocks = [
        ("[SIMULATED] Puri–Cuttack Rd (Kalpana Sq) — Submerged", json.dumps({"type": "LineString", "coordinates": [[85.838, 20.258], [85.848, 20.264]]}), "impassable", "flooding"),
        ("[SIMULATED] Rasulgarh–Vani Vihar NH16 Underpass — Flooded", json.dumps({"type": "LineString", "coordinates": [[85.854, 20.291], [85.864, 20.295]]}), "closed", "flooding"),
        ("[SIMULATED] Old Town Samantarapur Corridor — Fallen Trees", json.dumps({"type": "LineString", "coordinates": [[85.831, 20.238], [85.841, 20.244]]}), "impassable", "debris"),
        ("[SIMULATED] Laxmisagar Canal Road — Deep Waterlogging", json.dumps({"type": "LineString", "coordinates": [[85.851, 20.267], [85.859, 20.273]]}), "closed", "flooding"),
        ("[SIMULATED] Chandaka Forest Approach — Slope Mudslide", json.dumps({"type": "LineString", "coordinates": [[85.762, 20.285], [85.771, 20.292]]}), "restricted", "landslide"),
    ]
    shelter_params = [
        (
            ref, name, lat, lon, stype, cap, occ, status_v, struct_v,
            med, food, water, elec, sanit, wheel, pet, baby, elderly,
        )
        for (
            ref, name, lat, lon, stype, cap, occ, status_v, struct_v,
            med, food, water, elec, sanit, wheel, pet, baby, elderly,
            *_extra,
        ) in DEMO_SCENARIO_SHELTERS
    ]

    async with db.transaction() as conn:
        await conn.execute("DELETE FROM disaster_events WHERE is_simulated = TRUE")
        await conn.execute("DELETE FROM road_conditions WHERE is_simulated = TRUE")
        await conn.execute("DELETE FROM shelter_reservations WHERE booking_code LIKE 'DEM-%'")
        await conn.execute(
            """
            DELETE FROM shelters
            WHERE source_reference LIKE 'demo-scn-%'
               OR (is_demo = TRUE AND latitude BETWEEN 20.15 AND 20.40 AND longitude BETWEEN 85.68 AND 85.95)
            """
        )

        await conn.executemany(
            """
            INSERT INTO shelters (
                source_reference, name, latitude, longitude, address, shelter_type,
                total_capacity, current_occupancy, occupancy_updated_at, operational_status,
                structural_verification, medical_facilities, food_availability, water_availability,
                electricity_availability, sanitation, facilities_updated_at,
                wheelchair_accessible, pet_friendly, baby_friendly, elderly_friendly,
                contact_person, contact_phone, source, verification_status, is_demo
            ) VALUES (
                $1, $2, $3, $4, 'Bhubaneswar–Khurda Corridor, Odisha (Demo Scenario)', $5,
                $6, $7, now(), $8,
                $9, $10, $11, $12, $13, $14, now(),
                $15, $16, $17, $18,
                'Odisha Emergency Desk', '+91-674-2534177', 'demonstration', 'demonstration', TRUE
            )
            """,
            shelter_params,
        )

        id_rows = await conn.fetch(
            "SELECT shelter_id FROM shelters WHERE source_reference LIKE 'demo-scn-%' ORDER BY source_reference ASC"
        )
        shelter_ids = [int(r["shelter_id"]) for r in id_rows]
        created_or_updated = len(shelter_ids)

        if shelter_ids:
            await conn.execute(
                """
                INSERT INTO shelter_supply_inventory (shelter_id, resource_type, quantity, unit, last_restocked, updated_at)
                SELECT s.shelter_id, v.resource_type,
                       CASE
                           WHEN v.resource_type = 'food_kits' THEN CASE WHEN s.food_availability = 'adequate' THEN 380 WHEN s.food_availability = 'limited' THEN 45 ELSE 0 END
                           WHEN v.resource_type = 'water_liters' THEN CASE WHEN s.water_availability = 'adequate' THEN 1600 WHEN s.water_availability = 'limited' THEN 180 ELSE 0 END
                           WHEN v.resource_type = 'blankets' THEN CASE WHEN s.operational_status = 'open' THEN 300 WHEN s.operational_status = 'limited' THEN 40 ELSE 0 END
                           WHEN v.resource_type = 'medicine_kits' THEN CASE WHEN s.medical_facilities = 'staffed_clinic' THEN 90 WHEN s.medical_facilities = 'first_aid' THEN 22 ELSE 0 END
                           ELSE 0
                       END,
                       v.unit, now(), now()
                FROM shelters s
                CROSS JOIN (VALUES ('food_kits', 'kits'), ('water_liters', 'liters'), ('blankets', 'pcs'), ('medicine_kits', 'kits')) AS v(resource_type, unit)
                WHERE s.shelter_id = ANY($1::bigint[])
                ON CONFLICT (shelter_id, resource_type) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now()
                """,
                shelter_ids,
            )

        await conn.executemany(
            """
            INSERT INTO disaster_events (
                disaster_type, event_kind, severity, title, description, area_description,
                affected_geometry, geometry_kind, source, source_event_id, is_official, is_simulated,
                reported_at, expires_at, confidence
            ) VALUES (
                $1, 'warning', $2, $3, 'Pre-seeded Bhubaneswar Cyclone & Flood demonstration scenario.', $4,
                ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)::geography, 'reported_polygon',
                'admin_manual', $6, FALSE, TRUE, now(), now() + interval '7 days', 0.92
            )
            """,
            hazards,
        )

        await conn.executemany(
            """
            INSERT INTO road_conditions (
                road_name, geometry, accessibility_status, hazard_type, description,
                source, is_official, is_simulated, expires_at
            ) VALUES (
                $1, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography,
                $3, $4, 'Pre-seeded Bhubaneswar Cyclone demonstration road closure.',
                'admin_manual', FALSE, TRUE, now() + interval '7 days'
            )
            """,
            road_blocks,
        )

        demo_res_list = [
            (f"DEM-{_secrets.token_hex(2).upper()}", shelter_ids[0], "S. Mohanty Family (Demo)", "+91-9861001122", 4, "Elderly member + blood pressure meds"),
            (f"DEM-{_secrets.token_hex(2).upper()}", shelter_ids[1], "A. Patnaik Family (Demo)", "+91-9437003344", 6, "Infant + wheelchair access"),
            (f"DEM-{_secrets.token_hex(2).upper()}", shelter_ids[2], "Anonymous Evacuee (Demo)", "Anonymous (No PII Stored)", 2, "Pet carrier"),
        ] if len(shelter_ids) >= 3 else []
        if demo_res_list:
            await conn.executemany(
                """
                INSERT INTO shelter_reservations (
                    booking_code, shelter_id, user_name, contact_id, party_size, special_needs, status
                ) VALUES ($1, $2, $3, $4, $5, $6, 'coming')
                """,
                demo_res_list,
            )

    geo_cache.invalidate_prefix()
    await record_audit(
        actor=actor,
        action="load_demo_scenario",
        entity_type="system",
        entity_id="bhubaneswar_cyclone",
        before_state=None,
        after_state={"shelters": created_or_updated, "hazards": len(hazards), "roads": len(road_blocks), "reservations": len(demo_res_list)},
        ip_address=client_ip(request),
    )
    await hub.broadcast("scenario_loaded", {
        "scenario": "Bhubaneswar Cyclone & Flood Demo",
        "shelters": created_or_updated,
        "hazards": len(hazards),
        "roads": len(road_blocks),
    })
    return {
        "status": "scenario_loaded",
        "shelters_created": created_or_updated,
        "hazards_published": len(hazards),
        "roads_closed": len(road_blocks),
        "reservations_created": len(demo_res_list),
        "summary": f"Loaded Bhubaneswar Cyclone Demo Scenario: {created_or_updated} shelters, {len(hazards)} hazard zones, {len(road_blocks)} road closures, {len(demo_res_list)} reservations.",
    }


@router.post("/simulation/clear-demo-scenario")
async def clear_demo_disaster_scenario(
    request: Request,
    actor=Depends(require_role("field_operator")),
):
    """Clear simulated demo scenario records cleanly."""
    await db.execute("DELETE FROM disaster_events WHERE is_simulated = TRUE")
    await db.execute("DELETE FROM road_conditions WHERE is_simulated = TRUE")
    await db.execute("DELETE FROM shelters WHERE source_reference LIKE 'demo-scn-%'")
    await db.execute("DELETE FROM shelter_reservations WHERE booking_code LIKE 'DEM-%'")
    geo_cache.invalidate_prefix()
    await hub.broadcast("feeds_refreshed", {"cleared_demo_scenario": True})
    return {"status": "cleared", "summary": "Demo scenario records cleared and map restored."}


# --- T1.2: Admin SOS Active Alerts & Acknowledge -----------------------------------------

@router.get("/sos/active")
async def list_admin_active_sos(
    actor=Depends(require_role("field_operator")),
):
    """List active & recent SOS emergency broadcasts for Admin response."""
    rows = await db.fetch(
        """
        SELECT id, user_name, contact_id, latitude, longitude, party_size,
               medical_needs, message, status, created_at, acknowledged_at, acknowledged_by
        FROM sos_alerts
        WHERE created_at > now() - interval '24 hours'
        ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END, created_at DESC
        LIMIT 100
        """
    )
    return [dict(r) for r in rows]


@router.patch("/sos/{sos_id}/acknowledge")
async def acknowledge_sos_alert(
    sos_id: int,
    request: Request,
    actor=Depends(require_role("field_operator")),
):
    """Acknowledge an active citizen SOS — notifies citizen and all map clients live."""
    row = await db.fetchrow(
        """
        UPDATE sos_alerts
        SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2
        WHERE id = $1
        RETURNING id, user_name, latitude, longitude, party_size, status, acknowledged_at, acknowledged_by
        """,
        sos_id,
        actor.get("email", "admin"),
    )
    if not row:
        raise HTTPException(status_code=404, detail="SOS alert not found")
    await record_audit(
        actor=actor,
        action="sos_acknowledged",
        entity_type="sos_alert",
        entity_id=sos_id,
        before_state={"status": "pending"},
        after_state={"status": "acknowledged"},
        ip_address=client_ip(request),
    )
    await hub.broadcast("sos_acknowledged", {
        "id": sos_id,
        "status": "acknowledged",
        "acknowledged_by": actor.get("email", "admin"),
    })
    return dict(row)


# --- T2.3: Admin Supply Inventory Restock ------------------------------------------------

@router.patch("/shelters/{shelter_id}/inventory")
async def patch_shelter_inventory(
    shelter_id: int,
    request: Request,
    body: SupplyInventoryPatchRequest,
    actor=Depends(require_role("field_operator")),
):
    """Restock or update food kits, water liters, blankets, and medicine kits for a shelter."""
    valid_types = {"food_kits", "water_liters", "blankets", "medicine_kits"}
    default_units = {"food_kits": "kits", "water_liters": "liters", "blankets": "pcs", "medicine_kits": "kits"}
    updated_items = []
    for item in body.items:
        rtype = str(item.get("resource_type", ""))
        if rtype not in valid_types:
            continue
        qty = max(0, int(item.get("quantity", 0)))
        unit = str(item.get("unit") or default_units[rtype])
        row = await db.fetchrow(
            """
            INSERT INTO shelter_supply_inventory (shelter_id, resource_type, quantity, unit, last_restocked, updated_at)
            VALUES ($1, $2, $3, $4, now(), now())
            ON CONFLICT (shelter_id, resource_type) DO UPDATE SET
                quantity = EXCLUDED.quantity,
                last_restocked = now(),
                updated_at = now()
            RETURNING shelter_id, resource_type, quantity, unit, last_restocked, updated_at
            """,
            shelter_id, rtype, qty, unit,
        )
        updated_items.append(dict(row))

    geo_cache.invalidate_prefix()
    await record_audit(
        actor=actor,
        action="inventory_restocked",
        entity_type="shelter",
        entity_id=shelter_id,
        before_state=None,
        after_state={"items": [{k: str(v) for k, v in it.items()} for it in updated_items]},
        ip_address=client_ip(request),
    )
    await hub.broadcast("shelter_updated", {"shelter_id": shelter_id, "inventory_updated": True})
    return updated_items
