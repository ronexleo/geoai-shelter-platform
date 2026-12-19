export interface DimensionBreakdown {
  name: string;
  weight: number;
  raw_score: number | null;
  weighted_contribution: number;
  data_status: "verified" | "unverified" | "model" | "stale" | "missing" | "demonstration";
  evidence: string[];
  missing: string[];
}

export interface ScoreResult {
  suitability_score: number;
  confidence_score: number;
  eligibility_status: "eligible" | "eligible_with_caution" | "ineligible" | "unverified";
  marker_color: "green" | "orange" | "red" | "grey";
  risk_classification: "low" | "moderate" | "high" | "critical" | "unknown";
  critical_flags: string[];
  warnings: string[];
  missing_information: string[];
  explanation: string;
  dimensions: DimensionBreakdown[];
  weights_version: string;
  disclaimer: string;
  calculated_at: string;
}

export interface ShelterSummary {
  shelter_id: number;
  name: string;
  latitude: number;
  longitude: number;
  address: string | null;
  shelter_type: string;
  total_capacity: number | null;
  current_occupancy: number | null;
  occupancy_updated_at: string | null;
  operational_status: string;
  structural_verification: string;
  medical_facilities: string;
  food_availability: string;
  water_availability: string;
  electricity_availability: string;
  sanitation: string;
  accessibility_information: string | null;
  wheelchair_accessible: boolean | null;
  pet_friendly?: boolean;
  baby_friendly?: boolean;
  elderly_friendly?: boolean;
  contact_person: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  elevation_m: number | null;
  source: string;
  verification_status: string;
  is_demo: boolean;
  last_verified_at: string | null;
  updated_at: string | null;
  distance_m: number | null;
  score: ScoreResult | null;
  is_recommended: boolean;
  group_fit?: {
    fits_group: boolean;
    remaining_capacity: number | null;
    occupancy_ratio: number | null;
    redistribution_score: number;
    blockers: string[];
    reasons: string[];
  } | null;
  occupancy_trend?: "filling_fast" | "limited_space" | "stable" | "full" | "unknown";
  urgency_note?: string | null;
  incoming_last_hour?: number;
  occupancy_forecast?: {
    status: string;
    is_simulated_forecast: boolean;
    basis?: string;
    current_pct?: number;
    estimated_hourly_inflow?: number;
    projected_1h_pct?: number;
    projected_3h_pct?: number;
    projected_6h_pct?: number;
    estimated_hours_to_full?: number | null;
    note: string;
  } | null;
  resource_shortages?: {
    resource: string;
    reported_status: string;
    shortage_risk: "adequate" | "watch" | "shortage_likely" | "critical_shortage" | "insufficient_data";
    note: string;
  }[];
}

export interface FamilyGroup {
  adults: number;
  children: number;
  elderly: number;
  disabilities: number;
  needs_medical: boolean;
}

export type HeatmapMode = "off" | "flood" | "fog" | "landslide" | "fire" | "earthquake" | "roads" | "availability" | "supply_shortage";

export type DisasterScenario = "auto" | "flood" | "fire" | "cyclone" | "earthquake" | "landslide" | "fog";

export interface DisasterNeeds {
  disaster_type: string;
  disaster_label: string;
  total_members: number;
  required_resources: string[];
  member_needs: string[];
}

export interface RegionProfile {
  region_name: string;
  region_classification: string;
  terrain: { elevation_m: number | null; slope_deg: number | null; local_relief_m: number | null };
  live_weather: {
    temperature_c: number | null;
    humidity_pct: number | null;
    visibility_m: number | null;
    wind_speed_kmh: number | null;
    rain_72h_mm: number | null;
    river_discharge_ratio: number | null;
  };
  hazards: { id: string; label: string; level: "low" | "moderate" | "high"; summary: string }[];
  active_alert_count: number;
  sources: string[];
  evaluated_at: string;
}

export interface RouteHazardHit {
  kind: "road_closure" | "disaster_event";
  id: number;
  title: string;
  severity: string;
  accessibility_status?: string | null;
  source: string;
  is_official: boolean;
  is_simulated: boolean;
}

export interface RouteStep {
  instruction: string;
  maneuver_type?: string;
  modifier?: string;
  road_name?: string;
  location?: [number, number] | null; // [lon, lat]
  distance_m: number;
  duration_s: number;
}

export interface RouteCandidate {
  route_index: number;
  distance_m: number;
  duration_s: number;
  geometry: { type: "LineString"; coordinates: [number, number][] };
  steps: RouteStep[];
  route_status: "unverified_clear_of_known_hazards" | "caution_hazards_nearby" | "blocked_by_hazard" | "unavailable";
  status_label: string;
  hazard_intersections: RouteHazardHit[];
  is_selected: boolean;
}

export interface RouteResponse {
  shelter_id: number;
  shelter_name: string;
  origin: { latitude: number; longitude: number };
  destination: { latitude: number; longitude: number };
  profile: string;
  routing_engine: string;
  route_status: "unverified_clear_of_known_hazards" | "caution_hazards_nearby" | "blocked_by_hazard" | "unavailable";
  status_banner: string;
  selected_route: RouteCandidate | null;
  alternatives: RouteCandidate[];
  warnings: string[];
  disclaimer: string;
  calculated_at: string;
}

export interface EvidenceItem {
  category:
    | "verified_fact"
    | "official_warning"
    | "model_prediction"
    | "unverified_info"
    | "unknown_condition"
    | "demonstration_data";
  text: string;
  source?: string | null;
}

export interface ShelterRiskReport {
  shelter_id: number;
  shelter_name: string;
  generated_by: "gemini" | "deterministic_fallback";
  gemini_model: string | null;
  overall_suitability: string;
  suitability_score: number;
  confidence_level: string;
  confidence_score: number;
  eligibility_status: string;
  verified_information: EvidenceItem[];
  potential_risks: EvidenceItem[];
  missing_information: string[];
  facility_shortages: string[];
  route_warnings: string[];
  why_not_suitable: string[];
  alternative_shelters: {
    shelter_id: number;
    name: string;
    suitability_score: number | null;
    confidence_score: number | null;
    eligibility_status: string | null;
    distance_m: number | null;
    is_demo: boolean;
  }[];
  summary: string;
  disclaimer: string;
  generated_at: string;
}

export interface DisasterEvent {
  event_id: number;
  disaster_type: string;
  event_kind: string;
  severity: string;
  title: string;
  description: string | null;
  area_description: string | null;
  geometry: any | null;
  geometry_kind: string;
  magnitude: number | null;
  source: string;
  source_url: string | null;
  sender: string | null;
  is_official: boolean;
  is_simulated: boolean;
  reported_at: string;
  expires_at: string | null;
  confidence: number;
  distance_m: number | null;
}

export interface RoadCondition {
  road_id: number;
  road_name: string | null;
  accessibility_status: string;
  hazard_type: string;
  description: string | null;
  source: string;
  is_official: boolean;
  is_simulated: boolean;
  last_updated: string;
  geometry: any;
}

export interface HospitalFacility {
  facility_id: number;
  name: string;
  facility_type: string;
  latitude: number;
  longitude: number;
  emergency: string | null;
  source: string;
  distance_m: number;
}

export interface RecommendationsPayload {
  origin: { latitude: number; longitude: number };
  group?: FamilyGroup & { total_size: number };
  disaster_type?: DisasterScenario;
  disaster_needs?: DisasterNeeds;
  redistribution_note?: string | null;
  recommended_shelter: ShelterSummary | null;
  recommended_route: RouteResponse | null;
  shelters: ShelterSummary[];
  data_freshness: {
    hazard_feeds_available: boolean;
    latest_feed_age_minutes: number | null;
    evaluated_at: string;
  };
  disclaimer: string;
}

export interface MapLayerState {
  shelters: boolean;
  floodExposure: boolean;
  disasterRisk: boolean;
  roadClosures: boolean;
  hospitals: boolean;
  evacuationRoutes: boolean;
}

export interface UserSession {
  token: string;
  user: { user_id: number; name: string; email: string; role: string };
}

export interface Reservation {
  reservation_id: number;
  booking_code: string;
  shelter_id: number;
  shelter_name: string;
  shelter_address: string | null;
  shelter_latitude: number;
  shelter_longitude: number;
  shelter_contact_person: string | null;
  shelter_contact_phone: string | null;
  shelter_contact_email: string | null;
  user_name: string;
  contact_id: string;
  party_size: number;
  special_needs: string | null;
  status: "coming" | "arrived" | "cancelled";
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
  cancelled_at: string | null;
  cancellation_token?: string | null;
}

export interface SOSAlert {
  id: number;
  user_name?: string | null;
  contact_id?: string | null;
  latitude: number;
  longitude: number;
  party_size: number;
  medical_needs?: string | null;
  message?: string | null;
  status: "pending" | "acknowledged" | "resolved";
  created_at: string;
  acknowledged_at?: string | null;
  acknowledged_by?: string | null;
  cancellation_token?: string | null;
}

export interface ShelterInventoryItem {
  shelter_id: number;
  resource_type: "food_kits" | "water_liters" | "blankets" | "medicine_kits";
  quantity: number;
  unit: string;
  last_restocked?: string | null;
  updated_at?: string | null;
}

export interface SpecialNeedsFilter {
  pet_friendly: boolean;
  baby_friendly: boolean;
  elderly_friendly: boolean;
}

export interface AssistantAction {
  type: "navigate" | "inspect";
  shelter_id: number;
  label: string;
}

export interface MeshMessage {
  id: number;
  message_id: string;
  payload_type: "shelter_rec" | "sos_alert" | "road_report" | "safe_broadcast" | "reunification_match";
  payload: any;
  sender_device_id: string | null;
  sender_lat: number | null;
  sender_lon: number | null;
  created_at: string;
  is_simulated: boolean;
}

export interface ReunificationProfile {
  id: number;
  reunification_code: string;
  seeker_name: string | null;
  seeker_contact: string | null;
  missing_person_name: string | null;
  missing_person_description: string | null;
  shelter_id: number | null;
  shelter_name?: string | null;
  match_confidence?: number | null;
  status: "active" | "matched" | "cancelled" | "expired";
  created_at: string;
  expires_at: string;
}

export interface ReunificationMatch {
  id: number;
  profile_id: number;
  matched_profile_id: number | null;
  shelter_id: number | null;
  shelter_name?: string | null;
  reunification_code?: string;
  match_confidence: number | null;
  matched_at: string;
}

export interface EmergencyContact {
  id: number;
  contact_name: string;
  contact_phone: string;
  contact_email: string | null;
  relationship: string | null;
  is_primary: boolean;
}

export interface SafetyBroadcast {
  id: number;
  latitude: number;
  longitude: number;
  status_message: string;
  shelter_id: number | null;
  shelter_name?: string | null;
  sent_via: string;
  recipients_count: number;
  created_at: string;
}

export interface NavigationIntent {
  session_id: string;
  shelter_id: number;
  origin_lat: number;
  origin_lon: number;
  route_geometry?: any;
  headcount: number;
}

export interface CongestionFeature {
  type?: "Feature";
  geometry: { type: "LineString"; coordinates: [number, number][] };
  properties: {
    congestion_level: number;
    affected_shelters: number[];
    shelter_name?: string;
    active_nav_sessions?: number;
    label: string;
    is_simulated?: boolean;
  };
}

export interface AudioBeaconState {
  enabled: boolean;
  bearingToNext: number | null;
  distanceToNextM: number | null;
  beepIntervalMs: number;
}
