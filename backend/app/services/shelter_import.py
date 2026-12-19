"""CSV and GeoJSON shelter register importer for official or institutional datasets."""
from __future__ import annotations

import csv
import io
import json
from typing import Any

from app.core.audit import record_audit
from app.database import db

VALID_TYPES = {
    "cyclone_shelter", "flood_shelter", "multipurpose", "school",
    "community_hall", "relief_camp", "assembly_point", "hospital_annex",
    "religious_building", "stadium", "other", "unknown",
}
VALID_STATUS = {"open", "limited", "full", "closed", "unsafe", "standby", "unknown"}
VALID_STRUCT = {"verified_safe", "minor_damage", "unsafe", "pending", "unknown"}
VALID_MEDICAL = {"staffed_clinic", "first_aid", "none", "unknown"}
VALID_SUPPLY = {"adequate", "limited", "none", "unknown"}


def _clean_enum(val: Any, allowed: set[str], default: str = "unknown") -> str:
    if val is None:
        return default
    s = str(val).strip().lower().replace(" ", "_")
    return s if s in allowed else default


def _clean_int(val: Any) -> int | None:
    if val is None or str(val).strip() == "":
        return None
    try:
        n = int(float(val))
        return n if n >= 0 else None
    except (ValueError, TypeError):
        return None


def _parse_csv(raw: bytes) -> list[dict[str, Any]]:
    text = raw.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    rows = []
    for idx, r in enumerate(reader, start=1):
        lat = r.get("latitude") or r.get("lat")
        lon = r.get("longitude") or r.get("lon") or r.get("lng")
        name = (r.get("name") or "").strip()
        if not name or lat is None or lon is None:
            continue
        rows.append({
            "name": name,
            "latitude": float(lat),
            "longitude": float(lon),
            "address": (r.get("address") or "").strip() or None,
            "shelter_type": _clean_enum(r.get("shelter_type"), VALID_TYPES),
            "total_capacity": _clean_int(r.get("total_capacity") or r.get("capacity")),
            "current_occupancy": _clean_int(r.get("current_occupancy") or r.get("occupancy")),
            "operational_status": _clean_enum(r.get("operational_status"), VALID_STATUS),
            "structural_verification": _clean_enum(r.get("structural_verification"), VALID_STRUCT),
            "medical_facilities": _clean_enum(r.get("medical_facilities"), VALID_MEDICAL),
            "food_availability": _clean_enum(r.get("food_availability"), VALID_SUPPLY),
            "water_availability": _clean_enum(r.get("water_availability"), VALID_SUPPLY),
            "electricity_availability": _clean_enum(r.get("electricity_availability"), VALID_SUPPLY),
            "sanitation": _clean_enum(r.get("sanitation"), VALID_SUPPLY),
            "accessibility_information": (r.get("accessibility_information") or "").strip() or None,
            "source_reference": (r.get("source_reference") or r.get("id") or f"csv-row-{idx}").strip(),
        })
    return rows


def _parse_geojson(raw: bytes) -> list[dict[str, Any]]:
    doc = json.loads(raw.decode("utf-8-sig"))
    features = doc.get("features") if isinstance(doc, dict) else []
    rows = []
    for idx, feat in enumerate(features or [], start=1):
        geom = feat.get("geometry") or {}
        props = feat.get("properties") or {}
        if geom.get("type") != "Point":
            continue
        coords = geom.get("coordinates") or []
        if len(coords) < 2:
            continue
        name = str(props.get("name") or "").strip()
        if not name:
            continue
        rows.append({
            "name": name,
            "longitude": float(coords[0]),
            "latitude": float(coords[1]),
            "address": props.get("address"),
            "shelter_type": _clean_enum(props.get("shelter_type"), VALID_TYPES),
            "total_capacity": _clean_int(props.get("total_capacity") or props.get("capacity")),
            "current_occupancy": _clean_int(props.get("current_occupancy") or props.get("occupancy")),
            "operational_status": _clean_enum(props.get("operational_status"), VALID_STATUS),
            "structural_verification": _clean_enum(props.get("structural_verification"), VALID_STRUCT),
            "medical_facilities": _clean_enum(props.get("medical_facilities"), VALID_MEDICAL),
            "food_availability": _clean_enum(props.get("food_availability"), VALID_SUPPLY),
            "water_availability": _clean_enum(props.get("water_availability"), VALID_SUPPLY),
            "electricity_availability": _clean_enum(props.get("electricity_availability"), VALID_SUPPLY),
            "sanitation": _clean_enum(props.get("sanitation"), VALID_SUPPLY),
            "accessibility_information": props.get("accessibility_information"),
            "source_reference": str(props.get("source_reference") or feat.get("id") or f"geojson-{idx}"),
        })
    return rows


async def import_shelters_bytes(
    raw: bytes,
    filename: str,
    *,
    verification_status: str = "unverified",
    source: str = "official_import",
    actor: dict[str, Any] | None = None,
    ip_address: str | None = None,
) -> dict[str, Any]:
    if filename.lower().endswith(".csv"):
        records = _parse_csv(raw)
    elif filename.lower().endswith((".geojson", ".json")):
        records = _parse_geojson(raw)
    else:
        raise ValueError("Only .csv, .geojson, and .json files are supported")

    if verification_status not in ("official", "verified", "unverified"):
        verification_status = "unverified"

    imported = 0
    errors: list[str] = []
    async with db.transaction() as conn:
        for r in records:
            if not (-90 <= r["latitude"] <= 90 and -180 <= r["longitude"] <= 180):
                errors.append(f"Invalid coordinates for {r['name']}")
                continue
            await conn.execute(
                """
                INSERT INTO shelters (
                    name, latitude, longitude, address, shelter_type,
                    total_capacity, current_occupancy, operational_status,
                    structural_verification, medical_facilities,
                    food_availability, water_availability, electricity_availability,
                    sanitation, accessibility_information,
                    source, source_reference, verification_status, is_demo, verified_by
                ) VALUES (
                    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,FALSE,$19
                )
                ON CONFLICT (source, source_reference) DO UPDATE SET
                    name = EXCLUDED.name,
                    latitude = EXCLUDED.latitude,
                    longitude = EXCLUDED.longitude,
                    address = EXCLUDED.address,
                    total_capacity = COALESCE(EXCLUDED.total_capacity, shelters.total_capacity),
                    current_occupancy = COALESCE(EXCLUDED.current_occupancy, shelters.current_occupancy),
                    operational_status = EXCLUDED.operational_status,
                    structural_verification = EXCLUDED.structural_verification,
                    medical_facilities = EXCLUDED.medical_facilities,
                    food_availability = EXCLUDED.food_availability,
                    water_availability = EXCLUDED.water_availability,
                    electricity_availability = EXCLUDED.electricity_availability,
                    sanitation = EXCLUDED.sanitation,
                    verification_status = EXCLUDED.verification_status
                """,
                r["name"], r["latitude"], r["longitude"], r["address"], r["shelter_type"],
                r["total_capacity"], r["current_occupancy"], r["operational_status"],
                r["structural_verification"], r["medical_facilities"],
                r["food_availability"], r["water_availability"], r["electricity_availability"],
                r["sanitation"], r["accessibility_information"],
                source, r["source_reference"], verification_status,
                actor["user_id"] if actor and verification_status in ("official", "verified") else None,
            )
            imported += 1

        await record_audit(
            actor=actor,
            action="shelter_bulk_import",
            entity_type="shelters",
            entity_id=filename,
            after_state={"imported": imported, "source": source, "verification_status": verification_status},
            ip_address=ip_address,
            conn=conn,
        )

    return {"imported": imported, "errors": errors}
