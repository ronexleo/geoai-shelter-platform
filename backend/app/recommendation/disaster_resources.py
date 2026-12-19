"""Disaster-Specific Resource Requirements & Member Needs Predictor.

Evaluates what resources and shelter attributes are critical for a given disaster type
(urban fire, flood, cyclone, earthquake, landslide, dense fog) combined with the user's
household/party members (adults, children, elderly, disabilities, medical needs).
"""
from __future__ import annotations

from typing import Any

from app.schemas.api import ShelterSummary

DISASTER_PROFILES: dict[str, dict[str, Any]] = {
    "fire": {
        "label": "Urban Fire / Smoke Emergency",
        "required_resources": [
            "Burn care & trauma first-aid / staffed clinic (cool sterile dressings, burn ointment, oxygen)",
            "Abundant clean drinking water & cooling supplies (saline, cool packs/ice for heat & minor burns)",
            "Smoke-free indoor shelter upwind from fire zone",
            "Backup electricity & emergency communication",
        ],
        "preferred_shelter_types": {"hospital_annex", "multipurpose", "community_hall", "stadium", "relief_camp"},
        "weights": {"medical": 18.0, "water": 12.0, "structure": 6.0, "elevation": 0.0, "power": 5.0, "sanitation": 4.0},
    },
    "flood": {
        "label": "Flood / Inundation Emergency",
        "required_resources": [
            "Elevated high-ground shelter (>15 m DEM elevation) out of floodplain",
            "Safe potable drinking water & water purification",
            "Dry food rations & hygienic sanitation facilities",
            "Waterborne-illness first aid / medical clinic & backup power",
        ],
        "preferred_shelter_types": {"flood_shelter", "cyclone_shelter", "multipurpose", "school", "community_hall"},
        "weights": {"medical": 8.0, "water": 12.0, "structure": 8.0, "elevation": 16.0, "power": 6.0, "sanitation": 8.0},
    },
    "cyclone": {
        "label": "Cyclone / Severe Storm",
        "required_resources": [
            "Structurally verified cyclone-resistant building (RCC / multipurpose cyclone shelter)",
            "72-hour food & safe drinking water stock",
            "Backup generator / electricity & sanitation",
            "On-site medical / trauma care",
        ],
        "preferred_shelter_types": {"cyclone_shelter", "multipurpose", "school"},
        "weights": {"medical": 10.0, "water": 10.0, "structure": 18.0, "elevation": 12.0, "power": 10.0, "sanitation": 6.0},
    },
    "earthquake": {
        "label": "Earthquake / Aftershock Response",
        "required_resources": [
            "Structurally inspected safe facility or open assembly point away from damaged buildings",
            "Trauma & emergency medical clinic (splints, wound care, triage)",
            "Safe drinking water, emergency lighting & sanitation",
        ],
        "preferred_shelter_types": {"assembly_point", "stadium", "relief_camp", "multipurpose"},
        "weights": {"medical": 16.0, "water": 8.0, "structure": 20.0, "elevation": 0.0, "power": 6.0, "sanitation": 5.0},
    },
    "landslide": {
        "label": "Landslide / Slope Hazard",
        "required_resources": [
            "Stable flat-ground shelter away from steep slopes and drainage channels",
            "Emergency medical / trauma support",
            "Food, clean water & backup power",
        ],
        "preferred_shelter_types": {"multipurpose", "community_hall", "school", "relief_camp"},
        "weights": {"medical": 12.0, "water": 8.0, "structure": 14.0, "elevation": 4.0, "power": 6.0, "sanitation": 5.0},
    },
    "fog": {
        "label": "Dense Fog / Cold Visibility Hazard",
        "required_resources": [
            "Enclosed heated/insulated shelter with reliable electricity",
            "Warm food, clean water & first-aid for respiratory/cold exposure",
            "Easy main-road access with minimal turns",
        ],
        "preferred_shelter_types": {"community_hall", "multipurpose", "school"},
        "weights": {"medical": 8.0, "water": 6.0, "structure": 6.0, "elevation": 0.0, "power": 14.0, "sanitation": 6.0},
    },
}


def predict_member_needs(
    *,
    disaster_type: str,
    adults: int,
    children: int,
    elderly: int,
    disabilities: int,
    needs_medical: bool,
) -> dict[str, Any]:
    dtype = disaster_type if disaster_type in DISASTER_PROFILES else "flood"
    profile = DISASTER_PROFILES[dtype]
    total = max(1, adults + children + elderly + disabilities)

    member_needs: list[str] = []
    if children > 0:
        member_needs.append(f"Child essentials ({children}): clean drinking water, age-appropriate food, safe sanitation.")
    if elderly > 0:
        member_needs.append(f"Elderly care ({elderly}): on-site medical/clinic access, chronic medication storage, seating/rest area.")
    if disabilities > 0:
        member_needs.append(f"Accessibility ({disabilities}): step-free wheelchair entry, accessible washrooms, ground-floor space.")
    if needs_medical:
        member_needs.append("Medical priority: staffed clinic or proximity to an emergency hospital.")
    if dtype == "fire":
        member_needs.append("Fire-specific kit: wet cloth/N95 masks for smoke, burn dressings, cooling water/saline.")
    elif dtype == "flood":
        member_needs.append("Flood-specific kit: waterproof ID pouch, dry clothing, safe bottled water, torch.")
    elif dtype == "fog":
        member_needs.append("Fog-specific precautions: reflective gear/low-beam lights, warm layers, extra travel margin.")

    return {
        "disaster_type": dtype,
        "disaster_label": profile["label"],
        "total_members": total,
        "required_resources": profile["required_resources"],
        "member_needs": member_needs,
    }


def score_shelter_for_disaster(shelter: ShelterSummary, disaster_type: str) -> tuple[float, list[str], list[str]]:
    """Return (adjustment_points, matched_resources, resource_gaps) for a shelter under a specific disaster."""
    if disaster_type not in DISASTER_PROFILES:
        return 0.0, [], []

    prof = DISASTER_PROFILES[disaster_type]
    w = prof["weights"]
    adj = 0.0
    matched: list[str] = []
    gaps: list[str] = []

    # Medical (critical for fire burn-care & earthquake trauma)
    if shelter.medical_facilities == "staffed_clinic":
        adj += w["medical"]
        matched.append("Staffed medical clinic available (supports burn/trauma/emergency care)")
    elif shelter.medical_facilities == "first_aid":
        adj += w["medical"] * 0.45
        matched.append("Basic first-aid available")
        if disaster_type in ("fire", "earthquake"):
            gaps.append("No full staffed clinic for severe burns/trauma")
    elif shelter.medical_facilities == "none":
        adj -= w["medical"] * 0.85
        gaps.append("No on-site medical facilities")
    else:
        adj -= w["medical"] * 0.35
        gaps.append("Medical facility status unconfirmed")

    # Water (critical for fire cooling/hydration & flood potable water)
    if shelter.water_availability == "adequate":
        adj += w["water"] * 0.6
        matched.append("Adequate clean water supply")
    elif shelter.water_availability == "none":
        adj -= w["water"]
        gaps.append("No drinking/cooling water available")
    elif shelter.water_availability == "limited":
        adj -= w["water"] * 0.4
        gaps.append("Limited water supply")

    # Structural verification (critical for cyclone & earthquake)
    if shelter.structural_verification == "verified_safe":
        adj += w["structure"] * 0.5
        matched.append("Structurally verified safe")
    elif shelter.structural_verification in ("minor_damage", "unknown", "pending"):
        adj -= w["structure"] * 0.5
        gaps.append(f"Structural status: {shelter.structural_verification.replace('_', ' ')}")

    # Elevation (critical for flood & coastal cyclone)
    if w["elevation"] > 0 and shelter.elevation_m is not None:
        if shelter.elevation_m >= 25.0:
            adj += w["elevation"] * 0.65
            matched.append(f"High ground elevation ({shelter.elevation_m:.0f} m)")
        elif shelter.elevation_m < 15.0:
            adj -= w["elevation"] * 0.8
            gaps.append(f"Low elevation ({shelter.elevation_m:.0f} m) — flood/surge exposure")

    # Power & Sanitation
    if shelter.electricity_availability == "adequate":
        adj += w["power"] * 0.4
    elif shelter.electricity_availability == "none":
        adj -= w["power"] * 0.6
        gaps.append("No backup electricity")

    if shelter.sanitation == "adequate":
        adj += w["sanitation"] * 0.4
    elif shelter.sanitation == "none":
        adj -= w["sanitation"] * 0.6
        gaps.append("No sanitation facilities")

    if shelter.shelter_type in prof["preferred_shelter_types"]:
        adj += 4.0

    return round(adj, 1), matched, gaps
