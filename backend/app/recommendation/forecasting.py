"""Prototype Predictive Overcrowding & Resource Shortage Estimator.

IMPORTANT:
- All projections are explicitly labelled as SIMULATED / PROTOTYPE forecasts until validated
  against historical disaster operations data.
- Never fabricates predictions when capacity, occupancy, or supply status is unknown;
  explicitly returns 'insufficient_data'.
"""
from __future__ import annotations

from typing import Any


def compute_occupancy_forecast(
    row: dict[str, Any],
    incoming_people_1h: int = 0,
) -> dict[str, Any]:
    """Project 1h, 3h, and 6h occupancy based on current occupancy and recent hourly inflow."""
    cap = row.get("total_capacity")
    occ = row.get("current_occupancy")
    op = row.get("operational_status")

    if op in ("closed", "unsafe"):
        return {
            "status": "unavailable",
            "is_simulated_forecast": True,
            "note": "Shelter is closed or unsafe — no occupancy forecast applicable.",
        }

    if not cap or cap <= 0 or occ is None:
        return {
            "status": "insufficient_data",
            "is_simulated_forecast": True,
            "note": "Insufficient data: total capacity or current occupancy is unknown.",
        }

    current_pct = round((occ / cap) * 100.0, 1)
    # Use real observed pre-registration inflow if available; otherwise a conservative
    # prototype baseline rate proportional to current utilization (clearly marked simulated).
    if incoming_people_1h > 0:
        hourly_rate = float(incoming_people_1h)
        basis = f"observed inflow ({incoming_people_1h} pre-registered in last hour)"
    else:
        # Prototype baseline: 4% of capacity/hr when open & active, 2% when limited
        hourly_rate = round(cap * (0.04 if op == "open" else 0.02), 1)
        basis = "simulated baseline demand model (no recent inflow records)"

    proj_1h = min(cap, round(occ + hourly_rate))
    proj_3h = min(cap, round(occ + hourly_rate * 3))
    proj_6h = min(cap, round(occ + hourly_rate * 6))

    remaining = max(0, cap - occ)
    hours_to_full = round(remaining / hourly_rate, 1) if (remaining > 0 and hourly_rate > 0) else (0.0 if remaining == 0 else None)

    return {
        "status": "ok",
        "is_simulated_forecast": True,
        "basis": basis,
        "current_pct": current_pct,
        "estimated_hourly_inflow": hourly_rate,
        "projected_1h_pct": round((proj_1h / cap) * 100.0, 1),
        "projected_3h_pct": round((proj_3h / cap) * 100.0, 1),
        "projected_6h_pct": round((proj_6h / cap) * 100.0, 1),
        "estimated_hours_to_full": hours_to_full,
        "note": (
            f"Simulated forecast ({basis}): projected {round((proj_3h / cap) * 100)}% full in 3h"
            + (f" (~{hours_to_full}h to capacity)." if hours_to_full is not None and hours_to_full <= 12 else ".")
        ),
    }


def compute_resource_shortages(row: dict[str, Any]) -> list[dict[str, Any]]:
    """Estimate shortage risk across Food, Water, Medical, Blankets, Electricity, and Sanitation.
    Never fabricates a shortage estimate when underlying status is unknown.
    """
    cap = row.get("total_capacity")
    occ = row.get("current_occupancy")
    occ_ratio = (occ / cap) if (cap and cap > 0 and occ is not None) else None

    def _eval(name: str, status: str | None) -> dict[str, Any]:
        st = (status or "unknown").lower()
        if st == "unknown":
            return {
                "resource": name,
                "reported_status": "unknown",
                "shortage_risk": "insufficient_data",
                "note": "Insufficient data — supply status not reported.",
            }
        if st == "none":
            return {
                "resource": name,
                "reported_status": "none",
                "shortage_risk": "critical_shortage",
                "note": f"No {name.lower()} reported on-site.",
            }
        if st == "limited":
            if occ_ratio is not None and occ_ratio >= 0.75:
                return {
                    "resource": name,
                    "reported_status": "limited",
                    "shortage_risk": "shortage_likely",
                    "note": f"Limited {name.lower()} under high occupancy ({round(occ_ratio * 100)}% full) — replenishment needed.",
                }
            return {
                "resource": name,
                "reported_status": "limited",
                "shortage_risk": "watch",
                "note": f"Limited {name.lower()} reported; monitor as occupancy rises.",
            }
        # adequate / staffed_clinic / first_aid
        if occ_ratio is not None and occ_ratio >= 0.90:
            return {
                "resource": name,
                "reported_status": st,
                "shortage_risk": "watch",
                "note": f"Currently {st.replace('_', ' ')}, but >90% occupancy increases depletion rate.",
            }
        return {
            "resource": name,
            "reported_status": st,
            "shortage_risk": "adequate",
            "note": f"Reported {st.replace('_', ' ')}.",
        }

    # Blankets are not tracked as a separate DB column yet — explicitly disclose insufficient_data
    return [
        _eval("Food", row.get("food_availability")),
        _eval("Drinking Water", row.get("water_availability")),
        _eval("Medical Supplies", row.get("medical_facilities")),
        {
            "resource": "Blankets & Bedding",
            "reported_status": "unknown",
            "shortage_risk": "insufficient_data",
            "note": "Insufficient data — blanket inventory is not yet reported in shelter records.",
        },
        _eval("Electricity", row.get("electricity_availability")),
        _eval("Sanitation", row.get("sanitation")),
    ]
