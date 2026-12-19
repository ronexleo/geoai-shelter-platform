"""Dynamic Shelter Suitability Index (DSSI) — deterministic, explainable scoring & confidence engine.

Core design principles:
1. SUITABILITY (0-100) and CONFIDENCE (0-100) are strictly separated.
2. Critical safety overrides NEVER get overruled by high weighted scores.
3. Missing information NEVER assumes a positive value and is always disclosed.
4. Pure Python logic with configurable weights (dssi_config.json) for full unit testability.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.schemas.api import DimensionBreakdown, ScoreResult

DEFAULT_CONFIG_PATH = Path(__file__).parent / "dssi_config.json"


@dataclass
class HazardContext:
    """Spatial & model hazard evidence for a shelter at evaluation time."""
    intersecting_events: list[dict[str, Any]] = field(default_factory=list)
    nearby_events: list[dict[str, Any]] = field(default_factory=list)
    nearby_road_closures: list[dict[str, Any]] = field(default_factory=list)
    route_status: str | None = None  # 'unverified_clear_of_known_hazards' | 'caution_hazards_nearby' | 'blocked_by_hazard' | 'unavailable' | None
    river_discharge_ratio: float | None = None
    hazard_feed_age_minutes: float | None = None
    hazard_feed_available: bool = True


def load_scoring_config(path: str | Path | None = None) -> dict[str, Any]:
    p = Path(path) if path else DEFAULT_CONFIG_PATH
    with open(p, "r", encoding="utf-8") as f:
        cfg = json.load(f)
    weights = cfg["weights"]
    total = sum(weights.values())
    if abs(total - 1.0) > 1e-6:
        raise ValueError(f"DSSI weights must sum to 1.0, got {total}")
    return cfg


def _age_hours(ts: datetime | None, now: datetime) -> float | None:
    if ts is None:
        return None
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return max(0.0, (now - ts).total_seconds() / 3600.0)


def evaluate_shelter(
    shelter: dict[str, Any],
    context: HazardContext | None = None,
    *,
    config: dict[str, Any] | None = None,
    now: datetime | None = None,
) -> ScoreResult:
    cfg = config or load_scoring_config()
    weights = cfg["weights"]
    th = cfg["thresholds"]
    ctx = context or HazardContext()
    now = now or datetime.now(timezone.utc)

    critical_flags: list[str] = []
    warnings: list[str] = []
    missing_info: list[str] = []
    dimensions: list[DimensionBreakdown] = []

    is_demo = bool(shelter.get("is_demo")) or shelter.get("verification_status") == "demonstration"
    ver_status = shelter.get("verification_status") or "unverified"
    op_status = shelter.get("operational_status") or "unknown"
    struct_status = shelter.get("structural_verification") or "unknown"

    if is_demo:
        warnings.append("DEMONSTRATION RECORD: Simulated shelter attributes for testing — not an operational emergency shelter.")

    # =========================================================================
    # 1. DISASTER EXPOSURE (30%)
    # =========================================================================
    exp_evidence: list[str] = []
    exp_missing: list[str] = []
    exp_status = "verified" if ctx.hazard_feed_available else "stale"
    exp_score = 92.0

    severe_hazards = {"flood", "cyclone", "fire", "tsunami", "landslide", "earthquake", "evacuation_order"}
    has_evac_order = False
    has_extreme_intersect = False

    for ev in ctx.intersecting_events:
        dtype = ev.get("disaster_type", "other")
        sev = ev.get("severity", "unknown")
        official = bool(ev.get("is_official"))
        tag = "Official warning" if official else "Advisory"
        if ev.get("is_simulated"):
            tag = "Simulated hazard"
        exp_evidence.append(f"{tag}: {ev.get('title', dtype)} ({sev})")

        if dtype == "evacuation_order" or ev.get("event_kind") == "evacuation_order":
            has_evac_order = True
            exp_score = min(exp_score, 0.0)
        elif dtype in severe_hazards and sev == "extreme":
            has_extreme_intersect = True
            exp_score = min(exp_score, 10.0)
        elif dtype in severe_hazards and sev == "severe":
            exp_score -= 45.0
            warnings.append(f"Shelter lies within a severe {dtype} alert area ({ev.get('title', '')}).")
        elif sev in ("extreme", "severe"):
            exp_score -= 25.0
            warnings.append(f"Active {sev} {dtype} alert covers this area.")
        elif sev == "moderate":
            exp_score -= 15.0
        else:
            exp_score -= 5.0

    for ev in ctx.nearby_events:
        sev = ev.get("severity", "unknown")
        dtype = ev.get("disaster_type", "other")
        dist_km = round((ev.get("distance_m") or 0) / 1000.0, 1)
        exp_evidence.append(f"Nearby {sev} {dtype} ({dist_km} km away): {ev.get('title', '')}")
        if dtype in severe_hazards and sev in ("extreme", "severe"):
            exp_score -= 15.0
            warnings.append(f"Severe {dtype} hazard reported {dist_km} km from shelter.")
        elif sev == "moderate":
            exp_score -= 6.0

    # Model river discharge indicator (Copernicus GloFAS via Open-Meteo)
    if ctx.river_discharge_ratio is not None:
        exp_evidence.append(f"Model river discharge ratio (GloFAS v4): {ctx.river_discharge_ratio:.2f}x mean (model forecast)")
        if ctx.river_discharge_ratio >= th["flood_discharge_high_ratio"]:
            exp_score -= 28.0
            warnings.append(
                f"Hydrological model forecasts elevated river discharge ({ctx.river_discharge_ratio:.1f}x baseline)."
            )
        elif ctx.river_discharge_ratio >= th["flood_discharge_caution_ratio"]:
            exp_score -= 12.0
    else:
        exp_missing.append("Local river discharge forecast unavailable")

    # Elevation indicator (low-lying terrain caution)
    elev = shelter.get("elevation_m")
    if elev is not None:
        exp_evidence.append(f"Ground elevation: {elev:.1f} m (Copernicus DEM GLO-90)")
        if elev < th["low_elevation_warning_m"]:
            exp_score -= 10.0
            warnings.append(f"Low ground elevation ({elev:.1f} m) may increase flood/storm-surge exposure.")
    else:
        exp_missing.append("Ground elevation not recorded")

    if not ctx.hazard_feed_available:
        exp_missing.append("Live disaster alert feed currently unavailable")
        exp_score = min(exp_score, 65.0)
        warnings.append("Live disaster alert feed is unavailable; exposure may be underestimated.")
    elif ctx.hazard_feed_age_minutes is not None and ctx.hazard_feed_age_minutes > th["hazard_feed_stale_minutes"]:
        exp_status = "stale"
        warnings.append(f"Disaster alert feed was last updated {int(ctx.hazard_feed_age_minutes)} minutes ago.")

    if not exp_evidence:
        exp_evidence.append("No active intersecting disaster alerts recorded in database")

    exp_score = max(0.0, min(100.0, exp_score))
    dimensions.append(DimensionBreakdown(
        name="disaster_exposure",
        weight=weights["disaster_exposure"],
        raw_score=round(exp_score, 1),
        weighted_contribution=round(exp_score * weights["disaster_exposure"], 2),
        data_status="demonstration" if is_demo and not ctx.intersecting_events else exp_status,
        evidence=exp_evidence,
        missing=exp_missing,
    ))

    # =========================================================================
    # 2. STRUCTURAL SAFETY VERIFICATION (20%)
    # =========================================================================
    struct_evidence: list[str] = []
    struct_missing: list[str] = []
    last_ver = shelter.get("last_verified_at")
    ver_age_days = (_age_hours(last_ver, now) / 24.0) if last_ver else None

    if struct_status == "verified_safe":
        struct_score = 95.0
        struct_data_status = "demonstration" if is_demo else "verified"
        struct_evidence.append("Structural verification status: verified safe")
        if ver_age_days is not None and ver_age_days > th["inspection_stale_days"]:
            struct_score = 75.0
            struct_data_status = "stale"
            warnings.append(f"Structural inspection is {int(ver_age_days)} days old.")
    elif struct_status == "minor_damage":
        struct_score = 45.0
        struct_data_status = "demonstration" if is_demo else "verified"
        struct_evidence.append("Structural verification status: minor damage reported")
        warnings.append("Shelter has reported minor structural damage; caution advised.")
    elif struct_status == "unsafe":
        struct_score = 0.0
        struct_data_status = "demonstration" if is_demo else "verified"
        struct_evidence.append("Structural verification status: CONFIRMED UNSAFE")
        critical_flags.append("Confirmed structural danger (marked unsafe).")
    elif struct_status == "pending":
        struct_score = 35.0
        struct_data_status = "unverified"
        struct_evidence.append("Structural inspection pending")
        struct_missing.append("Completed structural safety inspection")
        warnings.append("Structural safety inspection is pending — safety is not verified.")
    else:
        # Missing critical information: NEVER assume a positive value.
        struct_score = 25.0
        struct_data_status = "missing"
        struct_missing.append("Structural safety verification unknown")
        warnings.append("Structural safety is unknown; cannot confirm building integrity.")

    dimensions.append(DimensionBreakdown(
        name="structural_safety",
        weight=weights["structural_safety"],
        raw_score=round(struct_score, 1),
        weighted_contribution=round(struct_score * weights["structural_safety"], 2),
        data_status=struct_data_status,
        evidence=struct_evidence,
        missing=struct_missing,
    ))

    # =========================================================================
    # 3. ROUTE ACCESSIBILITY (20%)
    # =========================================================================
    route_evidence: list[str] = []
    route_missing: list[str] = []
    route_data_status = "unverified"

    if ctx.route_status == "blocked_by_hazard":
        route_score = 0.0
        route_data_status = "verified"
        route_evidence.append("Calculated route intersects a confirmed closed/impassable road or extreme hazard")
        critical_flags.append("Confirmed inaccessible route — not eligible for route recommendation.")
    elif ctx.route_status == "caution_hazards_nearby":
        route_score = 55.0
        route_data_status = "unverified"
        route_evidence.append("Route has caution advisories or hazards near corridor (road safety not field-verified)")
        warnings.append("Approach route passes near reported hazards; exercise caution.")
    elif ctx.route_status == "unverified_clear_of_known_hazards":
        route_score = 80.0
        route_data_status = "unverified"
        route_evidence.append("No known road closures along calculated route (field accessibility unverified)")
    elif ctx.route_status == "unavailable":
        route_score = 30.0
        route_data_status = "missing"
        route_missing.append("Routing engine could not calculate a road route")
        warnings.append("Road route could not be computed.")
    else:
        # No origin-specific route computed yet — check nearby road closures around shelter
        closed_near = [r for r in ctx.nearby_road_closures if r.get("accessibility_status") in ("closed", "impassable")]
        restricted_near = [r for r in ctx.nearby_road_closures if r.get("accessibility_status") in ("restricted", "caution")]
        if closed_near:
            route_score = 40.0
            route_data_status = "verified"
            route_evidence.append(f"{len(closed_near)} road closure(s) reported within 500 m of shelter")
            warnings.append(f"{len(closed_near)} nearby road closure(s) may obstruct access.")
        elif restricted_near:
            route_score = 65.0
            route_data_status = "unverified"
            route_evidence.append(f"{len(restricted_near)} restricted/caution road(s) nearby")
        else:
            route_score = 70.0
            route_data_status = "unverified"
            route_evidence.append("No recorded road closures within 500 m (route from user location not yet evaluated)")
            route_missing.append("Live road accessibility from your location not yet verified")

    dimensions.append(DimensionBreakdown(
        name="route_accessibility",
        weight=weights["route_accessibility"],
        raw_score=round(route_score, 1),
        weighted_contribution=round(route_score * weights["route_accessibility"], 2),
        data_status=route_data_status,
        evidence=route_evidence,
        missing=route_missing,
    ))

    # =========================================================================
    # 4. OCCUPANCY AND CAPACITY (15%)
    # =========================================================================
    occ_evidence: list[str] = []
    occ_missing: list[str] = []
    cap = shelter.get("total_capacity")
    occ = shelter.get("current_occupancy")
    occ_age_h = _age_hours(shelter.get("occupancy_updated_at"), now)
    is_full = False
    is_near_full = False

    if op_status == "full":
        is_full = True
        occ_score = 0.0
        occ_data_status = "demonstration" if is_demo else "verified"
        occ_evidence.append("Operational status reported as FULL")
        critical_flags.append("Shelter is at maximum capacity (status: full).")
    elif cap is not None and cap > 0 and occ is not None:
        ratio = occ / cap
        pct = round(ratio * 100, 1)
        occ_evidence.append(f"Occupancy: {occ} / {cap} ({pct}%)")
        if ratio >= th["occupancy_full_ratio"]:
            is_full = True
            occ_score = 0.0
            critical_flags.append(f"Shelter has reached maximum capacity ({occ}/{cap}).")
        elif ratio >= th["occupancy_caution_ratio"]:
            is_near_full = True
            occ_score = max(15.0, (1.0 - ratio) * 200.0)
            warnings.append(f"Shelter occupancy is high ({pct}% full).")
        else:
            occ_score = max(40.0, 100.0 - ratio * 65.0)
        if occ_age_h is not None and occ_age_h > th["occupancy_stale_hours"]:
            occ_data_status = "stale"
            warnings.append(f"Occupancy data is stale ({occ_age_h:.1f} hours old).")
        else:
            occ_data_status = "demonstration" if is_demo else "verified"
    else:
        # Missing capacity/occupancy: never assume empty!
        occ_score = 35.0
        occ_data_status = "missing"
        occ_missing.append("Current occupancy and/or total capacity unknown")
        warnings.append("Shelter capacity/occupancy is not reported; space availability is unconfirmed.")

    dimensions.append(DimensionBreakdown(
        name="occupancy_capacity",
        weight=weights["occupancy_capacity"],
        raw_score=round(occ_score, 1),
        weighted_contribution=round(occ_score * weights["occupancy_capacity"], 2),
        data_status=occ_data_status,
        evidence=occ_evidence,
        missing=occ_missing,
    ))

    # =========================================================================
    # 5. MEDICAL FACILITIES (10%)
    # =========================================================================
    med = shelter.get("medical_facilities") or "unknown"
    med_map = {"staffed_clinic": 100.0, "first_aid": 65.0, "none": 15.0, "unknown": 25.0}
    med_score = med_map.get(med, 25.0)
    med_evidence = [f"Medical facilities: {med.replace('_', ' ')}"] if med != "unknown" else []
    med_missing = ["Medical facility availability unknown"] if med == "unknown" else []
    if med == "none":
        warnings.append("No on-site medical facilities reported at this shelter.")
    dimensions.append(DimensionBreakdown(
        name="medical_facilities",
        weight=weights["medical_facilities"],
        raw_score=med_score,
        weighted_contribution=round(med_score * weights["medical_facilities"], 2),
        data_status="missing" if med == "unknown" else ("demonstration" if is_demo else "verified"),
        evidence=med_evidence,
        missing=med_missing,
    ))

    # =========================================================================
    # 6. ESSENTIAL SUPPLIES (5%) — food, water, electricity, sanitation
    # =========================================================================
    supply_fields = {
        "food": shelter.get("food_availability") or "unknown",
        "water": shelter.get("water_availability") or "unknown",
        "electricity": shelter.get("electricity_availability") or "unknown",
        "sanitation": shelter.get("sanitation") or "unknown",
    }
    sup_val_map = {"adequate": 100.0, "limited": 50.0, "none": 0.0, "unknown": 25.0}
    sup_scores = [sup_val_map.get(v, 25.0) for v in supply_fields.values()]
    sup_score = sum(sup_scores) / len(sup_scores)
    sup_evidence = [f"{k.capitalize()}: {v}" for k, v in supply_fields.items() if v != "unknown"]
    sup_missing = [f"{k.capitalize()} status unknown" for k, v in supply_fields.items() if v == "unknown"]
    if supply_fields["water"] in ("none", "limited"):
        warnings.append(f"Drinking water availability is {supply_fields['water']}.")
    if supply_fields["food"] == "none":
        warnings.append("No food supplies reported at this shelter.")

    dimensions.append(DimensionBreakdown(
        name="essential_supplies",
        weight=weights["essential_supplies"],
        raw_score=round(sup_score, 1),
        weighted_contribution=round(sup_score * weights["essential_supplies"], 2),
        data_status="missing" if len(sup_missing) == 4 else ("demonstration" if is_demo else "verified"),
        evidence=sup_evidence,
        missing=sup_missing,
    ))

    # =========================================================================
    # CRITICAL OPERATIONAL & HAZARD OVERRIDES
    # =========================================================================
    if op_status == "closed":
        critical_flags.append("Shelter is officially closed.")
    elif op_status == "unsafe":
        critical_flags.append("Shelter is officially marked unsafe.")
    if has_evac_order:
        critical_flags.append("Official evacuation order covers this shelter location.")
    if has_extreme_intersect:
        critical_flags.append("Shelter is inside an extreme active hazard zone.")

    # Aggregate raw weighted suitability
    suitability = sum(d.weighted_contribution for d in dimensions)

    # Apply hard safety caps so no weighted score can override a critical condition
    if op_status in ("closed", "unsafe") or struct_status == "unsafe" or has_evac_order:
        suitability = min(suitability, 10.0)
    elif has_extreme_intersect or ctx.route_status == "blocked_by_hazard":
        suitability = min(suitability, 20.0)
    elif is_full:
        suitability = min(suitability, 25.0)

    suitability = round(max(0.0, min(100.0, suitability)), 1)

    # =========================================================================
    # SEPARATE CONFIDENCE ENGINE (0-100)
    # =========================================================================
    confidence = 100.0
    if ver_status == "official":
        pass
    elif ver_status == "verified":
        confidence -= 5.0
    elif ver_status == "demonstration":
        confidence -= 25.0  # clearly distinguish demo from live verified
    else:  # unverified / rejected
        confidence -= 45.0

    if op_status == "unknown":
        confidence -= 20.0
        missing_info.append("Operational status (open/closed) unknown")
    if struct_status in ("unknown", "pending"):
        confidence -= 20.0
    if cap is None or occ is None:
        confidence -= 15.0
    elif occ_age_h is not None and occ_age_h > th["occupancy_stale_hours"]:
        confidence -= min(20.0, 8.0 + (occ_age_h - th["occupancy_stale_hours"]) * 1.5)

    if med == "unknown":
        confidence -= 5.0
    unknown_supplies = sum(1 for v in supply_fields.values() if v == "unknown")
    confidence -= unknown_supplies * 2.5

    if not ctx.hazard_feed_available:
        confidence -= 20.0
    elif ctx.hazard_feed_age_minutes is not None and ctx.hazard_feed_age_minutes > th["hazard_feed_stale_minutes"]:
        stale_hours = ctx.hazard_feed_age_minutes / 60.0
        confidence -= min(28.0, 14.0 + max(0.0, stale_hours - 1.5) * 2.0)
        warnings.append(
            f"Hazard updates are {stale_hours:.0f} hour(s) old — verify locally before leaving."
        )

    confidence = round(max(5.0, min(100.0, confidence)), 1)

    # Collect all missing information across dimensions
    for d in dimensions:
        for m in d.missing:
            if m not in missing_info:
                missing_info.append(m)

    # =========================================================================
    # ELIGIBILITY, MARKER COLOR & RISK CLASSIFICATION
    # =========================================================================
    if critical_flags:
        eligibility = "ineligible"
        marker_color = "red"
        risk_class = "critical"
    elif op_status == "unknown" and struct_status in ("unknown", "pending"):
        eligibility = "unverified"
        marker_color = "grey"
        risk_class = "unknown"
    elif (
        op_status in ("limited", "standby")
        or struct_status in ("minor_damage", "pending", "unknown")
        or is_near_full
        or ctx.route_status == "caution_hazards_nearby"
        or exp_status == "stale"
        or exp_score < 65.0
        or confidence < th["low_confidence_threshold"]
        or suitability < 65.0
    ):
        eligibility = "eligible_with_caution"
        marker_color = "orange"
        risk_class = "high" if (exp_score < 50.0 or struct_status == "minor_damage") else "moderate"
    else:
        eligibility = "eligible"
        marker_color = "green"
        risk_class = "low"

    # Human-readable explanation
    if critical_flags:
        explanation = f"Ineligible ({suitability}/100, confidence {confidence}/100): " + " ".join(critical_flags)
    elif eligibility == "unverified":
        explanation = (
            f"Unverified ({suitability}/100, confidence {confidence}/100): "
            "Operational status and structural verification are unknown. Do not assume this site is open or safe."
        )
    elif eligibility == "eligible_with_caution":
        top_warn = warnings[0] if warnings else "Limited availability or incomplete verification."
        explanation = f"Eligible with caution ({suitability}/100, confidence {confidence}/100): {top_warn}"
    else:
        explanation = (
            f"Eligible ({suitability}/100, confidence {confidence}/100): "
            "Open with verified structural status, available capacity, and no intersecting severe hazards recorded."
        )

    return ScoreResult(
        suitability_score=suitability,
        confidence_score=confidence,
        eligibility_status=eligibility,
        marker_color=marker_color,
        risk_classification=risk_class,
        critical_flags=critical_flags,
        warnings=warnings,
        missing_information=missing_info,
        explanation=explanation,
        dimensions=dimensions,
        weights_version=cfg["weights_version"],
        calculated_at=now,
    )
