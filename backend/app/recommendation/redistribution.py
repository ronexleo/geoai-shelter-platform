"""Family Group Matching & Intelligent Shelter Redistribution Engine.

Prevents overcrowding by balancing recommendations across eligible shelters using:
- Hard group capacity gate (NEVER recommends a shelter whose remaining capacity < group size).
- Nonlinear congestion penalty above 70% occupancy so a 95%-full nearest shelter yields to
  a nearby shelter with healthy remaining capacity.
- Group requirements matching (wheelchair accessibility for disabilities, medical facilities
  for elderly/medical needs, food/water for children).
- DSSI suitability & disaster exposure + gentle distance decay.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.recommendation.disaster_resources import predict_member_needs, score_shelter_for_disaster
from app.schemas.api import ShelterSummary


@dataclass
class FamilyGroupProfile:
    adults: int = 1
    children: int = 0
    elderly: int = 0
    disabilities: int = 0
    needs_medical: bool = False

    @property
    def total_size(self) -> int:
        return max(1, self.adults + self.children + self.elderly + self.disabilities)

    @property
    def has_special_requirements(self) -> bool:
        return self.total_size > 1 or self.children > 0 or self.elderly > 0 or self.disabilities > 0 or self.needs_medical

    def to_dict(self) -> dict[str, Any]:
        return {
            "adults": self.adults,
            "children": self.children,
            "elderly": self.elderly,
            "disabilities": self.disabilities,
            "needs_medical": self.needs_medical,
            "total_size": self.total_size,
        }


def evaluate_group_fit(
    shelter: ShelterSummary,
    group: FamilyGroupProfile,
    disaster_type: str = "auto",
) -> dict[str, Any]:
    """Evaluate whether a shelter can accommodate all members & disaster resources, and compute its redistribution score."""
    sc = shelter.score
    reasons: list[str] = []
    blockers: list[str] = []
    matched_resources: list[str] = []
    resource_gaps: list[str] = []

    remaining: int | None = None
    occ_ratio: float | None = None
    if shelter.total_capacity is not None and shelter.total_capacity > 0 and shelter.current_occupancy is not None:
        remaining = max(0, shelter.total_capacity - shelter.current_occupancy)
        occ_ratio = shelter.current_occupancy / shelter.total_capacity
        if remaining < group.total_size:
            blockers.append(
                f"Insufficient remaining capacity ({remaining} spot(s) left, group needs {group.total_size})."
            )
    elif group.total_size > 1:
        reasons.append("Remaining capacity is unknown; confirm space for your full group before arriving.")

    if sc is None or sc.eligibility_status not in ("eligible", "eligible_with_caution"):
        blockers.append(f"Shelter is {sc.eligibility_status if sc else 'unverified'} under DSSI safety rules.")

    # Compute redistribution priority score (0-100 scale)
    base = sc.suitability_score if sc else 0.0
    adj = 0.0

    # 1. Anti-overcrowding redistribution penalty
    if occ_ratio is not None:
        if occ_ratio >= 0.90:
            adj -= 28.0
            reasons.append(f"High congestion ({round(occ_ratio * 100)}% full) — traffic redistributed to less crowded shelters.")
        elif occ_ratio >= 0.80:
            adj -= 16.0
            reasons.append(f"Elevated occupancy ({round(occ_ratio * 100)}% full).")
        elif occ_ratio >= 0.70:
            adj -= 7.0
        elif occ_ratio <= 0.50:
            adj += 6.0
            reasons.append(f"Good capacity headroom ({remaining} spots free).")

    # 2. Practical distance & reachability factor (keeps close redistribution intact, strongly penalizes impractical >6 km trips)
    if shelter.distance_m is not None:
        km = shelter.distance_m / 1000.0
        if km <= 2.5:
            adj -= km * 1.2
        elif km <= 6.0:
            adj -= 3.0 + (km - 2.5) * 3.0
        else:
            adj -= min(42.0, 13.5 + (km - 6.0) * 5.0)
            reasons.append(f"Farther away ({km:.1f} km) — closer eligible shelters are preferred.")

    # 3. Member-type requirements (decisive weighting so member needs visibly drive recommendations)
    if group.disabilities > 0:
        if shelter.wheelchair_accessible is True:
            adj += 16.0
            reasons.append(f"Wheelchair accessible for {group.disabilities} member(s) with mobility needs.")
        elif shelter.wheelchair_accessible is False:
            adj -= 35.0
            reasons.append("Not wheelchair accessible — unsuitable for mobility needs.")
        else:
            adj -= 14.0
            reasons.append("Wheelchair accessibility unconfirmed.")

    if group.needs_medical or group.elderly > 0:
        if shelter.medical_facilities == "staffed_clinic":
            adj += 18.0
            reasons.append("Staffed medical clinic on-site for elderly/medical members.")
        elif shelter.medical_facilities == "first_aid":
            adj += 4.0
            reasons.append("Basic first-aid only (no full staffed clinic).")
        elif shelter.medical_facilities == "none":
            adj -= 26.0
            reasons.append("No on-site medical facilities for elderly/medical needs.")
        else:
            adj -= 10.0

    if group.children > 0:
        if shelter.food_availability == "adequate" and shelter.water_availability == "adequate":
            adj += 10.0
            reasons.append(f"Adequate food and clean water for {group.children} child(ren).")
        elif shelter.food_availability == "none" or shelter.water_availability == "none":
            adj -= 20.0
            reasons.append("Food or drinking water shortage — hazardous for children.")
        elif shelter.food_availability == "limited" or shelter.water_availability == "limited":
            adj -= 8.0
            reasons.append("Limited food/water for children.")

    # 4. Disaster-specific resource matching (e.g. fire burn-care/water, flood elevation/water, cyclone structure)
    if disaster_type and disaster_type != "auto":
        d_adj, matched_resources, resource_gaps = score_shelter_for_disaster(shelter, disaster_type)
        adj += d_adj
        if matched_resources:
            reasons.append(f"{disaster_type.capitalize()} match: {matched_resources[0]}.")
        if resource_gaps:
            reasons.append(f"Resource gap: {resource_gaps[0]}.")

    can_fit = len(blockers) == 0
    redistribution_score = round(max(0.0, min(100.0, base + adj)), 1) if can_fit else 0.0

    return {
        "fits_group": can_fit,
        "remaining_capacity": remaining,
        "occupancy_ratio": round(occ_ratio, 3) if occ_ratio is not None else None,
        "redistribution_score": redistribution_score,
        "blockers": blockers,
        "reasons": reasons,
        "matched_resources": matched_resources,
        "resource_gaps": resource_gaps,
    }


def apply_redistribution_ranking(
    shelters: list[ShelterSummary],
    group: FamilyGroupProfile,
    disaster_type: str = "auto",
) -> tuple[ShelterSummary | None, str | None, dict[int, dict[str, Any]]]:
    """Rank shelters using intelligent redistribution, member fit, and disaster resources.
    Sorts `shelters` in-place so the BEST RECOMMENDED SHELTER is ALWAYS at index 0 (top of the list!).
    """
    fit_map: dict[int, dict[str, Any]] = {}
    candidates: list[tuple[ShelterSummary, dict[str, Any]]] = []

    for sh in shelters:
        sh.is_recommended = False
        info = evaluate_group_fit(sh, group, disaster_type=disaster_type)
        fit_map[sh.shelter_id] = info
        if info["fits_group"]:
            candidates.append((sh, info))

    if not candidates:
        # Fallback to REAL existing OpenStreetMap public buildings (community halls, stadiums, schools, colleges)
        # ONLY when no official/verified shelter registry exists in this city — never bypass hard capacity gates!
        potential = [
            sh for sh in shelters
            if sh.verification_status == "unverified"
            and sh.operational_status not in ("closed", "unsafe", "full")
            and sh.structural_verification != "unsafe"
            and (
                sh.total_capacity is None
                or sh.current_occupancy is None
                or (sh.total_capacity - sh.current_occupancy) >= group.total_size
            )
        ]
        if potential:
            type_prio = {"cyclone_shelter": 3, "flood_shelter": 3, "relief_camp": 3, "community_hall": 2, "stadium": 2, "assembly_point": 2, "multipurpose": 1, "school": 1}
            potential.sort(
                key=lambda s: (
                    1 if (s.distance_m is None or s.distance_m <= 8000.0) else 0,
                    type_prio.get(s.shelter_type, 0),
                    s.score.suitability_score if s.score else 0.0,
                    -(s.distance_m or 0.0),
                ),
                reverse=True,
            )
            best_pot = potential[0]
            best_pot.is_recommended = True
            shelters.sort(
                key=lambda s: (
                    1 if s.is_recommended else 0,
                    1 if (s.distance_m is None or s.distance_m <= 8000.0) else 0,
                    type_prio.get(s.shelter_type, 0),
                    -(s.distance_m or 0.0),
                ),
                reverse=True,
            )
            return (
                best_pot,
                "No official shelter registry in this area — suggesting nearest real existing public building (OSM — Unverified; verify locally before arriving).",
                fit_map,
            )
        return None, (
            f"No eligible shelter with confirmed capacity for {group.total_size} members was found nearby."
            if group.total_size > 1
            else None
        ), fit_map

    candidates.sort(
        key=lambda pair: (
            1 if (pair[0].distance_m is None or pair[0].distance_m <= 8000.0) else 0,
            1 if (pair[0].score and pair[0].score.eligibility_status == "eligible") else 0,
            pair[1]["redistribution_score"],
            pair[0].score.confidence_score if pair[0].score else 0.0,
            -(pair[0].distance_m or 0.0),
        ),
        reverse=True,
    )

    best, best_info = candidates[0]
    best.is_recommended = True

    # Sort full shelter list: Recommended FIRST, then practical <=8 km shelters, then group-fitting eligible, then rest by distance
    shelters.sort(
        key=lambda s: (
            1 if s.is_recommended else 0,
            1 if (s.distance_m is None or s.distance_m <= 8000.0) else 0,
            1 if fit_map[s.shelter_id]["fits_group"] else 0,
            fit_map[s.shelter_id]["redistribution_score"],
            -(s.distance_m or 0.0),
        ),
        reverse=True,
    )

    closest_eligible = min(candidates, key=lambda pair: pair[0].distance_m if pair[0].distance_m is not None else 1e9)
    note: str | None = None
    if closest_eligible[0].shelter_id != best.shelter_id:
        c_sh, c_info = closest_eligible
        c_pct = f"{round(c_info['occupancy_ratio'] * 100)}% full" if c_info["occupancy_ratio"] is not None else "lower fit"
        b_pct = f"{round(best_info['occupancy_ratio'] * 100)}% full" if best_info["occupancy_ratio"] is not None else "available"
        ctx_tag = f" for {disaster_type} response" if disaster_type != "auto" else ""
        note = (
            f"Redistributed{ctx_tag}: {best.name} ({b_pct}) prioritized over closer "
            f"{c_sh.name} ({c_pct}) to avoid overcrowding and match member/resource needs."
        )
    elif disaster_type != "auto" or group.has_special_requirements:
        rem_txt = f"{best_info['remaining_capacity']} spots free" if best_info["remaining_capacity"] is not None else "capacity unconfirmed"
        note = f"Matched for {group.total_size} member{'s' if group.total_size > 1 else ''}" + (
            f" ({disaster_type} scenario, {rem_txt})." if disaster_type != "auto" else f" ({rem_txt})."
        )

    return best, note, fit_map
