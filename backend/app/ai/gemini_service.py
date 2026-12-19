"""Server-side Gemini AI integration (official google-genai SDK) + deterministic fallback.

STRICT SAFETY RULES:
- Uses the official `google-genai` Interactions API (`client.interactions.create`) with
  `gemini-4-hydrogen` and structured JSON output (`response_format`).
- Gemini NEVER invents shelter locations, occupancy, road conditions, inspections, or alerts.
- Gemini NEVER overrides DSSI critical safety rules or declares a shelter "safe" without evidence.
- If GEMINI_API_KEY is missing, times out, or fails, the deterministic fallback produces a
  complete, transparent risk report / assistant response so the LLM is never a single point of failure.
"""
from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.schemas.api import (
    AssistantResponse,
    EvidenceItem,
    RouteResponse,
    ShelterDetail,
    ShelterRiskReport,
    ShelterSummary,
)

log = logging.getLogger(__name__)

DISCLAIMER = (
    "This assessment is generated from available database records and configurable safety-score weights. "
    "It is not an official safety guarantee. Verify conditions locally before leaving and follow NDMA/SDMA authorities."
)


class _GeminiRiskNarrative(BaseModel):
    summary: str = Field(description="2-3 sentence factual explanation grounded strictly in the provided JSON.")
    why_not_suitable: list[str] = Field(description="Bullet reasons this shelter may not be suitable, based only on provided facts.")
    route_warnings: list[str] = Field(description="Route warnings grounded only in provided route/road facts.")


class _GeminiAssistantOutput(BaseModel):
    answer: str = Field(description="Clear, concise emergency guidance grounded ONLY in the provided structured context.")


def _confidence_label(score: float) -> str:
    if score >= 80:
        return f"High ({score:.0f}/100)"
    if score >= 55:
        return f"Moderate ({score:.0f}/100)"
    return f"Low ({score:.0f}/100)"


def _build_deterministic_report(
    shelter: ShelterDetail,
    alternatives: list[ShelterSummary],
    route: RouteResponse | None = None,
) -> ShelterRiskReport:
    sc = shelter.score
    assert sc is not None

    verified_info: list[EvidenceItem] = []
    potential_risks: list[EvidenceItem] = []
    facility_shortages: list[str] = []
    route_warnings: list[str] = []
    why_not: list[str] = []

    base_cat = "demonstration_data" if shelter.is_demo else (
        "verified_fact" if shelter.verification_status in ("official", "verified") else "unverified_info"
    )

    if shelter.operational_status != "unknown":
        verified_info.append(EvidenceItem(
            category=base_cat,
            text=f"Operational status: {shelter.operational_status}",
            source=shelter.source,
        ))
    if shelter.structural_verification != "unknown":
        verified_info.append(EvidenceItem(
            category=base_cat,
            text=f"Structural verification: {shelter.structural_verification.replace('_', ' ')}",
            source=shelter.source,
        ))
    if shelter.total_capacity is not None and shelter.current_occupancy is not None:
        verified_info.append(EvidenceItem(
            category=base_cat,
            text=f"Occupancy: {shelter.current_occupancy} / {shelter.total_capacity}",
            source=shelter.source,
        ))
    if shelter.elevation_m is not None:
        verified_info.append(EvidenceItem(
            category="model_prediction",
            text=f"Ground elevation: {shelter.elevation_m:.1f} m (Copernicus DEM GLO-90)",
            source=shelter.elevation_source or "openmeteo_elevation",
        ))

    for haz in shelter.nearby_hazards:
        cat = "official_warning" if haz.get("is_official") else (
            "demonstration_data" if haz.get("is_simulated") else "unverified_info"
        )
        potential_risks.append(EvidenceItem(
            category=cat,
            text=f"{haz.get('disaster_type', 'hazard').upper()} ({haz.get('severity')}): {haz.get('title')}",
            source=haz.get("source"),
        ))

    for ind in shelter.model_indicators:
        if ind.get("indicator") == "river_discharge_ratio" and ind.get("value") is not None:
            potential_risks.append(EvidenceItem(
                category="model_prediction",
                text=f"GloFAS v4 river discharge forecast: {ind['value']}x mean baseline (model forecast, not official warning)",
                source=ind.get("source"),
            ))

    for flag in sc.critical_flags:
        potential_risks.append(EvidenceItem(category=base_cat, text=f"CRITICAL: {flag}", source="dssi_engine"))
        why_not.append(flag)

    for w in sc.warnings:
        potential_risks.append(EvidenceItem(category="unverified_info", text=w, source="dssi_engine"))
        if w not in why_not:
            why_not.append(w)

    if shelter.medical_facilities in ("none", "unknown"):
        facility_shortages.append(f"Medical facilities: {shelter.medical_facilities}")
    for fname, val in [
        ("Food", shelter.food_availability),
        ("Drinking water", shelter.water_availability),
        ("Electricity", shelter.electricity_availability),
        ("Sanitation", shelter.sanitation),
    ]:
        if val in ("none", "limited", "unknown"):
            facility_shortages.append(f"{fname}: {val}")

    if route is not None:
        route_warnings.append(route.status_banner)
        for w in route.warnings:
            if w not in route_warnings:
                route_warnings.append(w)
    else:
        route_warnings.append("Route from your current GPS location has not been checked yet; road accessibility is unverified.")

    alt_list = [
        {
            "shelter_id": a.shelter_id,
            "name": a.name,
            "suitability_score": a.score.suitability_score if a.score else None,
            "confidence_score": a.score.confidence_score if a.score else None,
            "eligibility_status": a.score.eligibility_status if a.score else None,
            "distance_m": a.distance_m,
            "is_demo": a.is_demo,
        }
        for a in alternatives
        if a.shelter_id != shelter.shelter_id and a.score and a.score.eligibility_status in ("eligible", "eligible_with_caution")
    ][:3]

    return ShelterRiskReport(
        shelter_id=shelter.shelter_id,
        shelter_name=shelter.name,
        generated_by="deterministic_fallback",
        gemini_model=None,
        overall_suitability=f"{sc.eligibility_status.replace('_', ' ').title()} ({sc.suitability_score}/100)",
        suitability_score=sc.suitability_score,
        confidence_level=_confidence_label(sc.confidence_score),
        confidence_score=sc.confidence_score,
        eligibility_status=sc.eligibility_status,
        verified_information=verified_info,
        potential_risks=potential_risks,
        missing_information=sc.missing_information,
        facility_shortages=facility_shortages,
        route_warnings=route_warnings,
        why_not_suitable=why_not,
        alternative_shelters=alt_list,
        summary=sc.explanation,
        disclaimer=DISCLAIMER,
        generated_at=datetime.now(timezone.utc),
    )


def _call_gemini_structured_sync(prompt: str, system_instruction: str, schema_cls: type[BaseModel]) -> BaseModel:
    from google import genai

    s = get_settings()
    client = genai.Client(api_key=s.gemini_api_key.get_secret_value())
    interaction = client.interactions.create(
        model=s.gemini_model,
        system_instruction=system_instruction,
        input=prompt,
        store=False,
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": schema_cls.model_json_schema(),
        },
    )
    return schema_cls.model_validate_json(interaction.output_text)


async def generate_shelter_risk_report(
    shelter: ShelterDetail,
    alternatives: list[ShelterSummary],
    route: RouteResponse | None = None,
) -> ShelterRiskReport:
    base = _build_deterministic_report(shelter, alternatives, route)
    s = get_settings()
    if not s.gemini_enabled:
        return base

    system_instruction = (
        "You are an emergency shelter risk analyst. Explain the structured shelter assessment clearly and concisely. "
        "STRICT RULES: Use ONLY facts present in the input JSON. NEVER invent shelter locations, occupancy, road status, "
        "inspections, or disaster alerts. NEVER use the acronym 'DSSI' — always say 'safety score'. "
        "NEVER declare a shelter 'safe' if structural_verification is not 'verified_safe', if critical_flags is non-empty, "
        "or if hazard data is stale — tell users to verify locally before leaving. Clearly distinguish demonstration data, "
        "verified facts, official warnings, model predictions, and unknown conditions."
    )
    context_payload = {
        "shelter_name": shelter.name,
        "is_demo": shelter.is_demo,
        "verification_status": shelter.verification_status,
        "operational_status": shelter.operational_status,
        "structural_verification": shelter.structural_verification,
        "capacity": shelter.total_capacity,
        "occupancy": shelter.current_occupancy,
        "suitability_score": base.suitability_score,
        "confidence_score": base.confidence_score,
        "eligibility_status": base.eligibility_status,
        "critical_flags": shelter.score.critical_flags if shelter.score else [],
        "warnings": shelter.score.warnings if shelter.score else [],
        "missing_information": base.missing_information,
        "facility_shortages": base.facility_shortages,
        "route_warnings": base.route_warnings,
        "nearby_hazards": [
            {"type": h.get("disaster_type"), "severity": h.get("severity"), "title": h.get("title"), "official": h.get("is_official")}
            for h in shelter.nearby_hazards[:5]
        ],
    }

    try:
        narrative = await asyncio.wait_for(
            asyncio.to_thread(
                _call_gemini_structured_sync,
                f"Generate a concise, grounded risk narrative from this structured shelter record:\n{json.dumps(context_payload)}",
                system_instruction,
                _GeminiRiskNarrative,
            ),
            timeout=s.gemini_timeout_seconds,
        )
        base.summary = narrative.summary
        if narrative.why_not_suitable:
            base.why_not_suitable = narrative.why_not_suitable
        if narrative.route_warnings:
            base.route_warnings = narrative.route_warnings
        base.generated_by = "gemini"
        base.gemini_model = s.gemini_model
    except Exception as exc:
        log.warning("Gemini risk report fallback triggered (%s: %s)", type(exc).__name__, str(exc)[:180])

    return base


DOMAIN_KEYWORDS = {
    "shelter", "shelters", "camp", "relief", "refuge", "evacuate", "evacuation", "safe", "safety",
    "route", "routes", "direction", "directions", "navigate", "navigation", "road", "roads", "way",
    "path", "shortest", "nearest", "closest", "distance", "drive", "walk", "travel", "reach", "go",
    "flood", "floods", "flooding", "cyclone", "storm", "hurricane", "earthquake", "quake", "tremor",
    "fire", "tsunami", "landslide", "rain", "weather", "fog", "heatwave", "cold", "disaster", "hazard",
    "alert", "alerts", "warning", "warnings", "ndma", "imd", "sachet", "emergency", "helpline", "help",
    "medical", "hospital", "clinic", "doctor", "first aid", "food", "water", "drinking", "electricity",
    "power", "sanitation", "toilet", "wheelchair", "accessible", "accessibility", "capacity", "occupancy",
    "full", "open", "closed", "unsafe", "structure", "structural", "score", "suitability", "confidence",
    "recommend", "recommended", "compare", "alternative", "alternatives", "risk", "report", "status",
    "where", "nearby", "near", "around", "here", "location", "map", "layer", "layers",
    "visibility", "mudslide", "slope", "hill", "hills", "mountain", "region", "area", "zone",
    "predict", "prediction", "forecast", "phone", "call", "contact", "number", "filling",
    "crowded", "overcrowded", "hurry", "fast", "members", "member", "family", "children",
    "elderly", "disability", "disabilities", "register", "registration", "reserve", "cancel",
    "resource", "resources", "burn", "burns", "ice", "medicine", "medicines", "smoke", "kit",
    "pack", "bring", "need", "needs", "supplies", "supply", "inventory", "stock", "trauma", "oxygen",
    "blanket", "blankets", "pet", "pets", "baby", "infant", "senior", "sos", "112", "1078", "108",
}

OUT_OF_SCOPE_REPLY = (
    "I'm specialized in emergency disaster response and shelter navigation, so I can't help with general topics. "
    "Here is what I can help you with right now:\n"
    "• \"Which is the highest-ranked eligible shelter near me?\"\n"
    "• \"Compare the top 2 shelters for my family members\"\n"
    "• \"What active disaster alerts or road closures are nearby?\"\n"
    "• \"Which nearby shelters have medical facilities, food, or water?\""
)


def is_in_emergency_scope(message: str) -> bool:
    tokens = set(message.lower().replace("?", " ").replace(",", " ").replace(".", " ").split())
    if tokens & DOMAIN_KEYWORDS:
        return True
    low = message.lower()
    return any(phrase in low for phrase in ("first aid", "how do i get", "how to reach", "what should i do"))


def _build_intent_answer(
    *,
    message: str,
    shelters: list[ShelterSummary],
    alerts: list[dict[str, Any]],
    selected_shelter: ShelterDetail | None,
    route: RouteResponse | None,
    region_profile: dict[str, Any] | None = None,
    hospitals: list[dict[str, Any]] | None = None,
    disaster_needs: dict[str, Any] | None = None,
) -> str:
    low = message.lower()
    rec = next((sh for sh in shelters if sh.is_recommended), None)
    target = selected_shelter or rec

    # 0a. Nearest Hospitals / Trauma / Burn Care
    if any(w in low for w in ("hospital", "hospitals", "trauma", "burn", "burns", "ambulance")):
        lines: list[str] = []
        if hospitals:
            lines.append("Nearest real hospitals / medical facilities:")
            for h in hospitals[:5]:
                km = round((h.get("distance_m") or 0) / 1000.0, 1)
                lines.append(f"• {h.get('name')} ({km} km, {h.get('facility_type', 'hospital')})")
        if "burn" in low or "fire" in low:
            lines.append("Burn / Fire First-Aid: Cool minor burns under clean running water (never apply ice directly to severe burns), cover with sterile dressing, and seek emergency hospital care (108 / 112).")
        if rec:
            lines.append(f"Best matched shelter with medical/water support: {rec.name} (Medical: {rec.medical_facilities.replace('_', ' ')}, Water: {rec.water_availability}).")
        return "\n\n".join(lines) if lines else "No hospital records found nearby. Dial 108 (Ambulance) or 112 immediately."

    # 0b. Disaster Resources & Predicted Member Needs
    if any(w in low for w in ("resource", "resources", "need", "needs", "pack", "bring", "kit", "medicine", "ice", "smoke", "supplies", "members", "children", "elderly", "disabilities")):
        lines = []
        if disaster_needs:
            lines.append(f"Predicted Needs — {disaster_needs['disaster_label']} ({disaster_needs['total_members']} member(s)):")
            lines.append("Essential Shelter Resources:\n" + "\n".join(f"• {r}" for r in disaster_needs["required_resources"]))
            if disaster_needs.get("member_needs"):
                lines.append("Member-Specific Requirements:\n" + "\n".join(f"• {m}" for m in disaster_needs["member_needs"]))
        if rec:
            gf = rec.group_fit or {}
            matched = gf.get("matched_resources") or []
            lines.append(
                f"Best Matched Shelter: {rec.name} (Safety score {rec.score.suitability_score if rec.score else '?'}/100"
                + (f", {gf.get('remaining_capacity')} spots free" if gf.get("remaining_capacity") is not None else "")
                + ")."
                + (f" Matched: {'; '.join(matched[:2])}." if matched else "")
            )
        return "\n\n".join(lines)

    # 0c. Contact / Call Shelter
    if any(w in low for w in ("phone", "call", "contact", "number", "helpline")):
        lines: list[str] = []
        if target:
            lines.append(
                f"Shelter contact for {target.name}: {target.contact_phone or '112 / 1078'}"
                + (f" ({target.contact_person})" if target.contact_person else "")
                + (f" · {target.contact_email}" if target.contact_email else "")
            )
        lines.append("National Emergency Helplines (India): 112 (Emergency) | 1078 (NDMA Disaster) | 108 (Ambulance) | 101 (Fire).")
        return "\n\n".join(lines)

    # 1. Regional Risk Prediction / Fog / Landslide / Intense Flood / Weather Forecast
    if any(w in low for w in ("region", "predict", "forecast", "fog", "visibility", "landslide", "mudslide", "slope", "weather", "intense")):
        lines = []
        if region_profile:
            lines.append(
                f"Region Assessment — {region_profile['region_name']}\n"
                f"Terrain & Zone: {region_profile['region_classification']}"
            )
            wx = region_profile.get("live_weather") or {}
            lines.append(
                f"Live Conditions: Visibility {round(wx['visibility_m'] / 1000, 1) if wx.get('visibility_m') is not None else '—'} km, "
                f"72h Rain {wx.get('rain_72h_mm', '—')} mm, Wind {wx.get('wind_speed_kmh', '—')} km/h, "
                f"River Discharge {wx.get('river_discharge_ratio') or '—'}x mean."
            )
            for h in region_profile.get("hazards") or []:
                lines.append(f"• {h['label']} [{h['level'].upper()}]: {h['summary']}")
            if "fog" in low or "visibility" in low:
                lines.append("Dense Fog Guidance: Use low-beam headlights, reduce speed, avoid unnecessary highway travel, and allow extra travel time to shelters.")
            if "landslide" in low or "slope" in low:
                lines.append("Landslide Guidance: Move away from steep slopes, drainage channels, and unstable embankments during heavy rainfall.")
        if alerts:
            lines.append("Active Official Alerts:\n" + "\n".join(f"• [{a.get('severity', '').upper()}] {a.get('title')}" for a in alerts[:3]))
        return "\n\n".join(lines) if lines else "Regional weather and hazard telemetry is currently unavailable."

    # 1b. Filling Fast / Crowding / Urgency
    if any(w in low for w in ("filling", "crowded", "overcrowded", "hurry", "fast", "rush")):
        fast = [s for s in shelters if s.occupancy_trend == "filling_fast"]
        stable = [s for s in shelters if s.occupancy_trend == "stable" and s.score and s.score.eligibility_status == "eligible"]
        lines = []
        if fast:
            lines.append("Shelters filling fast right now:")
            for s in fast[:3]:
                lines.append(f"• {s.name}: {s.urgency_note or 'High occupancy — depart promptly.'}")
        else:
            lines.append("No nearby eligible shelters are currently flagged as filling fast.")
        if stable:
            lines.append(f"Lower-congestion alternative: {stable[0].name} ({stable[0].current_occupancy}/{stable[0].total_capacity} occupied).")
        return "\n".join(lines)

    # 2. Directions / Shortest Route / Distance / Road Hazards
    if any(w in low for w in ("route", "direction", "shortest", "how to reach", "how do i get", "navigate", "way", "distance", "road")):
        lines: list[str] = []
        if route and route.selected_route:
            km = route.selected_route.distance_m / 1000.0
            mins = max(1, round(route.selected_route.duration_s / 60.0))
            lines.append(
                f"Shortest accessible route to {route.shelter_name}: {km:.2f} km (~{mins} min, {route.profile})."
            )
            lines.append(f"Route status: {route.status_banner}")
            if route.selected_route.steps:
                top_steps = [f"{i + 1}. {st['instruction']} ({round(st['distance_m'])} m)" for i, st in enumerate(route.selected_route.steps[:5])]
                lines.append("Key directions:\n" + "\n".join(top_steps))
            if route.alternatives:
                alt = route.alternatives[0]
                lines.append(
                    f"Alternative route available: {alt.distance_m / 1000:.2f} km (~{max(1, round(alt.duration_s / 60))} min, status: {alt.route_status.replace('_', ' ')})."
                )
        elif target:
            dist = f"{target.distance_m / 1000:.1f} km" if target.distance_m is not None else "unknown distance"
            lines.append(f"Target shelter: {target.name} ({dist}). Click 'Calculate Route' in the shelter panel to view turn-by-turn directions on the map.")
        else:
            lines.append("No eligible shelter is currently available near your location to route to. Follow local emergency authorities (112 / 1078).")
        return "\n\n".join(lines)

    # 2. Facilities: Medical / Food / Water / Wheelchair / Capacity
    if any(w in low for w in ("medical", "hospital", "clinic", "doctor", "food", "water", "electricity", "sanitation", "wheelchair", "accessible", "capacity", "space", "occupancy")):
        eligible = [s for s in shelters if s.score and s.score.eligibility_status in ("eligible", "eligible_with_caution")]
        if not eligible:
            return "No eligible shelters with confirmed facilities are recorded near your current location."
        lines = ["Facility summary for nearby eligible shelters:"]
        for s in eligible[:4]:
            occ = f"{s.current_occupancy}/{s.total_capacity}" if s.current_occupancy is not None and s.total_capacity is not None else "unknown occupancy"
            dist = f"{s.distance_m / 1000:.1f} km" if s.distance_m is not None else ""
            lines.append(
                f"• {s.name} ({dist}): Medical={s.medical_facilities.replace('_', ' ')}, "
                f"Water={s.water_availability}, Food={s.food_availability}, Occupancy={occ}, "
                f"Wheelchair={'yes' if s.wheelchair_accessible else 'unknown/no'}."
            )
        return "\n".join(lines)

    # 3. Compare shelters
    if any(w in low for w in ("compare", "difference", "better", "options", "alternatives", "list")):
        if not shelters:
            return "No shelters are recorded near your current location."
        lines = ["Top nearby shelters compared by Safety Score & Confidence:"]
        for s in shelters[:4]:
            dist = f"{s.distance_m / 1000:.1f} km from location" if s.distance_m is not None else "?"
            sc = s.score
            lines.append(
                f"• {s.name} ({dist}) — {sc.eligibility_status.replace('_', ' ').upper() if sc else 'unknown'} | "
                f"Safety score {sc.suitability_score if sc else '?'}/100 | Confidence {sc.confidence_score if sc else '?'}/100 | "
                f"Status: {s.operational_status}"
            )
        return "\n".join(lines)

    # 4. Disaster alerts & hazard-specific safety guidance
    if any(w in low for w in ("flood", "cyclone", "earthquake", "fire", "tsunami", "alert", "warning", "weather", "disaster", "hazard")):
        lines = []
        if alerts:
            lines.append(f"Active alerts in database near your region ({len(alerts)}):")
            for a in alerts[:4]:
                lines.append(f"• [{a.get('severity', 'unknown').upper()}] {a.get('disaster_type', 'alert')}: {a.get('title')} (Source: {a.get('source')})")
        else:
            lines.append("No active official disaster alerts are currently recorded near your location.")
        if "flood" in low:
            lines.append("Flood safety: Move to higher ground immediately, never walk or drive through moving floodwater, and avoid downed power lines.")
        elif "cyclone" in low or "storm" in low:
            lines.append("Cyclone safety: Stay indoors away from windows, turn off gas/main power if instructed, and follow IMD/SDMA evacuation orders.")
        elif "earthquake" in low or "quake" in low:
            lines.append("Earthquake safety: Drop, Cover, and Hold On during shaking; afterward move to an open assembly area away from damaged structures.")
        elif "fire" in low:
            lines.append("Urban fire safety: Stay low below smoke, evacuate via stairs (never elevators), and call Fire Services (101) or 112.")
        return "\n".join(lines)

    # 5. Selected shelter risk / why unsafe / default recommendation summary
    lines = []
    if selected_shelter and selected_shelter.score:
        lines.append(f"Selected shelter: {selected_shelter.name} — {selected_shelter.score.explanation}")
        if selected_shelter.score.critical_flags:
            lines.append("Critical issues: " + "; ".join(selected_shelter.score.critical_flags))
        if selected_shelter.score.missing_information:
            lines.append("Missing info: " + ", ".join(selected_shelter.score.missing_information[:4]))
    elif rec and rec.score:
        dist_txt = f" ({rec.distance_m / 1000:.1f} km from location)" if rec.distance_m is not None else ""
        lines.append(
            f"Recommended eligible shelter{dist_txt}: {rec.name} — "
            f"Safety score {rec.score.suitability_score}/100, Confidence {rec.score.confidence_score}/100. Verify locally before leaving."
        )
    else:
        lines.append("No verified eligible shelter is currently recorded near your location.")

    if alerts:
        lines.append(f"Active regional alerts ({len(alerts)}): " + "; ".join(f"{a['severity'].upper()} {a['disaster_type']}: {a['title']}" for a in alerts[:2]))
    lines.append("Emergency helplines (India): 112 (National) | 1078 (NDMA) | 108 (Ambulance) | 101 (Fire).")
    return "\n\n".join(lines)


LANG_NAMES: dict[str, str] = {
    "en-IN": "English",
    "hi-IN": "Hindi (हिन्दी)",
    "or-IN": "Odia (ଓଡ଼ିଆ)",
    "bn-IN": "Bengali (বাংলা)",
    "te-IN": "Telugu (తెలుగు)",
    "ta-IN": "Tamil (தமிழ்)",
    "mr-IN": "Marathi (मराठी)",
    "gu-IN": "Gujarati (ગુજરાતી)",
    "kn-IN": "Kannada (ಕನ್ನಡ)",
    "ml-IN": "Malayalam (മലയാളം)",
    "pa-IN": "Punjabi (ਪੰਜਾਬੀ)",
    "ur-IN": "Urdu (اردو)",
}


async def run_emergency_assistant(
    *,
    message: str,
    shelters: list[ShelterSummary],
    alerts: list[dict[str, Any]],
    selected_shelter: ShelterDetail | None = None,
    route: RouteResponse | None = None,
    region_profile: dict[str, Any] | None = None,
    hospitals: list[dict[str, Any]] | None = None,
    disaster_needs: dict[str, Any] | None = None,
    language: str = "en-IN",
) -> AssistantResponse:
    s = get_settings()
    ref_shelters = [
        {
            "shelter_id": sh.shelter_id,
            "name": sh.name,
            "distance_m": sh.distance_m,
            "operational_status": sh.operational_status,
            "structural_verification": sh.structural_verification,
            "suitability_score": sh.score.suitability_score if sh.score else None,
            "confidence_score": sh.score.confidence_score if sh.score else None,
            "eligibility_status": sh.score.eligibility_status if sh.score else None,
            "is_recommended": sh.is_recommended,
            "is_demo": sh.is_demo,
            "critical_flags": sh.score.critical_flags if sh.score else [],
        }
        for sh in shelters[:6]
    ]
    ref_alerts = [
        {
            "disaster_type": a.get("disaster_type"),
            "severity": a.get("severity"),
            "title": a.get("title"),
            "area_description": a.get("area_description"),
            "source": a.get("source"),
            "is_official": a.get("is_official"),
        }
        for a in alerts[:6]
    ]

    # Strict domain guardrail: refuse off-topic queries immediately
    # Build interactive suggested actions & contextual follow-up options so the user always has clear next steps
    eligible_shelters = [
        sh for sh in shelters
        if sh.score and sh.score.eligibility_status in ("eligible", "eligible_with_caution")
    ]
    top_sh = next((sh for sh in eligible_shelters if sh.is_recommended), eligible_shelters[0] if eligible_shelters else None)
    second_sh = next((sh for sh in eligible_shelters if top_sh and sh.shelter_id != top_sh.shelter_id), None)

    suggested_actions: list[dict[str, Any]] = []
    if top_sh:
        short_name = top_sh.name.replace("[DEMO] ", "")
        suggested_actions.append({
            "type": "navigate",
            "shelter_id": top_sh.shelter_id,
            "label": f"Navigate to {short_name[:28]}",
        })
        suggested_actions.append({
            "type": "inspect",
            "shelter_id": top_sh.shelter_id,
            "label": f"Inspect {short_name[:28]}",
        })
    if second_sh:
        short2 = second_sh.name.replace("[DEMO] ", "")
        suggested_actions.append({
            "type": "inspect",
            "shelter_id": second_sh.shelter_id,
            "label": f"Alternative: {short2[:24]}",
        })

    follow_up_prompts = [
        "Compare top 2 shelters near me",
        "Check route hazards & road closures",
        "Which shelters have medical, food & water?",
        "Show pet, baby & elderly friendly shelters",
        "What active disaster alerts are near me?",
    ]

    if not is_in_emergency_scope(message):
        return AssistantResponse(
            answer=OUT_OF_SCOPE_REPLY,
            generated_by="deterministic_fallback",
            gemini_model=None,
            referenced_shelters=[],
            active_official_alerts=[],
            suggested_actions=suggested_actions[:1],
            follow_up_prompts=follow_up_prompts[:4],
            safety_notice=DISCLAIMER,
            generated_at=datetime.now(timezone.utc),
        )

    fallback_answer = _build_intent_answer(
        message=message,
        shelters=shelters,
        alerts=alerts,
        selected_shelter=selected_shelter,
        route=route,
        region_profile=region_profile,
        hospitals=hospitals,
        disaster_needs=disaster_needs,
    )

    # Enrich deterministic answer for special-needs queries (pet, baby, elderly, helpline)
    low_q = message.lower()
    if any(k in low_q for k in ("pet", "baby", "infant", "elderly", "senior", "wheelchair")):
        matched = [
            sh for sh in eligible_shelters
            if (("pet" in low_q and sh.pet_friendly)
                or (("baby" in low_q or "infant" in low_q) and sh.baby_friendly)
                or (("elderly" in low_q or "senior" in low_q) and sh.elderly_friendly)
                or ("wheelchair" in low_q and sh.wheelchair_accessible))
        ]
        if matched:
            lines = ["Special-needs matching shelters (from available shelter records):"]
            for m in matched[:4]:
                tags = []
                if m.pet_friendly:
                    tags.append("Pet-friendly")
                if m.baby_friendly:
                    tags.append("Baby-friendly")
                if m.elderly_friendly:
                    tags.append("Elderly-friendly")
                if m.wheelchair_accessible:
                    tags.append("Wheelchair")
                dist = f"{m.distance_m / 1000:.1f} km from location" if m.distance_m is not None else "nearby"
                sc_val = f"{m.score.suitability_score:.0f}/100" if m.score else "N/A"
                lines.append(f"• {m.name} ({dist}, Safety score {sc_val}) — {', '.join(tags)}")
            fallback_answer = "\n".join(lines)
        else:
            fallback_answer = (
                "No nearby eligible shelters explicitly match all requested special-needs tags right now. "
                + fallback_answer
            )
    # Rich survival & first-aid checklist handler for real-world disaster guidance
    elif any(k in low_q for k in ("pack", "kit", "bring", "first aid", "survive", "burn", "smoke", "cyclone", "earthquake", "flood", "fog", "landslide")) and not any(k in low_q for k in ("route", "compare", "nearest", "shelter", "alert")):
        if "fire" in low_q or "burn" in low_q or "smoke" in low_q:
            fallback_answer = (
                "Urban Fire & Smoke Emergency Checklist:\n"
                "• Stay low under smoke; cover nose/mouth with a damp cloth.\n"
                "• Never use elevators; feel closed doors with the back of your hand before opening.\n"
                "• Cool minor burns under clean running water for 10–20 min (never apply ice or butter).\n"
                "• Dial 101 (Fire) / 108 (Ambulance) / 112 (National Emergency)."
            )
        elif "earthquake" in low_q or "quake" in low_q:
            fallback_answer = (
                "Earthquake Safety Checklist:\n"
                "• Indoors: DROP, COVER under sturdy furniture, HOLD ON. Stay away from glass and heavy shelves.\n"
                "• Outdoors: Move to an open area clear of buildings, trees, and power lines.\n"
                "• Expect aftershocks; do not re-enter cracked buildings until verified structurally safe."
            )
        elif "fog" in low_q:
            fallback_answer = (
                "Dense Fog Safety Guidance:\n"
                "• Avoid non-essential highway driving; use low-beam headlights and fog lamps (never high beams).\n"
                "• Keep extra following distance and follow official NDMA/IMD visibility advisories.\n"
                "• Keep warm layers and respiratory medication handy for elderly and children."
            )
        else:
            fallback_answer = (
                "Flood / Cyclone / Landslide Evacuation Kit & Safety:\n"
                "• Essential Go-Bag: 3L drinking water/person, dry rations, torch + batteries, power bank, ID docs in waterproof pouch, 7-day essential medicines, whistle.\n"
                "• Never walk or drive through moving floodwater (15 cm can knock you down; 60 cm can sweep a car).\n"
                "• Move early to higher ground or your top recommended eligible shelter."
            )
    elif any(k in low_q for k in ("helpline", "phone", "number", "sos", "112", "1078")):
        fallback_answer = (
            "India Emergency Helplines:\n"
            "• National Emergency: 112\n"
            "• NDMA Disaster Helpline: 1078\n"
            "• Ambulance: 108 · Fire: 101 · Police: 100\n"
            "• NDRF Control Room: 011-24363260\n\n"
            "You can also tap the red SOS button on the map to broadcast your GPS & member count directly to the Admin Console."
        )

    # Native-language deterministic summary for all 12 Indian languages when Gemini key isn't active
    if language != "en-IN" and top_sh is not None:
        dist_km = f"{top_sh.distance_m / 1000:.1f}" if top_sh.distance_m is not None else "nearby"
        sc_num = f"{top_sh.score.suitability_score:.0f}" if top_sh.score else "—"
        cf_num = f"{top_sh.score.confidence_score:.0f}" if top_sh.score else "—"
        sh_clean = top_sh.name.replace("[DEMO] ", "")
        alt_clean = second_sh.name.replace("[DEMO] ", "") if second_sh else ""
        native_templates: dict[str, str] = {
            "hi-IN": f"लाइव डेटा के अनुसार सबसे सुरक्षित आश्रय स्थल {sh_clean} है ({dist_km} किमी दूर, उपयुक्तता स्कोर {sc_num}/100, विश्वसनीयता {cf_num}/100)।"
                     + (f" वैकल्पिक आश्रय: {alt_clean}।" if alt_clean else "")
                     + " आपातकालीन हेल्पलाइन: 112 / NDMA 1078। नेविगेशन शुरू करने के लिए नीचे दिए बटन पर क्लिक करें।",
            "or-IN": f"ଲାଇଭ୍ ତଥ୍ୟ ଅନୁଯାୟୀ ସବୁଠାରୁ ସୁରକ୍ଷିତ ଆଶ୍ରୟସ୍ଥଳ ହେଉଛି {sh_clean} ({dist_km} କି.ମି. ଦୂର, ସ୍କୋର {sc_num}/100)।"
                     + (f" ବିକଳ୍ପ ଆଶ୍ରୟସ୍ଥଳ: {alt_clean}।" if alt_clean else "")
                     + " ଜରୁରୀକାଳୀନ ହେଲ୍ପଲାଇନ୍: 112 / 1078।",
            "bn-IN": f"লাইভ ডেটা অনুযায়ী সবচেয়ে নিরাপদ আশ্রয়কেন্দ্র হলো {sh_clean} ({dist_km} কিমি দূরে, স্কোর {sc_num}/100)।"
                     + (f" বিকল্প আশ্রয়কেন্দ্র: {alt_clean}।" if alt_clean else "")
                     + " জরুরি হেল্পলাইন: 112 / NDMA 1078।",
            "te-IN": f"లైవ్ డేటా ప్రకారం అత్యంత సురక్షితమైన ఆశ్రయం {sh_clean} ({dist_km} కి.మీ దూరం, స్కోర్ {sc_num}/100)."
                     + (f" ప్రత్యామ్నాయ ఆశ్రయం: {alt_clean}." if alt_clean else "")
                     + " అత్యవసర హెల్ప్‌లైన్: 112 / 1078.",
            "ta-IN": f"நேரடி தரவின்படி பாதுகாப்பான முகாம் {sh_clean} ({dist_km} கி.மீ தொலைவில், மதிப்பெண் {sc_num}/100)."
                     + (f" மாற்று முகாம்: {alt_clean}." if alt_clean else "")
                     + " அவசர உதவி எண்: 112 / 1078.",
            "mr-IN": f"लाइव्ह डेटानुसार सर्वात सुरक्षित निवारा केंद्र {sh_clean} आहे ({dist_km} किमी अंतरावर, स्कोर {sc_num}/100)."
                     + (f" पर्यायी निवारा: {alt_clean}." if alt_clean else "")
                     + " आपत्कालीन हेल्पलाइन: 112 / 1078.",
            "gu-IN": f"લાઇવ ડેટા મુજબ સૌથી સુરક્ષિત આશ્રયસ્થાન {sh_clean} છે ({dist_km} કિમી દૂર, સ્કોર {sc_num}/100)."
                     + (f" વૈકલ્પિક આશ્રય: {alt_clean}." if alt_clean else "")
                     + " કટોકટી હેલ્પલાઇન: 112 / 1078.",
            "kn-IN": f"ಲೈವ್ ಡೇಟಾ ಪ್ರಕಾರ ಅತ್ಯಂತ ಸುರಕ್ಷಿತ ಆಶ್ರಯ {sh_clean} ({dist_km} ಕಿ.ಮೀ ದೂರ, ಸ್ಕೋರ್ {sc_num}/100)."
                     + (f" ಪರ್ಯಾಯ ಆಶ್ರಯ: {alt_clean}." if alt_clean else "")
                     + " ತುರ್ತು ಸಹಾಯವಾಣಿ: 112 / 1078.",
            "ml-IN": f"തത്സമയ ഡാറ്റ പ്രകാരം ഏറ്റവും സുരക്ഷിതമായ അഭയകേന്ദ്രം {sh_clean} ആണ് ({dist_km} കി.മീ അകലെ, സ്കോർ {sc_num}/100)."
                     + (f" ബദൽ കേന്ദ്രം: {alt_clean}." if alt_clean else "")
                     + " അടിയന്തര ഹെൽപ്പ്‌ലൈൻ: 112 / 1078.",
            "pa-IN": f"ਲਾਈਵ ਡਾਟਾ ਅਨੁਸਾਰ ਸਭ ਤੋਂ ਸੁਰੱਖਿਅਤ ਆਸਰਾ {sh_clean} ਹੈ ({dist_km} ਕਿਲੋਮੀਟਰ ਦੂਰ, ਸਕੋਰ {sc_num}/100)।"
                     + (f" ਬਦਲਵਾਂ ਆਸਰਾ: {alt_clean}।" if alt_clean else "")
                     + " ਐਮਰਜੈਂਸੀ ਹੈਲਪਲਾਈਨ: 112 / 1078।",
            "ur-IN": f"لائیو ڈیٹا کے مطابق سب سے محفوظ پناہ گاہ {sh_clean} ہے ({dist_km} کلومیٹر دور، اسکور {sc_num}/100)۔"
                     + (f" متبادل پناہ گاہ: {alt_clean}۔" if alt_clean else "")
                     + " ایمرجنسی ہیلپ لائن: 112 / 1078۔",
        }
        if language in native_templates:
            fallback_answer = native_templates[language]

    if not s.gemini_enabled:
        return AssistantResponse(
            answer=fallback_answer,
            generated_by="deterministic_fallback",
            gemini_model=None,
            referenced_shelters=ref_shelters,
            active_official_alerts=ref_alerts,
            suggested_actions=suggested_actions,
            follow_up_prompts=follow_up_prompts,
            safety_notice=DISCLAIMER,
            generated_at=datetime.now(timezone.utc),
        )

    lang_label = LANG_NAMES.get(language, "English")
    system_instruction = (
        "You are an emergency information assistant for a GeoAI disaster shelter platform. "
        "STRICT RULES:\n"
        "1. Answer ONLY questions related to disasters, shelters, routes, directions, hazards, and facilities. "
        "If the user asks anything unrelated, refuse politely.\n"
        "2. Answer ONLY from the structured JSON context provided. NEVER invent shelters, coordinates, occupancy, "
        "road status, or disaster warnings.\n"
        "3. NEVER override critical_flags or recommend an ineligible shelter.\n"
        "4. Clearly label demonstration records (is_demo=true) as demonstration data, not operational shelters.\n"
        "5. NEVER use the acronym 'DSSI' — always say 'safety score'. NEVER call a shelter 'safe' or 'safest' when data is stale or unverified; remind users to verify locally before leaving.\n"
        "6. Keep answers concise, calm, and actionable.\n"
        f"7. Respond clearly in {lang_label} (use natural everyday phrasing suitable for voice readout)."
    )
    payload = {
        "user_question": message,
        "region_hazard_profile": region_profile,
        "disaster_and_member_needs": disaster_needs,
        "nearest_hospitals": hospitals or [],
        "selected_shelter": selected_shelter.model_dump(mode="json") if selected_shelter else None,
        "route": route.model_dump(mode="json") if route else None,
        "nearby_shelters": ref_shelters,
        "active_alerts": ref_alerts,
    }
    try:
        out = await asyncio.wait_for(
            asyncio.to_thread(
                _call_gemini_structured_sync,
                json.dumps(payload),
                system_instruction,
                _GeminiAssistantOutput,
            ),
            timeout=s.gemini_timeout_seconds,
        )
        return AssistantResponse(
            answer=out.answer,
            generated_by="gemini",
            gemini_model=s.gemini_model,
            referenced_shelters=ref_shelters,
            active_official_alerts=ref_alerts,
            suggested_actions=suggested_actions,
            follow_up_prompts=follow_up_prompts,
            safety_notice=DISCLAIMER,
            generated_at=datetime.now(timezone.utc),
        )
    except Exception as exc:
        log.warning("Gemini assistant fallback triggered (%s)", type(exc).__name__)
        return AssistantResponse(
            answer=fallback_answer,
            generated_by="deterministic_fallback",
            gemini_model=None,
            referenced_shelters=ref_shelters,
            active_official_alerts=ref_alerts,
            suggested_actions=suggested_actions,
            follow_up_prompts=follow_up_prompts,
            safety_notice=DISCLAIMER,
            generated_at=datetime.now(timezone.utc),
        )


class _GeminiCompareOutput(BaseModel):
    recommended_shelter_id: int | None = Field(description="shelter_id of best matching shelter, or null if none eligible")
    explanation: str = Field(description="Concise 2-4 sentence explanation of which shelter matches the user's group needs best and why.")
    key_tradeoffs: list[str] = Field(description="2-4 concrete bullet tradeoffs grounded only in the provided shelter records.")


async def compare_shelters_ai(
    shelters: list[ShelterSummary],
    group_profile: dict[str, Any],
    best_shelter_id: int | None,
) -> dict[str, Any]:
    """Compare 2-3 shelters and explain which better matches the user's group needs."""
    s = get_settings()
    best = next((sh for sh in shelters if sh.shelter_id == best_shelter_id), None)

    tradeoffs: list[str] = []
    for sh in shelters:
        sc = sh.score
        gf = sh.group_fit or {}
        rem = gf.get("remaining_capacity")
        occ_txt = (
            f"{sh.current_occupancy}/{sh.total_capacity} ({rem} free)"
            if sh.current_occupancy is not None and sh.total_capacity is not None
            else "capacity unknown"
        )
        dist_txt = f"{sh.distance_m / 1000:.1f} km" if sh.distance_m is not None else "distance unknown"
        tradeoffs.append(
            f"{sh.name}: {dist_txt}, {occ_txt}, Safety score {sc.suitability_score if sc else '?'}/100, "
            f"structure {sh.structural_verification.replace('_', ' ')}, medical {sh.medical_facilities.replace('_', ' ')}, "
            f"wheelchair {'yes' if sh.wheelchair_accessible else 'no/unknown'}."
        )

    if best:
        gf = best.group_fit or {}
        reasons = gf.get("reasons") or []
        fallback_exp = (
            f"{best.name} is the strongest match for your group of {group_profile['total_size']} "
            f"(Safety score {best.score.suitability_score if best.score else '?'}/100, redistribution score {gf.get('redistribution_score', '?')}/100). "
            + (" ".join(reasons[:3]) if reasons else "It balances available capacity, structural verification, and proximity.")
        )
    else:
        fallback_exp = (
            f"None of the compared shelters currently satisfy both safety eligibility and confirmed remaining capacity "
            f"for a group of {group_profile['total_size']}. Consider other eligible shelters or contact local authorities (112 / 1078)."
        )

    if not s.gemini_enabled:
        return {
            "recommended_shelter_id": best_shelter_id,
            "explanation": fallback_exp,
            "key_tradeoffs": tradeoffs,
            "generated_by": "deterministic_fallback",
            "gemini_model": None,
        }

    system_instruction = (
        "You are an emergency shelter comparison analyst. Compare ONLY the provided shelters for the given family group. "
        "NEVER recommend a shelter whose fits_group is false or eligibility_status is ineligible. "
        "NEVER invent capacity, medical, or accessibility facts."
    )
    payload = {
        "family_group": group_profile,
        "engine_recommended_shelter_id": best_shelter_id,
        "shelters": [
            {
                "shelter_id": sh.shelter_id,
                "name": sh.name,
                "distance_m": sh.distance_m,
                "operational_status": sh.operational_status,
                "structural_verification": sh.structural_verification,
                "total_capacity": sh.total_capacity,
                "current_occupancy": sh.current_occupancy,
                "medical_facilities": sh.medical_facilities,
                "food_availability": sh.food_availability,
                "water_availability": sh.water_availability,
                "wheelchair_accessible": sh.wheelchair_accessible,
                "suitability_score": sh.score.suitability_score if sh.score else None,
                "confidence_score": sh.score.confidence_score if sh.score else None,
                "eligibility_status": sh.score.eligibility_status if sh.score else None,
                "group_fit": sh.group_fit,
            }
            for sh in shelters
        ],
    }
    try:
        out = await asyncio.wait_for(
            asyncio.to_thread(
                _call_gemini_structured_sync,
                json.dumps(payload),
                system_instruction,
                _GeminiCompareOutput,
            ),
            timeout=s.gemini_timeout_seconds,
        )
        # Never allow LLM to override the engine's hard group/safety gate
        return {
            "recommended_shelter_id": best_shelter_id,
            "explanation": out.explanation,
            "key_tradeoffs": out.key_tradeoffs or tradeoffs,
            "generated_by": "gemini",
            "gemini_model": s.gemini_model,
        }
    except Exception as exc:
        log.warning("Gemini compare fallback triggered (%s)", type(exc).__name__)
        return {
            "recommended_shelter_id": best_shelter_id,
            "explanation": fallback_exp,
            "key_tradeoffs": tradeoffs,
            "generated_by": "deterministic_fallback",
            "gemini_model": None,
        }
