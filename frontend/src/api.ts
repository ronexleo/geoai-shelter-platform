import type {
  DisasterEvent,
  DisasterScenario,
  FamilyGroup,
  HeatmapMode,
  HospitalFacility,
  RecommendationsPayload,
  RegionProfile,
  RoadCondition,
  RouteResponse,
  ShelterRiskReport,
  UserSession,
} from "./types";

const BASE = "";
const REQUEST_TIMEOUT_MS = 25000;

function friendlyRequestError(status?: number, detail?: string, cause?: unknown): Error {
  if (status === 429) return new Error("Too many requests right now. Please wait a moment and try again.");
  if (status === 503 || status === 502 || status === 504) return new Error("Emergency information is temporarily unavailable. Please try again in a moment.");
  if (cause instanceof DOMException && cause.name === "AbortError") return new Error("This is taking longer than expected. Please try again.");
  if (cause instanceof TypeError) return new Error("We couldn't connect right now. Please check your connection and try again.");
  if (detail && !/^HTTP \d+$/i.test(detail) && !detail.toLowerCase().includes("database")) return new Error(detail);
  return new Error("We couldn't complete that request. Please try again.");
}

async function request<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (!(init.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const timeout = new AbortController();
  const timer = window.setTimeout(() => timeout.abort(), REQUEST_TIMEOUT_MS);
  const upstream = init.signal;
  const abortFromUpstream = () => timeout.abort();
  upstream?.addEventListener("abort", abortFromUpstream, { once: true });
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers, signal: timeout.signal });
  } catch (err) {
    if (upstream?.aborted) {
      const abortErr = new DOMException("Aborted", "AbortError");
      throw abortErr;
    }
    throw friendlyRequestError(undefined, undefined, err);
  } finally {
    window.clearTimeout(timer);
    upstream?.removeEventListener("abort", abortFromUpstream);
  }
  if (!res.ok) {
    const errText = await res.text();
    let msg = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(errText);
      msg = parsed.detail || msg;
    } catch {
      if (errText) msg = errText.slice(0, 200);
    }
    throw friendlyRequestError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<any>("/api/health"),

  recommendations: (
    lat: number,
    lon: number,
    profile: "driving" | "foot" = "driving",
    radiusKm = 60,
    group?: FamilyGroup,
    disasterType: DisasterScenario = "auto",
    specialNeeds?: { pet_friendly?: boolean; baby_friendly?: boolean; elderly_friendly?: boolean },
    signal?: AbortSignal
  ) => {
    const g = group
      ? `&adults=${group.adults}&children=${group.children}&elderly=${group.elderly}&disabilities=${group.disabilities}&needs_medical=${group.needs_medical}`
      : "";
    const sn =
      (specialNeeds?.pet_friendly ? "&pet_friendly=true" : "") +
      (specialNeeds?.baby_friendly ? "&baby_friendly=true" : "") +
      (specialNeeds?.elderly_friendly ? "&elderly_friendly=true" : "");
    return request<RecommendationsPayload>(
      `/api/recommendations?lat=${lat}&lon=${lon}&profile=${profile}&radius_km=${radiusKm}&disaster_type=${disasterType}${g}${sn}`,
      { signal }
    );
  },

  compareShelters: (shelterIds: number[], lat: number, lon: number, group: FamilyGroup) =>
    request<any>("/api/shelters/compare", {
      method: "POST",
      body: JSON.stringify({
        shelter_ids: shelterIds,
        latitude: lat,
        longitude: lon,
        ...group,
      }),
    }),

  heatmap: (mode: Exclude<HeatmapMode, "off">, lat?: number, lon?: number) => {
    const q = lat != null && lon != null ? `&lat=${lat}&lon=${lon}` : "";
    return request<{
      mode: string;
      type: "FeatureCollection";
      features: any[];
      count: number;
      has_simulated_data: boolean;
    }>(`/api/heatmap?mode=${mode}${q}`);
  },

  regionProfile: (lat: number, lon: number) =>
    request<RegionProfile>(`/api/region/profile?lat=${lat}&lon=${lon}`),

  routeToShelter: (shelterId: number, originLat: number, originLon: number, profile: "driving" | "foot" = "driving") =>
    request<RouteResponse>(
      `/api/shelters/${shelterId}/route?origin_lat=${originLat}&origin_lon=${originLon}&profile=${profile}`
    ),

  routeToHospital: (facilityId: number, originLat: number, originLon: number, profile: "driving" | "foot" = "driving") =>
    request<RouteResponse>(
      `/api/hospitals/${facilityId}/route?origin_lat=${originLat}&origin_lon=${originLon}&profile=${profile}`
    ),

  riskReport: (shelterId: number, originLat?: number, originLon?: number) => {
    const q = originLat != null && originLon != null ? `?origin_lat=${originLat}&origin_lon=${originLon}` : "";
    return request<ShelterRiskReport>(`/api/shelters/${shelterId}/risk-report${q}`);
  },

  disasters: (lat?: number, lon?: number, signal?: AbortSignal) =>
    request<DisasterEvent[]>(
      lat != null && lon != null ? `/api/disasters/nearby?lat=${lat}&lon=${lon}&radius_km=600` : "/api/disasters/nearby",
      { signal }
    ),

  roads: (lat?: number, lon?: number, signal?: AbortSignal) =>
    request<RoadCondition[]>(
      lat != null && lon != null ? `/api/roads/conditions?lat=${lat}&lon=${lon}&radius_km=150` : "/api/roads/conditions",
      { signal }
    ),

  hospitals: (lat: number, lon: number, signal?: AbortSignal) =>
    request<HospitalFacility[]>(`/api/hospitals/nearby?lat=${lat}&lon=${lon}&radius_km=80`, { signal }),

  geocode: (q: string, signal?: AbortSignal) =>
    request<{ display_name: string; name: string; latitude: number; longitude: number }[]>(
      `/api/geocode?q=${encodeURIComponent(q)}`,
      { signal }
    ),

  assistant: (body: {
    message: string;
    latitude?: number;
    longitude?: number;
    selected_shelter_id?: number;
    disaster_type?: DisasterScenario;
    adults?: number;
    children?: number;
    elderly?: number;
    disabilities?: number;
    needs_medical?: boolean;
    language?: string;
  }) =>
    request<{
      answer: string;
      generated_by: string;
      gemini_model: string | null;
      suggested_actions?: { type: "navigate" | "inspect"; shelter_id: number; label: string }[];
      follow_up_prompts?: string[];
      safety_notice: string;
      generated_at: string;
    }>("/api/ai/assistant", { method: "POST", body: JSON.stringify(body) }),

  login: async (email: string, password: string): Promise<UserSession> => {
    const res = await request<{ access_token: string; user: UserSession["user"] }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    return { token: res.access_token, user: res.user };
  },

  sources: () => request<any[]>("/api/sources"),

  adminShelters: (token: string) => request<any[]>("/api/admin/shelters?limit=200", {}, token),

  adminCreateShelter: (body: any, token: string) =>
    request<any>("/api/admin/shelters", { method: "POST", body: JSON.stringify(body) }, token),

  adminUpdateShelter: (shelterId: number, body: any, token: string) =>
    request<any>(`/api/admin/shelters/${shelterId}/update`, { method: "POST", body: JSON.stringify(body) }, token),

  adminDeleteShelter: (shelterId: number, token: string) =>
    request<any>(`/api/admin/shelters/${shelterId}`, { method: "DELETE" }, token),

  adminResetSimulation: (token: string) =>
    request<any>("/api/admin/simulation/reset", { method: "POST" }, token),

  adminUploadInspection: (shelterId: number, form: FormData, token: string) =>
    request<any>(`/api/admin/shelters/${shelterId}/inspections`, { method: "POST", body: form }, token),

  adminImportShelters: (form: FormData, token: string) =>
    request<any>("/api/admin/shelters/import", { method: "POST", body: form }, token),

  adminReportRoad: (body: any, token: string) =>
    request<any>("/api/admin/roads", { method: "POST", body: JSON.stringify(body) }, token),

  adminReportDisaster: (body: any, token: string) =>
    request<any>("/api/admin/disasters", { method: "POST", body: JSON.stringify(body) }, token),

  adminTriggerIngestion: (token: string) =>
    request<any>("/api/admin/ingestion/run", { method: "POST" }, token),

  adminAuditLog: (token: string) => request<any[]>("/api/admin/audit-log?limit=50", {}, token),

  createReservation: (
    shelterId: number,
    body: {
      user_name?: string;
      contact_id?: string;
      anonymous?: boolean;
      party_size: number;
      special_needs?: string;
      origin_lat?: number;
      origin_lon?: number;
    }
  ) => request<any>(`/api/shelters/${shelterId}/reservations`, { method: "POST", body: JSON.stringify(body) }),

  getReservation: (bookingCode: string) => request<any>(`/api/reservations/${encodeURIComponent(bookingCode)}`),

  cancelReservation: (bookingCode: string, reason?: string, cancellationToken?: string) =>
    request<any>(`/api/reservations/${encodeURIComponent(bookingCode)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason, cancellation_token: cancellationToken }),
    }),

  adminReservations: (token: string, revealPii = false) =>
    request<any[]>(`/api/admin/reservations?limit=150&reveal_pii=${revealPii}`, {}, token),

  adminUpdateReservationStatus: (reservationId: number, status: "coming" | "arrived" | "cancelled", token: string, reason?: string) =>
    request<any>(
      `/api/admin/reservations/${reservationId}/status`,
      { method: "POST", body: JSON.stringify({ status, reason }) },
      token
    ),

  reportCitizenHazard: (body: {
    hazard_type: "flooded_road" | "fallen_tree" | "landslide" | "fire_smoke" | "blocked_road";
    latitude: number;
    longitude: number;
    road_name?: string;
    description?: string;
    reporter_name?: string;
  }) => request<any>("/api/reports/hazard", { method: "POST", body: JSON.stringify(body) }),

  adminPendingReports: (token: string) =>
    request<any[]>("/api/admin/reports/pending", {}, token),

  adminVerifyReport: (roadId: number, decision: "approve" | "reject", token: string) =>
    request<any>(`/api/admin/reports/${roadId}/verify?decision=${decision}`, { method: "POST" }, token),

  adminSimulateCascade: (token: string) =>
    request<any>("/api/admin/simulate/cascade", { method: "POST" }, token),

  adminSimulateResetAll: (token: string) =>
    request<any>("/api/admin/simulate/reset-all", { method: "POST" }, token),

  demoScenarioLoad: (token: string) =>
    request<any>("/api/admin/simulation/load-demo-scenario", { method: "POST" }, token),

  demoScenarioClear: (token: string) =>
    request<any>("/api/admin/simulation/clear-demo-scenario", { method: "POST" }, token),

  sosCreate: (body: {
    user_name?: string;
    contact_id?: string;
    latitude: number;
    longitude: number;
    party_size: number;
    medical_needs?: string;
    message?: string;
  }) => request<any>("/api/reports/sos", { method: "POST", body: JSON.stringify(body) }),

  sosListPublicActive: () => request<any[]>("/api/sos/active"),

  sosCancel: (sosId: number, contactId?: string | null, cancellationToken?: string | null) =>
    request<any>(
      `/api/reports/sos/${sosId}?${[
        contactId ? `contact_id=${encodeURIComponent(contactId)}` : "",
        cancellationToken ? `cancellation_token=${encodeURIComponent(cancellationToken)}` : "",
      ].filter(Boolean).join("&")}`,
      { method: "DELETE" }
    ),

  adminSosActive: (token: string) => request<any[]>("/api/admin/sos/active", {}, token),

  adminSosAcknowledge: (sosId: number, token: string) =>
    request<any>(`/api/admin/sos/${sosId}/acknowledge`, { method: "PATCH" }, token),

  shelterInventory: (shelterId: number) =>
    request<any[]>(`/api/shelters/${shelterId}/inventory`),

  adminPatchInventory: (
    shelterId: number,
    items: { resource_type: string; quantity: number; unit?: string }[],
    token: string
  ) =>
    request<any[]>(
      `/api/admin/shelters/${shelterId}/inventory`,
      { method: "PATCH", body: JSON.stringify({ items }) },
      token
    ),

  // --- 5 Unique Disaster-Resilience APIs ---
  meshShare: (body: any) => request<any>("/api/mesh/share", { method: "POST", body: JSON.stringify(body) }),
  meshQueue: (lat?: number, lon?: number, radiusKm = 15) => {
    const q = lat != null && lon != null ? `?lat=${lat}&lon=${lon}&radius_km=${radiusKm}` : "";
    return request<any[]>(`/api/mesh/queue${q}`);
  },
  meshAck: (messageId: string) => request<any>(`/api/mesh/ack/${messageId}`, { method: "POST" }),

  reunificationRegister: (body: any) =>
    request<any>("/api/reunification/register", { method: "POST", body: JSON.stringify(body) }),
  reunificationSearch: (body: any) =>
    request<any[]>("/api/reunification/search", { method: "POST", body: JSON.stringify(body) }),
  reunificationMatch: (profileId: number, body: any) =>
    request<any>(`/api/reunification/match/${profileId}`, { method: "POST", body: JSON.stringify(body) }),
  reunificationActive: (token?: string) => request<any[]>("/api/reunification/active", {}, token),

  safetyBroadcast: (body: any) =>
    request<any>("/api/safety/broadcast", { method: "POST", body: JSON.stringify(body) }),
  safetyContacts: (userId: string) =>
    request<any[]>(`/api/safety/contacts?user_id=${encodeURIComponent(userId)}`),
  safetyContactCreate: (body: any) =>
    request<any>("/api/safety/contacts", { method: "POST", body: JSON.stringify(body) }),
  safetyBroadcasts: (userId?: string, token?: string) =>
    request<any[]>(userId ? `/api/safety/broadcasts?user_id=${encodeURIComponent(userId)}` : "/api/safety/broadcasts", {}, token),

  navigationIntent: (body: any) =>
    request<any>("/api/navigation/intent", { method: "POST", body: JSON.stringify(body) }),
  congestionForecast: (lat: number, lon: number, radiusKm = 15) =>
    request<{ type: "FeatureCollection"; features: any[] }>(
      `/api/congestion/forecast?lat=${lat}&lon=${lon}&radius_km=${radiusKm}`
    ),
};
