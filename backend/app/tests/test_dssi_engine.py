"""Automated unit tests for the DSSI scoring engine, critical safety overrides,
separate confidence engine, missing/stale data, and simulated disaster scenarios."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.recommendation.engine import HazardContext, evaluate_shelter, load_scoring_config

NOW = datetime(2026, 12, 19, 12, 0, 0, tzinfo=timezone.utc)


def _base_shelter(**overrides) -> dict:
    s = {
        "shelter_id": 1,
        "name": "Verified Cyclone Shelter A",
        "latitude": 20.26,
        "longitude": 85.82,
        "shelter_type": "cyclone_shelter",
        "total_capacity": 500,
        "current_occupancy": 150,
        "occupancy_updated_at": NOW - timedelta(minutes=20),
        "operational_status": "open",
        "structural_verification": "verified_safe",
        "medical_facilities": "staffed_clinic",
        "food_availability": "adequate",
        "water_availability": "adequate",
        "electricity_availability": "adequate",
        "sanitation": "adequate",
        "elevation_m": 45.0,
        "source": "official_import",
        "verification_status": "official",
        "is_demo": False,
        "last_verified_at": NOW - timedelta(days=10),
    }
    s.update(overrides)
    return s


def test_weights_sum_to_one():
    cfg = load_scoring_config()
    assert abs(sum(cfg["weights"].values()) - 1.0) < 1e-6


def test_healthy_verified_shelter_is_eligible_green():
    res = evaluate_shelter(_base_shelter(), HazardContext(route_status="unverified_clear_of_known_hazards"), now=NOW)
    assert res.eligibility_status == "eligible"
    assert res.marker_color == "green"
    assert res.suitability_score >= 80
    assert res.confidence_score >= 90
    assert not res.critical_flags


# --- CRITICAL SAFETY OVERRIDES ------------------------------------------------------------

def test_closed_shelter_override():
    """Scenario 4: Official closure must force ineligible regardless of high facilities/structure."""
    res = evaluate_shelter(_base_shelter(operational_status="closed"), now=NOW)
    assert res.eligibility_status == "ineligible"
    assert res.marker_color == "red"
    assert res.suitability_score <= 10.0
    assert any("closed" in f.lower() for f in res.critical_flags)


def test_structural_unsafe_override():
    res = evaluate_shelter(_base_shelter(structural_verification="unsafe"), now=NOW)
    assert res.eligibility_status == "ineligible"
    assert res.marker_color == "red"
    assert res.suitability_score <= 10.0
    assert any("structural" in f.lower() for f in res.critical_flags)


def test_official_evacuation_order_override():
    ctx = HazardContext(intersecting_events=[{
        "disaster_type": "evacuation_order",
        "event_kind": "evacuation_order",
        "severity": "extreme",
        "title": "Mandatory Coastal Evacuation Order",
        "is_official": True,
    }])
    res = evaluate_shelter(_base_shelter(), ctx, now=NOW)
    assert res.eligibility_status == "ineligible"
    assert res.marker_color == "red"
    assert res.suitability_score <= 10.0


def test_scenario_1_flood_approaching_shelter():
    """Scenario 1: Extreme flood polygon intersecting shelter overrides eligibility."""
    baseline = evaluate_shelter(_base_shelter(), now=NOW)
    flood_ctx = HazardContext(
        intersecting_events=[{
            "disaster_type": "flood",
            "event_kind": "warning",
            "severity": "extreme",
            "title": "Extreme Flood Inundation Warning",
            "is_official": True,
        }],
        river_discharge_ratio=3.2,
    )
    flooded = evaluate_shelter(_base_shelter(), flood_ctx, now=NOW)
    assert baseline.eligibility_status == "eligible"
    assert flooded.eligibility_status == "ineligible"
    assert flooded.marker_color == "red"
    assert flooded.suitability_score < baseline.suitability_score


def test_scenario_2_shelter_reaches_max_occupancy():
    """Scenario 2: Reaching 100% capacity makes shelter ineligible."""
    open_res = evaluate_shelter(_base_shelter(current_occupancy=200, total_capacity=500), now=NOW)
    full_res = evaluate_shelter(_base_shelter(current_occupancy=500, total_capacity=500), now=NOW)
    assert open_res.eligibility_status == "eligible"
    assert full_res.eligibility_status == "ineligible"
    assert full_res.marker_color == "red"
    assert full_res.suitability_score <= 25.0


def test_scenario_3_main_road_inaccessible():
    """Scenario 3: Confirmed blocked route forces ineligible for route recommendation."""
    ctx = HazardContext(route_status="blocked_by_hazard")
    res = evaluate_shelter(_base_shelter(), ctx, now=NOW)
    assert res.eligibility_status == "ineligible"
    assert res.marker_color == "red"
    assert any("inaccessible route" in f.lower() for f in res.critical_flags)


def test_scenario_5_medical_facilities_unavailable():
    """Scenario 5: Losing medical facilities lowers score and emits a warning."""
    with_med = evaluate_shelter(_base_shelter(medical_facilities="staffed_clinic"), now=NOW)
    no_med = evaluate_shelter(_base_shelter(medical_facilities="none"), now=NOW)
    assert no_med.suitability_score < with_med.suitability_score
    assert any("medical" in w.lower() for w in no_med.warnings)


def test_scenario_6_live_disaster_feed_unavailable():
    """Scenario 6: Unavailable live hazard feed lowers confidence and discloses uncertainty."""
    live = evaluate_shelter(_base_shelter(), HazardContext(hazard_feed_available=True, hazard_feed_age_minutes=5), now=NOW)
    down = evaluate_shelter(_base_shelter(), HazardContext(hazard_feed_available=False), now=NOW)
    assert down.confidence_score < live.confidence_score
    assert any("unavailable" in w.lower() for w in down.warnings)


# --- MISSING & STALE INFORMATION ----------------------------------------------------------

def test_unknown_shelter_classified_grey_unverified():
    osm_only = _base_shelter(
        operational_status="unknown",
        structural_verification="unknown",
        total_capacity=None,
        current_occupancy=None,
        medical_facilities="unknown",
        food_availability="unknown",
        water_availability="unknown",
        electricity_availability="unknown",
        sanitation="unknown",
        verification_status="unverified",
        source="osm_overpass",
    )
    res = evaluate_shelter(osm_only, now=NOW)
    assert res.eligibility_status == "unverified"
    assert res.marker_color == "grey"
    assert res.confidence_score < 40.0
    assert len(res.missing_information) >= 4


def test_stale_occupancy_lowers_confidence():
    fresh = evaluate_shelter(_base_shelter(occupancy_updated_at=NOW - timedelta(minutes=15)), now=NOW)
    stale = evaluate_shelter(_base_shelter(occupancy_updated_at=NOW - timedelta(hours=18)), now=NOW)
    assert stale.confidence_score < fresh.confidence_score
    assert any("stale" in w.lower() for w in stale.warnings)


def test_demo_shelter_discloses_demonstration_status():
    demo = _base_shelter(is_demo=True, verification_status="demonstration", source="demonstration")
    res = evaluate_shelter(demo, now=NOW)
    assert any("DEMONSTRATION" in w for w in res.warnings)
    assert res.confidence_score < evaluate_shelter(_base_shelter(), now=NOW).confidence_score


def test_intelligent_redistribution_diverts_from_overcrowded_nearest():
    """Overcrowded closest shelter (95% full) yields to nearby shelter with healthy headroom (35% full)."""
    from app.recommendation.redistribution import FamilyGroupProfile, apply_redistribution_ranking
    from app.schemas.api import ShelterSummary

    s_crowded_raw = _base_shelter(shelter_id=101, name="Nearest Crowded", total_capacity=100, current_occupancy=95)
    s_open_raw = _base_shelter(shelter_id=102, name="Balanced Shelter", total_capacity=200, current_occupancy=70)
    sc1 = evaluate_shelter(s_crowded_raw, now=NOW)
    sc2 = evaluate_shelter(s_open_raw, now=NOW)

    sh1 = ShelterSummary(**{k: v for k, v in s_crowded_raw.items() if k in ShelterSummary.model_fields}, distance_m=800.0, score=sc1)
    sh2 = ShelterSummary(**{k: v for k, v in s_open_raw.items() if k in ShelterSummary.model_fields}, distance_m=1800.0, score=sc2)

    best, note, _ = apply_redistribution_ranking([sh1, sh2], FamilyGroupProfile(adults=2))
    assert best is not None
    assert best.shelter_id == 102
    assert note is not None and "Redistributed" in note


def test_family_group_hard_capacity_gate():
    """Never recommend a shelter whose remaining capacity is smaller than the family group."""
    from app.recommendation.redistribution import FamilyGroupProfile, apply_redistribution_ranking
    from app.schemas.api import ShelterSummary

    s_small_raw = _base_shelter(shelter_id=201, name="Almost Full", total_capacity=100, current_occupancy=97)
    sc = evaluate_shelter(s_small_raw, now=NOW)
    sh = ShelterSummary(**{k: v for k, v in s_small_raw.items() if k in ShelterSummary.model_fields}, distance_m=500.0, score=sc)

    group = FamilyGroupProfile(adults=2, children=2, elderly=1, disabilities=1, needs_medical=True)  # total 6
    best, _, fit_map = apply_redistribution_ranking([sh], group)
    assert best is None
    assert fit_map[201]["fits_group"] is False
    assert any("Insufficient remaining capacity" in b for b in fit_map[201]["blockers"])
