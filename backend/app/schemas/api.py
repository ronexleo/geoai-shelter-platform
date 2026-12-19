"""Pydantic request and response schemas for the REST API."""
from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"

# --- Auth ---------------------------------------------------------------------------------

class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    email: str = Field(..., pattern=EMAIL_PATTERN, max_length=254)
    password: str = Field(..., min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(..., pattern=EMAIL_PATTERN, max_length=254)
    password: str = Field(..., min_length=1, max_length=128)


class FirebaseLoginRequest(BaseModel):
    id_token: str = Field(..., min_length=20)


class UserOut(BaseModel):
    user_id: int
    name: str
    email: str
    role: str
    created_at: datetime | None = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


# --- Scoring & Shelters -------------------------------------------------------------------

class DimensionBreakdown(BaseModel):
    name: str
    weight: float
    raw_score: float | None = None
    weighted_contribution: float
    data_status: Literal["verified", "unverified", "model", "stale", "missing", "demonstration"]
    evidence: list[str] = Field(default_factory=list)
    missing: list[str] = Field(default_factory=list)


class ScoreResult(BaseModel):
    suitability_score: float = Field(..., ge=0, le=100)
    confidence_score: float = Field(..., ge=0, le=100)
    eligibility_status: Literal["eligible", "eligible_with_caution", "ineligible", "unverified"]
    marker_color: Literal["green", "orange", "red", "grey"]
    risk_classification: Literal["low", "moderate", "high", "critical", "unknown"]
    critical_flags: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    missing_information: list[str] = Field(default_factory=list)
    explanation: str
    dimensions: list[DimensionBreakdown]
    weights_version: str
    disclaimer: str = (
        "Suitability reflects available evidence under initial configurable weights, "
        "not an operationally validated safety guarantee or survival probability."
    )
    calculated_at: datetime


class ShelterSummary(BaseModel):
    shelter_id: int
    name: str
    latitude: float
    longitude: float
    address: str | None = None
    shelter_type: str
    total_capacity: int | None = None
    current_occupancy: int | None = None
    occupancy_updated_at: datetime | None = None
    operational_status: str
    structural_verification: str
    medical_facilities: str
    food_availability: str
    water_availability: str
    electricity_availability: str
    sanitation: str
    facilities_updated_at: datetime | None = None
    accessibility_information: str | None = None
    wheelchair_accessible: bool | None = None
    pet_friendly: bool = False
    baby_friendly: bool = False
    elderly_friendly: bool = False
    contact_person: str | None = None
    contact_phone: str | None = None
    contact_email: str | None = None
    elevation_m: float | None = None
    elevation_source: str | None = None
    source: str
    source_reference: str | None = None
    verification_status: str
    is_demo: bool
    last_verified_at: datetime | None = None
    updated_at: datetime | None = None
    distance_m: float | None = None
    score: ScoreResult | None = None
    is_recommended: bool = False
    group_fit: dict[str, Any] | None = None
    occupancy_trend: Literal["filling_fast", "limited_space", "stable", "full", "unknown"] = "unknown"
    urgency_note: str | None = None
    incoming_last_hour: int = 0
    occupancy_forecast: dict[str, Any] | None = None
    resource_shortages: list[dict[str, Any]] = Field(default_factory=list)


class ShelterDetail(ShelterSummary):
    inspections: list[dict[str, Any]] = Field(default_factory=list)
    recent_updates: list[dict[str, Any]] = Field(default_factory=list)
    nearby_hazards: list[dict[str, Any]] = Field(default_factory=list)
    model_indicators: list[dict[str, Any]] = Field(default_factory=list)


# --- Admin Mutations ----------------------------------------------------------------------

class ShelterCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=300)
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    address: str | None = Field(None, max_length=500)
    shelter_type: Literal[
        "cyclone_shelter", "flood_shelter", "multipurpose", "school",
        "community_hall", "relief_camp", "assembly_point", "hospital_annex",
        "religious_building", "stadium", "other", "unknown",
    ] = "multipurpose"
    total_capacity: int | None = Field(None, ge=0, le=500000)
    current_occupancy: int | None = Field(None, ge=0, le=500000)
    operational_status: Literal["open", "limited", "full", "closed", "unsafe", "standby", "unknown"] = "unknown"
    structural_verification: Literal["verified_safe", "minor_damage", "unsafe", "pending", "unknown"] = "unknown"
    medical_facilities: Literal["staffed_clinic", "first_aid", "none", "unknown"] = "unknown"
    food_availability: Literal["adequate", "limited", "none", "unknown"] = "unknown"
    water_availability: Literal["adequate", "limited", "none", "unknown"] = "unknown"
    electricity_availability: Literal["adequate", "limited", "none", "unknown"] = "unknown"
    sanitation: Literal["adequate", "limited", "none", "unknown"] = "unknown"
    accessibility_information: str | None = Field(None, max_length=500)
    wheelchair_accessible: bool | None = None
    pet_friendly: bool | None = None
    baby_friendly: bool | None = None
    elderly_friendly: bool | None = None
    contact_person: str | None = Field(None, max_length=200)
    contact_phone: str | None = Field(None, max_length=100)
    contact_email: str | None = Field(None, max_length=200)
    source: str = "admin_manual"
    verification_status: Literal["official", "verified", "unverified", "demonstration"] = "unverified"


class ShelterUpdateRequest(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=300)
    address: str | None = Field(None, max_length=500)
    shelter_type: str | None = None
    total_capacity: int | None = Field(None, ge=0, le=500000)
    current_occupancy: int | None = Field(None, ge=0, le=500000)
    operational_status: Literal["open", "limited", "full", "closed", "unsafe", "standby", "unknown"] | None = None
    structural_verification: Literal["verified_safe", "minor_damage", "unsafe", "pending", "unknown"] | None = None
    medical_facilities: Literal["staffed_clinic", "first_aid", "none", "unknown"] | None = None
    food_availability: Literal["adequate", "limited", "none", "unknown"] | None = None
    water_availability: Literal["adequate", "limited", "none", "unknown"] | None = None
    electricity_availability: Literal["adequate", "limited", "none", "unknown"] | None = None
    sanitation: Literal["adequate", "limited", "none", "unknown"] | None = None
    accessibility_information: str | None = Field(None, max_length=500)
    wheelchair_accessible: bool | None = None
    pet_friendly: bool | None = None
    baby_friendly: bool | None = None
    elderly_friendly: bool | None = None
    contact_person: str | None = Field(None, max_length=200)
    contact_phone: str | None = Field(None, max_length=100)
    contact_email: str | None = Field(None, max_length=200)
    verification_status: Literal["official", "verified", "unverified", "demonstration", "rejected"] | None = None
    note: str | None = Field(None, max_length=500)
    expected_updated_at: datetime | None = None


class InspectionCreate(BaseModel):
    inspection_authority: str = Field(..., min_length=2, max_length=200)
    structural_status: Literal["verified_safe", "minor_damage", "unsafe", "pending"]
    inspection_date: date
    valid_until: date | None = None
    notes: str | None = Field(None, max_length=1000)


class RoadConditionCreate(BaseModel):
    road_name: str | None = Field(None, max_length=200)
    accessibility_status: Literal["closed", "impassable", "restricted", "caution", "open"]
    hazard_type: Literal["flooding", "debris", "collapse", "fire", "landslide", "traffic_control", "other"]
    description: str | None = Field(None, max_length=500)
    geometry_geojson: dict[str, Any]
    is_official: bool = False
    is_simulated: bool = False
    expires_hours: int | None = Field(24, ge=1, le=720)


class DisasterEventCreate(BaseModel):
    disaster_type: Literal[
        "flood", "cyclone", "earthquake", "fire", "tsunami", "landslide",
        "heavy_rain", "thunderstorm", "heatwave", "cold_wave", "fog",
        "avalanche", "evacuation_order", "other",
    ]
    event_kind: Literal["warning", "watch", "advisory", "evacuation_order", "observation", "forecast", "report"] = "warning"
    severity: Literal["extreme", "severe", "moderate", "minor", "unknown"]
    title: str = Field(..., min_length=3, max_length=300)
    description: str | None = Field(None, max_length=2000)
    area_description: str | None = Field(None, max_length=500)
    geometry_geojson: dict[str, Any] | None = None
    is_official: bool = False
    is_simulated: bool = False
    expires_hours: int = Field(24, ge=1, le=720)
    confidence: float = Field(0.8, ge=0, le=1)


# --- Routing ------------------------------------------------------------------------------

class RouteHazardHit(BaseModel):
    kind: Literal["road_closure", "disaster_event"]
    id: int
    title: str
    severity: str
    accessibility_status: str | None = None
    source: str
    is_official: bool
    is_simulated: bool = False


class RouteCandidate(BaseModel):
    route_index: int
    distance_m: float
    duration_s: float
    geometry: dict[str, Any]
    steps: list[dict[str, Any]] = Field(default_factory=list)
    route_status: Literal["unverified_clear_of_known_hazards", "caution_hazards_nearby", "blocked_by_hazard", "unavailable"]
    status_label: str
    hazard_intersections: list[RouteHazardHit] = Field(default_factory=list)
    is_selected: bool = False


class RouteResponse(BaseModel):
    shelter_id: int
    shelter_name: str
    origin: dict[str, float]
    destination: dict[str, float]
    profile: str
    routing_engine: str
    route_status: Literal["unverified_clear_of_known_hazards", "caution_hazards_nearby", "blocked_by_hazard", "unavailable"]
    status_banner: str
    selected_route: RouteCandidate | None = None
    alternatives: list[RouteCandidate] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    disclaimer: str = (
        "Routing uses OpenStreetMap road geometry post-checked against recorded hazards. "
        "It is NOT a verified safe evacuation route; always follow local emergency authorities."
    )
    calculated_at: datetime


# --- AI Risk Report & Assistant -----------------------------------------------------------

class EvidenceItem(BaseModel):
    category: Literal["verified_fact", "official_warning", "model_prediction", "unverified_info", "unknown_condition", "demonstration_data"]
    text: str
    source: str | None = None


class ShelterRiskReport(BaseModel):
    model_config = ConfigDict(extra="ignore")

    shelter_id: int
    shelter_name: str
    generated_by: Literal["gemini", "deterministic_fallback"]
    gemini_model: str | None = None
    overall_suitability: str
    suitability_score: float
    confidence_level: str
    confidence_score: float
    eligibility_status: str
    verified_information: list[EvidenceItem]
    potential_risks: list[EvidenceItem]
    missing_information: list[str]
    facility_shortages: list[str]
    route_warnings: list[str]
    why_not_suitable: list[str]
    alternative_shelters: list[dict[str, Any]]
    summary: str
    disclaimer: str
    generated_at: datetime


class AssistantRequest(BaseModel):
    message: str = Field(..., min_length=2, max_length=1500)
    latitude: float | None = Field(None, ge=-90, le=90)
    longitude: float | None = Field(None, ge=-180, le=180)
    selected_shelter_id: int | None = None
    compare_shelter_ids: list[int] = Field(default_factory=list, max_length=4)
    disaster_type: str = Field("auto", pattern="^(auto|flood|fire|cyclone|earthquake|landslide|fog)$")
    adults: int = Field(1, ge=1, le=20)
    children: int = Field(0, ge=0, le=20)
    elderly: int = Field(0, ge=0, le=20)
    disabilities: int = Field(0, ge=0, le=20)
    needs_medical: bool = False
    language: str = Field("en-IN", max_length=16)


class AssistantResponse(BaseModel):
    answer: str
    generated_by: Literal["gemini", "deterministic_fallback"]
    gemini_model: str | None = None
    referenced_shelters: list[dict[str, Any]] = Field(default_factory=list)
    active_official_alerts: list[dict[str, Any]] = Field(default_factory=list)
    suggested_actions: list[dict[str, Any]] = Field(default_factory=list)
    follow_up_prompts: list[str] = Field(default_factory=list)
    safety_notice: str
    generated_at: datetime


# --- Shelter Reservations -----------------------------------------------------------------

class ReservationCreate(BaseModel):
    user_name: str | None = Field(None, max_length=200)
    contact_id: str | None = Field(None, max_length=200, description="Optional phone/email; omitted in anonymous mode")
    anonymous: bool = False
    party_size: int = Field(1, ge=1, le=20)
    special_needs: str | None = Field(None, max_length=500)
    origin_lat: float | None = Field(None, ge=-90, le=90)
    origin_lon: float | None = Field(None, ge=-180, le=180)


class ReservationCancelRequest(BaseModel):
    reason: str | None = Field(None, max_length=300)
    cancellation_token: str | None = Field(None, max_length=100)


class AdminReservationStatusRequest(BaseModel):
    status: Literal["coming", "arrived", "cancelled"]
    reason: str | None = Field(None, max_length=300)


class CompareSheltersRequest(BaseModel):
    shelter_ids: list[int] = Field(..., min_length=2, max_length=3)
    latitude: float | None = Field(None, ge=-90, le=90)
    longitude: float | None = Field(None, ge=-180, le=180)
    adults: int = Field(1, ge=1, le=20)
    children: int = Field(0, ge=0, le=20)
    elderly: int = Field(0, ge=0, le=20)
    disabilities: int = Field(0, ge=0, le=20)
    needs_medical: bool = False
    language: str = Field("en-IN", max_length=16)


class ReservationOut(BaseModel):
    reservation_id: int
    booking_code: str
    shelter_id: int
    shelter_name: str
    shelter_address: str | None = None
    shelter_latitude: float
    shelter_longitude: float
    shelter_contact_person: str | None = None
    shelter_contact_phone: str | None = None
    shelter_contact_email: str | None = None
    user_name: str
    contact_id: str
    party_size: int
    special_needs: str | None = None
    status: Literal["coming", "arrived", "cancelled"]
    cancel_reason: str | None = None
    created_at: datetime
    updated_at: datetime
    cancelled_at: datetime | None = None
    cancellation_token: str | None = None


# --- SOS Emergency Broadcasts & Supply Inventory -----------------------------------------

class SOSCreateRequest(BaseModel):
    user_name: str | None = Field(None, max_length=200)
    contact_id: str | None = Field(None, max_length=100)
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    party_size: int = Field(1, ge=1, le=50)
    medical_needs: str | None = Field(None, max_length=500)
    message: str | None = Field(None, max_length=1000)


class SOSAlertOut(BaseModel):
    id: int
    user_name: str | None = None
    contact_id: str | None = None
    latitude: float
    longitude: float
    party_size: int
    medical_needs: str | None = None
    message: str | None = None
    status: Literal["pending", "acknowledged", "resolved"]
    created_at: datetime
    acknowledged_at: datetime | None = None
    acknowledged_by: str | None = None
    cancellation_token: str | None = None


class SupplyInventoryItem(BaseModel):
    shelter_id: int
    resource_type: Literal["food_kits", "water_liters", "blankets", "medicine_kits"]
    quantity: int
    unit: str
    last_restocked: datetime | None = None
    updated_at: datetime | None = None


class SupplyInventoryPatchRequest(BaseModel):
    items: list[dict[str, Any]] = Field(..., min_length=1, max_length=10)
