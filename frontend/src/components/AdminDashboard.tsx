import { useEffect, useState } from "react";
import { ArrowLeft, Compass, Globe, MapPin, RefreshCw, Search, Shield, Upload } from "lucide-react";
import { api } from "../api";
import { INDIAN_LANGUAGES, getStrings, type IndianLangCode } from "../i18n/languages";
import { getAdminStrings } from "../i18n/adminStrings";
import type { ShelterSummary, SOSAlert, UserSession } from "../types";
import { DemoScenarioBanner } from "./DemoScenarioBanner";
import { MapLocationPickerModal } from "./MapLocationPickerModal";
import { SOSAlertsPanel } from "./SOSAlertsPanel";

interface Props {
  shelters: ShelterSummary[];
  session: UserSession | null;
  wsVersion: number;
  wsConnected: boolean;
  wsBanner: string | null;
  language: IndianLangCode;
  highContrast: boolean;
  onLanguageChange: (lang: IndianLangCode) => void;
  onLogin: (s: UserSession) => void;
  onLogout: () => void;
  onDataChanged: () => void;
  onDemoScenarioLoaded: () => void;
  onBackToMap: () => void;
}

export function AdminDashboard({
  shelters,
  session,
  wsVersion,
  wsConnected,
  wsBanner,
  language,
  highContrast,
  onLanguageChange,
  onLogin,
  onLogout,
  onDataChanged,
  onDemoScenarioLoaded,
  onBackToMap,
}: Props) {
  const t = getStrings(language);
  const at = getAdminStrings(language);
  const [email, setEmail] = useState("admin@geoai.local");
  const [password, setPassword] = useState("AdminDemo123!");
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"sos" | "reservations" | "shelters" | "add" | "hazards" | "simulation" | "resilience" | "sources" | "audit">("reservations");
  const [simShelterId, setSimShelterId] = useState<string>("");
  const [simHazardType, setSimHazardType] = useState("flood");
  const [simSeverity, setSimSeverity] = useState("extreme");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [sources, setSources] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [reservations, setReservations] = useState<any[]>([]);
  const [adminShelters, setAdminShelters] = useState<ShelterSummary[]>(shelters);
  const [busy, setBusy] = useState(false);

  // Full shelter edit state (all editable attributes)
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editCap, setEditCap] = useState("");
  const [editOcc, setEditOcc] = useState("");
  const [editOpStatus, setEditOpStatus] = useState("open");
  const [editStruct, setEditStruct] = useState("verified_safe");
  const [editVer, setEditVer] = useState("verified");
  const [editMed, setEditMed] = useState("first_aid");
  const [editFood, setEditFood] = useState("adequate");
  const [editWater, setEditWater] = useState("adequate");
  const [editElec, setEditElec] = useState("adequate");
  const [editSan, setEditSan] = useState("adequate");
  const [editWheelchair, setEditWheelchair] = useState("true");
  const [editContactPerson, setEditContactPerson] = useState("");
  const [editContactPhone, setEditContactPhone] = useState("");
  const [editContactEmail, setEditContactEmail] = useState("");
  const [editUpdatedAt, setEditUpdatedAt] = useState<string | null>(null);
  const [editNote, setEditNote] = useState("");

  // New shelter form (with Search + Pin-on-Map location picker)
  const [newName, setNewName] = useState("");
  const [newLat, setNewLat] = useState("20.2800");
  const [newLon, setNewLon] = useState("85.8400");
  const [newLocLabel, setNewLocLabel] = useState("Bhubaneswar (tap Pin on Map or search to change)");
  const [shelterSearchQ, setShelterSearchQ] = useState("");
  const [shelterSearchHits, setShelterSearchHits] = useState<{ name: string; display_name: string; latitude: number; longitude: number }[]>([]);
  const [newCap, setNewCap] = useState("400");
  const [newType, setNewType] = useState("multipurpose");
  const [newVer, setNewVer] = useState("verified");

  // Road closure form (with Pin-on-Map location picker)
  const [roadName, setRoadName] = useState("");
  const [roadHazard, setRoadHazard] = useState("flooding");
  const [roadStatus, setRoadStatus] = useState("closed");
  const [roadCoords, setRoadCoords] = useState("85.829,20.265; 85.835,20.270");
  const [roadLocLabel, setRoadLocLabel] = useState("Not pinned yet — click Pin on Map to select street");

  // Disaster event form (with Pin-on-Map location picker)
  const [evTitle, setEvTitle] = useState("");
  const [evType, setEvType] = useState("flood");
  const [evSev, setEvSev] = useState("severe");
  const [evLat, setEvLat] = useState("20.2644");
  const [evLon, setEvLon] = useState("85.8286");
  const [evLocLabel, setEvLocLabel] = useState("Bhubaneswar Center (click Pin on Map to move)");
  const [evRadiusDeg, setEvRadiusDeg] = useState("0.015");

  // Unified interactive Map Picker modal target
  const [mapPickerTarget, setMapPickerTarget] = useState<null | "shelter" | "road" | "hazard">(null);

  const [revealPii, setRevealPii] = useState(false);
  const [shelterScope, setShelterScope] = useState<"demo" | "all">("all");
  const [pendingReports, setPendingReports] = useState<any[]>([]);
  const [sosAlerts, setSosAlerts] = useState<SOSAlert[]>([]);
  const [meshMsgs, setMeshMsgs] = useState<any[]>([]);
  const [reunProfiles, setReunProfiles] = useState<any[]>([]);
  const [safeBroadcasts, setSafeBroadcasts] = useState<any[]>([]);

  const reloadAdminData = async (piiOverride?: boolean) => {
    const showPii = piiOverride ?? revealPii;
    const tasks: Promise<any>[] = [api.sources().then(setSources).catch(() => {})];
    if (session) {
      tasks.push(
        api.adminShelters(session.token).then(setAdminShelters).catch(() => setAdminShelters(shelters)),
        api.adminReservations(session.token, showPii).then(setReservations).catch(() => {}),
        api.adminPendingReports(session.token).then(setPendingReports).catch(() => {}),
        api.adminSosActive(session.token).then(setSosAlerts).catch(() => {}),
        api.meshQueue().then(setMeshMsgs).catch(() => {}),
        api.reunificationActive(session.token).then(setReunProfiles).catch(() => {}),
        api.safetyBroadcasts(undefined, session.token).then(setSafeBroadcasts).catch(() => {})
      );
      if (session.user.role === "admin") {
        tasks.push(api.adminAuditLog(session.token).then(setAudit).catch(() => {}));
      }
    }
    await Promise.all(tasks);
  };

  async function handleAcknowledgeSos(sosId: number) {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.adminSosAcknowledge(sosId, session.token);
      setStatusMsg(`SOS Alert #${sosId} acknowledged. Citizen notified live.`);
      reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`SOS error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadDemoScenario() {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.demoScenarioLoad(session.token);
      setStatusMsg(res.summary || "18 shelters in the loaded demo scenario (plus simulated hazards & road closures).");
      setShelterScope("demo");
      await reloadAdminData();
      onDemoScenarioLoaded();
    } catch (err: any) {
      setStatusMsg(`Demo scenario error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleClearDemoScenario() {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.demoScenarioClear(session.token);
      setStatusMsg(res.summary || "Demo scenario cleared.");
      setShelterScope("all");
      await reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Clear error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleRestockShelter(shelterId: number, name: string) {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.adminPatchInventory(
        shelterId,
        [
          { resource_type: "food_kits", quantity: 400, unit: "kits" },
          { resource_type: "water_liters", quantity: 2000, unit: "liters" },
          { resource_type: "blankets", quantity: 300, unit: "pcs" },
          { resource_type: "medicine_kits", quantity: 100, unit: "kits" },
        ],
        session.token
      );
      setStatusMsg(`Restocked full emergency inventory for ${name}.`);
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Restock error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    reloadAdminData();
  }, [session, tab, wsVersion, revealPii]);

  // Live 8-second auto-sync for SOS alerts, reservations, and citizen reports (works even on serverless deployments)
  useEffect(() => {
    if (!session) return;
    const id = window.setInterval(() => {
      api.adminSosActive(session.token).then(setSosAlerts).catch(() => {});
      api.adminReservations(session.token, revealPii).then(setReservations).catch(() => {});
      api.adminPendingReports(session.token).then(setPendingReports).catch(() => {});
    }, 8000);
    return () => window.clearInterval(id);
  }, [session, revealPii]);

  // Autocomplete search for Add New Shelter location
  useEffect(() => {
    const q = shelterSearchQ.trim();
    if (q.length < 2) {
      setShelterSearchHits([]);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .geocode(q)
        .then((res) => setShelterSearchHits(res.slice(0, 5)))
        .catch(() => setShelterSearchHits([]));
    }, 240);
    return () => window.clearTimeout(timer);
  }, [shelterSearchQ]);

  async function handleVerifyCitizenReport(roadId: number, decision: "approve" | "reject") {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.adminVerifyReport(roadId, decision, session.token);
      setStatusMsg(
        decision === "approve"
          ? `Citizen report #${roadId} verified and upgraded to official road hazard.`
          : `Citizen report #${roadId} rejected and removed.`
      );
      reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Verification error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleReservationStatus(reservationId: number, nextStatus: "coming" | "arrived" | "cancelled") {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.adminUpdateReservationStatus(reservationId, nextStatus, session.token);
      setStatusMsg(`Reservation #${reservationId} marked as ${nextStatus.toUpperCase()}.`);
      api.adminReservations(session.token).then(setReservations).catch(() => {});
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthErr(null);
    try {
      const s = await api.login(email, password);
      onLogin(s);
    } catch (err: any) {
      setAuthErr(err.message || "Login failed");
    }
  }

  function startEdit(sh: ShelterSummary) {
    setEditId(sh.shelter_id);
    setEditName(sh.name);
    setEditCap(sh.total_capacity != null ? String(sh.total_capacity) : "");
    setEditOcc(sh.current_occupancy != null ? String(sh.current_occupancy) : "");
    setEditOpStatus(sh.operational_status);
    setEditStruct(sh.structural_verification);
    setEditVer(sh.verification_status);
    setEditMed(sh.medical_facilities);
    setEditFood(sh.food_availability);
    setEditWater(sh.water_availability);
    setEditElec(sh.electricity_availability);
    setEditSan(sh.sanitation);
    setEditWheelchair(sh.wheelchair_accessible === true ? "true" : sh.wheelchair_accessible === false ? "false" : "unknown");
    setEditContactPerson(sh.contact_person || "");
    setEditContactPhone(sh.contact_phone || "");
    setEditContactEmail(sh.contact_email || "");
    setEditUpdatedAt(sh.updated_at || null);
    setEditNote("");
  }

  async function submitEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!session || editId == null) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const payload: any = {
        name: editName.trim() || undefined,
        operational_status: editOpStatus,
        medical_facilities: editMed,
        food_availability: editFood,
        water_availability: editWater,
        electricity_availability: editElec,
        sanitation: editSan,
        contact_person: editContactPerson.trim() || undefined,
        contact_phone: editContactPhone.trim() || undefined,
        contact_email: editContactEmail.trim() || undefined,
        expected_updated_at: editUpdatedAt || undefined,
        note: editNote || undefined,
      };
      if (editCap !== "") payload.total_capacity = Number(editCap);
      if (editOcc !== "") payload.current_occupancy = Number(editOcc);
      if (editWheelchair === "true") payload.wheelchair_accessible = true;
      else if (editWheelchair === "false") payload.wheelchair_accessible = false;
      if (session.user.role === "admin" || session.user.role === "verifier") {
        payload.structural_verification = editStruct;
        payload.verification_status = editVer;
      }
      const res = await api.adminUpdateShelter(editId, payload, session.token);
      setStatusMsg(
        `Saved shelter #${editId} (${res.name}) — New score: ${res.score.suitability_score}/100 (${res.score.eligibility_status}). Synced live with map.`
      );
      setEditId(null);
      reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateShelter(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.adminCreateShelter(
        {
          name: newName,
          latitude: Number(newLat),
          longitude: Number(newLon),
          total_capacity: Number(newCap) || null,
          current_occupancy: 0,
          shelter_type: newType,
          operational_status: "open",
          structural_verification: newVer === "official" || newVer === "verified" ? "verified_safe" : "unknown",
          verification_status: newVer,
        },
        session.token
      );
      setStatusMsg(`Created shelter #${res.shelter_id}: ${res.name}`);
      setNewName("");
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("verification_status", "verified");
      const res = await api.adminImportShelters(form, session.token);
      setStatusMsg(`Imported ${res.imported} shelter(s) from ${file.name}.`);
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Import failed: ${err.message}`);
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  async function handleReportRoad(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const coords = roadCoords
        .split(";")
        .map((pair) => pair.trim().split(",").map(Number))
        .filter((p) => p.length === 2 && !Number.isNaN(p[0]) && !Number.isNaN(p[1]));
      if (coords.length < 2) throw new Error("Enter at least two lon,lat pairs separated by ';'");
      await api.adminReportRoad(
        {
          road_name: roadName || "Reported Hazard Segment",
          accessibility_status: roadStatus,
          hazard_type: roadHazard,
          geometry_geojson: { type: "LineString", coordinates: coords },
          is_official: session.user.role === "admin",
        },
        session.token
      );
      setStatusMsg("Road condition recorded and shelter scores recalculated.");
      setRoadName("");
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleReportDisaster(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const lat = Number(evLat);
      const lon = Number(evLon);
      const d = Number(evRadiusDeg) || 0.015;
      const poly = {
        type: "Polygon",
        coordinates: [
          [
            [lon - d, lat - d],
            [lon + d, lat - d],
            [lon + d, lat + d],
            [lon - d, lat + d],
            [lon - d, lat - d],
          ],
        ],
      };
      const res = await api.adminReportDisaster(
        {
          disaster_type: evType,
          severity: evSev,
          title: evTitle,
          geometry_geojson: poly,
          is_official: true,
        },
        session.token
      );
      setStatusMsg(`Disaster event #${res.event_id} recorded; ${res.recalculated_shelters} shelter(s) recalculated.`);
      setEvTitle("");
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteShelter(sh: ShelterSummary) {
    if (!session) return;
    if (!window.confirm(`Permanently delete shelter #${sh.shelter_id} (${sh.name})?`)) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.adminDeleteShelter(sh.shelter_id, session.token);
      setStatusMsg(`Deleted shelter #${sh.shelter_id} (${sh.name}). Synced live with map.`);
      reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Delete failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateHazardAtShelter() {
    if (!session) return;
    const target = adminShelters.find((s) => String(s.shelter_id) === simShelterId) || adminShelters[0];
    if (!target) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const d = 0.012;
      const poly = {
        type: "Polygon",
        coordinates: [[
          [target.longitude - d, target.latitude - d],
          [target.longitude + d, target.latitude - d],
          [target.longitude + d, target.latitude + d],
          [target.longitude - d, target.latitude + d],
          [target.longitude - d, target.latitude - d],
        ]],
      };
      await api.adminReportDisaster(
        {
          disaster_type: simHazardType,
          severity: simSeverity,
          title: `[SIMULATED] ${simSeverity.toUpperCase()} ${simHazardType} near ${target.name}`,
          geometry_geojson: poly,
          is_official: false,
          is_simulated: true,
        },
        session.token
      );
      setStatusMsg(`[SIMULATED] Published ${simSeverity} ${simHazardType} zone around ${target.name} and recalculated recommendations.`);
      reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Simulation error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateEvacueeSurge() {
    if (!session) return;
    const target = adminShelters.find((s) => String(s.shelter_id) === simShelterId) || adminShelters[0];
    if (!target) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const cap = target.total_capacity || 400;
      const nextOcc = Math.min(cap, (target.current_occupancy || 0) + 80);
      await api.adminUpdateShelter(
        target.shelter_id,
        {
          current_occupancy: nextOcc,
          operational_status: nextOcc >= cap ? "full" : "limited",
          note: "[SIMULATED] Incoming evacuee surge (+80)",
        },
        session.token
      );
      setStatusMsg(`[SIMULATED] Added evacuee surge to ${target.name} (occupancy now ${nextOcc}/${cap}). Redistribution updated.`);
      reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Simulation error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateFacilityOutage() {
    if (!session) return;
    const target = adminShelters.find((s) => String(s.shelter_id) === simShelterId) || adminShelters[0];
    if (!target) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.adminUpdateShelter(
        target.shelter_id,
        {
          medical_facilities: "none",
          water_availability: "limited",
          electricity_availability: "none",
          note: "[SIMULATED] Medical, power & water disruption",
        },
        session.token
      );
      setStatusMsg(`[SIMULATED] Applied facility outage at ${target.name} and recalculated scores.`);
      reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Simulation error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSimulations() {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.adminSimulateResetAll(session.token);
      setStatusMsg(res.summary || "Simulation reset complete and demo scenario cleared.");
      setShelterScope("all");
      await reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Reset error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateCascade() {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.adminSimulateCascade(session.token);
      setStatusMsg(res.summary || "Cyclone + Flood cascade activated.");
      reloadAdminData();
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Cascade simulation error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function triggerIngestion() {
    if (!session) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api.adminTriggerIngestion(session.token);
      setStatusMsg(`Ingestion finished; recalculated ${res.recalculated_shelters} shelter(s).`);
      api.sources().then(setSources).catch(() => {});
      onDataChanged();
    } catch (err: any) {
      setStatusMsg(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`admin-shell ${highContrast ? "high-contrast" : ""}`}>
      <header className="admin-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            type="button"
            onClick={onBackToMap}
            title="Return to Live Map"
            aria-label="GeoAI Shelter — Return to Live Map"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              background: "transparent",
              border: "none",
              padding: "4px 6px",
              borderRadius: 6,
              cursor: "pointer",
              fontWeight: 800,
              fontSize: 15,
              color: "var(--text)",
            }}
          >
            <Compass size={18} color="#1d4ed8" />
            <span>GeoAI Shelter</span>
          </button>
          <span className="badge badge-blue" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Shield size={11} /> Admin
            <span
              className={`ws-dot ${wsConnected ? "live" : ""}`}
              title={wsConnected ? "Synced live with Map" : "Auto-refreshing"}
            />
          </span>
          <button className="btn btn-sm" onClick={onBackToMap}>
            <ArrowLeft size={13} /> {t.backToMap}
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Globe size={13} color="var(--text-muted)" />
            <select
              className="text-input"
              aria-label="Admin Language"
              style={{ width: "auto", padding: "2px 6px", fontSize: 11.5, height: 26 }}
              value={language}
              onChange={(e) => onLanguageChange(e.target.value as IndianLangCode)}
            >
              {INDIAN_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeName} ({l.englishName})
                </option>
              ))}
            </select>
          </div>
          {session && (
            <>
              <span>
                {session.user.email} <span className="badge badge-blue">{session.user.role}</span>
              </span>
              <button className="btn btn-sm" onClick={onLogout}>
                {at.signOut}
              </button>
            </>
          )}
        </div>
      </header>

      <div className="admin-content">
        {!session ? (
          <div className="admin-panel" style={{ maxWidth: 420, margin: "40px auto" }}>
            <h3 style={{ marginTop: 0 }}>{at.signInTitle}</h3>
            <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
              {at.signInSub}
            </p>
            {authErr && <div className="notice-box notice-red">{authErr}</div>}
            <form onSubmit={handleLogin} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <label className="field-label">{at.email}</label>
                <input className="text-input" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <div>
                <label className="field-label">{at.password}</label>
                <input
                  className="text-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <button className="btn btn-primary" type="submit">
                {at.signInBtn}
              </button>
            </form>
            <div style={{ marginTop: 12, fontSize: 11.5, color: "var(--text-subtle)" }}>
              Dev accounts: <code>admin@geoai.local</code> / <code>AdminDemo123!</code> ·{" "}
              <code>operator@geoai.local</code> / <code>OperatorDemo123!</code>
            </div>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
              <button
                className={`btn ${tab === "sos" ? "btn-danger" : sosAlerts.some((a) => a.status === "pending") ? "btn-danger" : ""}`}
                onClick={() => setTab("sos")}
              >
                {at.tabSos} ({sosAlerts.filter((a) => a.status === "pending").length})
              </button>
              <button
                className={`btn ${tab === "reservations" ? "btn-primary" : ""}`}
                onClick={() => setTab("reservations")}
              >
                {at.tabRegistrations} ({reservations.filter((r) => r.status === "coming").length})
              </button>
              <button className={`btn ${tab === "shelters" ? "btn-primary" : ""}`} onClick={() => setTab("shelters")}>
                {at.tabShelters} ({adminShelters.length})
              </button>
              <button className={`btn ${tab === "add" ? "btn-primary" : ""}`} onClick={() => setTab("add")}>
                {at.tabAdd}
              </button>
              <button className={`btn ${tab === "hazards" ? "btn-primary" : ""}`} onClick={() => setTab("hazards")}>
                {at.tabHazards} {pendingReports.length > 0 ? `(${pendingReports.length})` : ""}
              </button>
              {session.user.role === "admin" && (
                <button className={`btn ${tab === "simulation" ? "btn-primary" : ""}`} onClick={() => setTab("simulation")}>
                  {at.tabSimulation}
                </button>
              )}
              <button className={`btn ${tab === "resilience" ? "btn-primary" : ""}`} onClick={() => setTab("resilience")}>
                {at.tabCommunity} ({meshMsgs.length + reunProfiles.length + safeBroadcasts.length})
              </button>
              <button className={`btn ${tab === "sources" ? "btn-primary" : ""}`} onClick={() => setTab("sources")}>
                {at.tabSources}
              </button>
              <button className={`btn ${tab === "audit" ? "btn-primary" : ""}`} onClick={() => setTab("audit")}>
                {at.tabAudit}
              </button>
            </div>

            {wsBanner && <div className="notice-box notice-orange">{wsBanner}</div>}
            {statusMsg && <div className="notice-box notice-blue">{statusMsg}</div>}

            {tab === "sos" && (
              <SOSAlertsPanel alerts={sosAlerts} busy={busy} onAcknowledge={handleAcknowledgeSos} />
            )}

            {tab === "reservations" && (
              <div className="admin-panel">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{at.liveRegistrations}</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                      Synced in real time with the public map. New reservations increment occupancy; cancellations free
                      space automatically.
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <button
                      className={`btn btn-sm ${revealPii ? "btn-primary" : ""}`}
                      type="button"
                      onClick={() => setRevealPii((v) => !v)}
                      title="Contacts are masked by default for evacuee privacy"
                    >
                      {revealPii ? "Mask Contact PII" : "Reveal Contact PII"}
                    </button>
                    <span className="badge badge-blue">
                      En Route: {reservations.filter((r) => r.status === "coming").length}
                    </span>
                    <span className="badge badge-green">
                      Arrived: {reservations.filter((r) => r.status === "arrived").length}
                    </span>
                    <span className="badge badge-red">
                      Cancelled: {reservations.filter((r) => r.status === "cancelled").length}
                    </span>
                  </div>
                </div>
                {reservations.length === 0 ? (
                  <div style={{ color: "var(--text-muted)", padding: 12 }}>No shelter reservations recorded yet.</div>
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Status</th>
                          <th>Visitor</th>
                          <th>Contact ID</th>
                          <th>People</th>
                          <th>Shelter</th>
                          <th>Notes / Cancel Reason</th>
                          <th>Time</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reservations.map((r) => (
                          <tr key={r.reservation_id}>
                            <td className="mono">{r.booking_code}</td>
                            <td>
                              <span
                                className={`badge ${
                                  r.status === "coming"
                                    ? "badge-blue"
                                    : r.status === "arrived"
                                      ? "badge-green"
                                      : "badge-red"
                                }`}
                              >
                                {r.status === "coming" ? "EN ROUTE" : r.status}
                              </span>
                            </td>
                            <td>
                              <strong>{r.user_name}</strong>
                            </td>
                            <td className="mono">{r.contact_id}</td>
                            <td className="mono">{r.party_size}</td>
                            <td>
                              {r.shelter_name}
                              <div className="mono" style={{ fontSize: 10.5, color: "var(--text-subtle)" }}>
                                Occ: {r.current_occupancy ?? "?"}/{r.total_capacity ?? "?"}
                              </div>
                            </td>
                            <td style={{ fontSize: 11.5 }}>
                              {r.status === "cancelled" ? r.cancel_reason || "Cancelled" : r.special_needs || "—"}
                            </td>
                            <td className="mono">{new Date(r.created_at).toLocaleTimeString()}</td>
                            <td>
                              <div style={{ display: "flex", gap: 4 }}>
                                {r.status === "coming" && (
                                  <>
                                    <button
                                      className="btn btn-primary btn-sm"
                                      disabled={busy}
                                      onClick={() => handleReservationStatus(r.reservation_id, "arrived")}
                                    >
                                      Arrived
                                    </button>
                                    <button
                                      className="btn btn-danger btn-sm"
                                      disabled={busy}
                                      onClick={() => handleReservationStatus(r.reservation_id, "cancelled")}
                                    >
                                      Cancel
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {tab === "shelters" && (
              <div className="admin-panel">
                <div style={{ fontWeight: 600, marginBottom: 8 }}>{at.manageShelters}</div>
                {editId != null && (
                  <form
                    onSubmit={submitEdit}
                    style={{ background: "var(--bg-subtle)", padding: 12, border: "1px solid var(--border)", marginBottom: 12 }}
                  >
                    <div style={{ fontWeight: 600, marginBottom: 8 }}>Editing Shelter #{editId}</div>
                    <div className="form-grid">
                      <div>
                        <label className="field-label">Shelter Name</label>
                        <input className="text-input" value={editName} onChange={(e) => setEditName(e.target.value)} required />
                      </div>
                      <div>
                        <label className="field-label">Operational Status</label>
                        <select className="text-input" value={editOpStatus} onChange={(e) => setEditOpStatus(e.target.value)}>
                          <option value="open">Open</option>
                          <option value="limited">Limited</option>
                          <option value="full">Full</option>
                          <option value="closed">Closed</option>
                          <option value="unsafe">Unsafe</option>
                          <option value="unknown">Unknown</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Total Capacity</label>
                        <input className="text-input" type="number" min={0} value={editCap} onChange={(e) => setEditCap(e.target.value)} />
                      </div>
                      <div>
                        <label className="field-label">Current Occupancy</label>
                        <input className="text-input" type="number" min={0} value={editOcc} onChange={(e) => setEditOcc(e.target.value)} />
                      </div>
                      <div>
                        <label className="field-label">Structural Verification</label>
                        <select
                          className="text-input"
                          value={editStruct}
                          onChange={(e) => setEditStruct(e.target.value)}
                          disabled={session.user.role === "field_operator"}
                        >
                          <option value="verified_safe">Verified Safe</option>
                          <option value="minor_damage">Minor Damage</option>
                          <option value="unsafe">Unsafe</option>
                          <option value="pending">Pending</option>
                          <option value="unknown">Unknown</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Verification Tier</label>
                        <select
                          className="text-input"
                          value={editVer}
                          onChange={(e) => setEditVer(e.target.value)}
                          disabled={session.user.role === "field_operator"}
                        >
                          <option value="official">Official</option>
                          <option value="verified">Verified</option>
                          <option value="unverified">Unverified</option>
                          <option value="demonstration">Demonstration</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Medical Facilities</label>
                        <select className="text-input" value={editMed} onChange={(e) => setEditMed(e.target.value)}>
                          <option value="staffed_clinic">Staffed Clinic</option>
                          <option value="first_aid">First Aid</option>
                          <option value="none">None</option>
                          <option value="unknown">Unknown</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Food Availability</label>
                        <select className="text-input" value={editFood} onChange={(e) => setEditFood(e.target.value)}>
                          <option value="adequate">Adequate</option>
                          <option value="limited">Limited</option>
                          <option value="none">None</option>
                          <option value="unknown">Unknown</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Drinking Water</label>
                        <select className="text-input" value={editWater} onChange={(e) => setEditWater(e.target.value)}>
                          <option value="adequate">Adequate</option>
                          <option value="limited">Limited</option>
                          <option value="none">None</option>
                          <option value="unknown">Unknown</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Electricity</label>
                        <select className="text-input" value={editElec} onChange={(e) => setEditElec(e.target.value)}>
                          <option value="adequate">Adequate</option>
                          <option value="limited">Limited</option>
                          <option value="none">None</option>
                          <option value="unknown">Unknown</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Sanitation</label>
                        <select className="text-input" value={editSan} onChange={(e) => setEditSan(e.target.value)}>
                          <option value="adequate">Adequate</option>
                          <option value="limited">Limited</option>
                          <option value="none">None</option>
                          <option value="unknown">Unknown</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Wheelchair Access</label>
                        <select className="text-input" value={editWheelchair} onChange={(e) => setEditWheelchair(e.target.value)}>
                          <option value="true">Yes</option>
                          <option value="false">No</option>
                          <option value="unknown">Unknown</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Coordinator Name</label>
                        <input className="text-input" value={editContactPerson} onChange={(e) => setEditContactPerson(e.target.value)} />
                      </div>
                      <div>
                        <label className="field-label">Contact Phone</label>
                        <input className="text-input" value={editContactPhone} onChange={(e) => setEditContactPhone(e.target.value)} />
                      </div>
                      <div>
                        <label className="field-label">Contact Email</label>
                        <input className="text-input" value={editContactEmail} onChange={(e) => setEditContactEmail(e.target.value)} />
                      </div>
                      <div>
                        <label className="field-label">Update Note</label>
                        <input className="text-input" value={editNote} onChange={(e) => setEditNote(e.target.value)} />
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
                      <button className="btn btn-primary" type="submit" disabled={busy}>
                        Save & Recalculate
                      </button>
                      <button className="btn" type="button" onClick={() => setEditId(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {(() => {
                  const demoList = adminShelters.filter((s) => s.is_demo);
                  const nonDemoCount = adminShelters.length - demoList.length;
                  const displayedShelters = shelterScope === "demo" && demoList.length > 0 ? demoList : adminShelters;
                  return (
                    <>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          flexWrap: "wrap",
                          gap: 8,
                          marginBottom: 10,
                          fontSize: 12,
                          color: "var(--text-muted)",
                        }}
                      >
                        <div>
                          <strong>{demoList.length} demo scenario shelter(s)</strong> ·{" "}
                          {nonDemoCount} OSM / real-world shelter(s) in database ({adminShelters.length} total).
                        </div>
                        <div style={{ display: "inline-flex", gap: 4 }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${shelterScope === "demo" && demoList.length > 0 ? "btn-primary" : ""}`}
                            disabled={demoList.length === 0}
                            onClick={() => setShelterScope("demo")}
                          >
                            Demo Scenario ({demoList.length})
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${shelterScope === "all" || demoList.length === 0 ? "btn-primary" : ""}`}
                            onClick={() => setShelterScope("all")}
                          >
                            All Database ({adminShelters.length})
                          </button>
                        </div>
                      </div>
                      <div style={{ overflowX: "auto" }}>
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>ID</th>
                              <th>Name</th>
                              <th>Status</th>
                              <th>Occupancy</th>
                              <th>Structure</th>
                              <th>Safety Score</th>
                              <th>Confidence</th>
                              <th>Verification</th>
                              <th>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {displayedShelters.map((sh) => (
                        <tr key={sh.shelter_id}>
                          <td className="mono">{sh.shelter_id}</td>
                          <td>{sh.name}</td>
                          <td>{sh.operational_status}</td>
                          <td className="mono">
                            {sh.current_occupancy ?? "?"}/{sh.total_capacity ?? "?"}
                          </td>
                          <td>{sh.structural_verification}</td>
                          <td className="mono">{sh.score?.suitability_score.toFixed(1)}</td>
                          <td className="mono">{sh.score?.confidence_score.toFixed(1)}</td>
                          <td>{sh.verification_status}</td>
                          <td>
                            <div style={{ display: "flex", gap: 4 }}>
                              <button className="btn btn-sm" onClick={() => startEdit(sh)}>
                                Update
                              </button>
                              <button
                                className="btn btn-sm"
                                disabled={busy}
                                onClick={() => handleRestockShelter(sh.shelter_id, sh.name)}
                                title="Restock food, water, blankets & medicine inventory"
                              >
                                Restock
                              </button>
                              {session.user.role === "admin" && (
                                <button
                                  className="btn btn-danger btn-sm"
                                  disabled={busy}
                                  onClick={() => handleDeleteShelter(sh)}
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                    </>
                  );
                })()}
              </div>
            )}

            {tab === "add" && (
              <div className="admin-panel">
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>{at.addNewShelter}</div>
                <form onSubmit={handleCreateShelter} style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 18 }}>
                  <div className="form-grid">
                    <div>
                      <label className="field-label">{at.shelterName}</label>
                      <input
                        className="text-input"
                        placeholder="e.g. Ward 14 Govt Community Hall"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="field-label">{at.totalCapacity}</label>
                      <input className="text-input" type="number" min={1} value={newCap} onChange={(e) => setNewCap(e.target.value)} />
                    </div>
                    <div>
                      <label className="field-label">{at.shelterType}</label>
                      <select className="text-input" value={newType} onChange={(e) => setNewType(e.target.value)}>
                        <option value="cyclone_shelter">Cyclone Shelter</option>
                        <option value="flood_shelter">Flood Shelter</option>
                        <option value="multipurpose">Multipurpose</option>
                        <option value="school">School</option>
                        <option value="community_hall">Community Hall</option>
                        <option value="relief_camp">Relief Camp</option>
                      </select>
                    </div>
                    <div>
                      <label className="field-label">{at.verificationStatus}</label>
                      <select className="text-input" value={newVer} onChange={(e) => setNewVer(e.target.value)}>
                        <option value="official">Official</option>
                        <option value="verified">Verified</option>
                        <option value="unverified">Unverified</option>
                      </select>
                    </div>
                  </div>

                  {/* Location Search + Interactive Pin-on-Map Picker (replaces raw lat/lon) */}
                  <div style={{ padding: 10, background: "var(--bg-subtle)", border: "1px solid var(--border)", borderRadius: 6 }}>
                    <label className="field-label" style={{ marginBottom: 6 }}>{at.location}</label>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", position: "relative" }}>
                      <div style={{ position: "relative", flex: "1 1 240px" }}>
                        <Search size={14} style={{ position: "absolute", left: 9, top: 9, color: "var(--text-subtle)" }} />
                        <input
                          className="text-input"
                          style={{ paddingLeft: 30 }}
                          placeholder={at.searchPlace}
                          value={shelterSearchQ}
                          onChange={(e) => setShelterSearchQ(e.target.value)}
                        />
                        {shelterSearchHits.length > 0 && (
                          <div
                            style={{
                              position: "absolute",
                              top: "100%",
                              left: 0,
                              right: 0,
                              zIndex: 25,
                              background: "#ffffff",
                              border: "1px solid var(--border)",
                              borderRadius: 4,
                              boxShadow: "0 6px 18px rgba(0,0,0,0.14)",
                              marginTop: 2,
                            }}
                          >
                            {shelterSearchHits.map((h, i) => (
                              <button
                                key={i}
                                type="button"
                                style={{
                                  width: "100%",
                                  textAlign: "left",
                                  padding: "7px 10px",
                                  border: "none",
                                  borderBottom: "1px solid var(--border-light)",
                                  background: "transparent",
                                  cursor: "pointer",
                                  fontSize: 12,
                                }}
                                onClick={() => {
                                  setNewLat(h.latitude.toFixed(5));
                                  setNewLon(h.longitude.toFixed(5));
                                  setNewLocLabel(h.display_name || h.name);
                                  if (!newName.trim()) setNewName(h.name);
                                  setShelterSearchQ("");
                                  setShelterSearchHits([]);
                                }}
                              >
                                <strong>{h.name}</strong>{" "}
                                <span style={{ color: "var(--text-subtle)" }}>{h.display_name}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn"
                        style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600 }}
                        onClick={() => setMapPickerTarget("shelter")}
                      >
                        <MapPin size={14} color="#dc2626" /> {at.pinOnMap}
                      </button>
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 6, display: "flex", alignItems: "center", gap: 6 }}>
                      <MapPin size={12} color="#1d4ed8" />
                      <span><strong>Selected:</strong> {newLocLabel}</span>
                    </div>
                  </div>

                  <div>
                    <button className="btn btn-primary" type="submit" disabled={busy}>
                      {at.createShelter}
                    </button>
                  </div>
                </form>

                <hr style={{ border: "none", borderTop: "1px solid var(--border-light)", margin: "16px 0" }} />
                <div style={{ fontWeight: 600, marginBottom: 6 }}>{at.bulkImport}</div>
                <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 0 }}>
                  Upload a CSV or GeoJSON FeatureCollection of Point shelters to import multiple sites at once.
                </p>
                <label className="btn">
                  <Upload size={13} /> {at.selectFile}
                  <input type="file" accept=".csv,.geojson,.json" onChange={handleImportFile} hidden />
                </label>
              </div>
            )}

            {tab === "hazards" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {/* Clean, Balanced 2-Column Top Grid: Block a Road + Publish Disaster Hazard Zone */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
                  <div className="admin-panel" style={{ display: "flex", flexDirection: "column" }}>
                    <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{at.reportRoadClosure}</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 12 }}>
                      Published road closures immediately reroute evacuees around the blocked street.
                    </div>
                    <form onSubmit={handleReportRoad} style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
                      <div>
                        <label className="field-label">{at.roadName}</label>
                        <input
                          className="text-input"
                          placeholder="e.g. Jan Path / NH16 Underpass"
                          value={roadName}
                          onChange={(e) => setRoadName(e.target.value)}
                          required
                        />
                      </div>
                      <div className="form-grid">
                        <div>
                          <label className="field-label">{at.status}</label>
                          <select className="text-input" value={roadStatus} onChange={(e) => setRoadStatus(e.target.value)}>
                            <option value="closed">Closed (Block Routing)</option>
                            <option value="impassable">Impassable (Block Routing)</option>
                            <option value="restricted">Restricted (Caution)</option>
                            <option value="caution">Caution</option>
                          </select>
                        </div>
                        <div>
                          <label className="field-label">{at.hazardType}</label>
                          <select className="text-input" value={roadHazard} onChange={(e) => setRoadHazard(e.target.value)}>
                            <option value="flooding">Flooding</option>
                            <option value="debris">Debris / Fallen Trees</option>
                            <option value="collapse">Road Collapse</option>
                            <option value="fire">Fire / Smoke</option>
                            <option value="landslide">Landslide</option>
                          </select>
                        </div>
                      </div>
                      <div style={{ padding: 9, background: "var(--bg-subtle)", border: "1px solid var(--border)", borderRadius: 6 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            <strong>Location:</strong> {roadLocLabel}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ flexShrink: 0 }}
                            onClick={() => setMapPickerTarget("road")}
                          >
                            <MapPin size={13} color="#dc2626" /> {at.pinOnMap}
                          </button>
                        </div>
                      </div>
                      <button className="btn btn-danger" type="submit" disabled={busy} style={{ marginTop: "auto" }}>
                        {at.publishRoadClosure}
                      </button>
                    </form>
                  </div>

                  <div className="admin-panel" style={{ display: "flex", flexDirection: "column" }}>
                    <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{at.publishHazardZone}</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 12 }}>
                      Draws an active hazard zone on the map and recalculates nearby shelter safety scores.
                    </div>
                    <form onSubmit={handleReportDisaster} style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
                      <div>
                        <label className="field-label">{at.alertTitle}</label>
                        <input
                          className="text-input"
                          placeholder="e.g. Low-Lying Flash Flood Warning"
                          value={evTitle}
                          onChange={(e) => setEvTitle(e.target.value)}
                          required
                        />
                      </div>
                      <div className="form-grid">
                        <div>
                          <label className="field-label">{at.disasterType}</label>
                          <select className="text-input" value={evType} onChange={(e) => setEvType(e.target.value)}>
                            <option value="flood">Flood</option>
                            <option value="cyclone">Cyclone</option>
                            <option value="fire">Urban Fire</option>
                            <option value="evacuation_order">Evacuation Order</option>
                            <option value="earthquake">Earthquake</option>
                          </select>
                        </div>
                        <div>
                          <label className="field-label">{at.severity}</label>
                          <select className="text-input" value={evSev} onChange={(e) => setEvSev(e.target.value)}>
                            <option value="extreme">Extreme</option>
                            <option value="severe">Severe</option>
                            <option value="moderate">Moderate</option>
                          </select>
                        </div>
                        <div>
                          <label className="field-label">{at.areaRadius}</label>
                          <select className="text-input" value={evRadiusDeg} onChange={(e) => setEvRadiusDeg(e.target.value)}>
                            <option value="0.008">Small (~1 km)</option>
                            <option value="0.015">Medium (~2 km)</option>
                            <option value="0.030">Large (~4 km)</option>
                            <option value="0.055">City Belt (~7 km)</option>
                          </select>
                        </div>
                      </div>
                      <div style={{ padding: 9, background: "var(--bg-subtle)", border: "1px solid var(--border)", borderRadius: 6 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                            <strong>Zone Center:</strong> {evLocLabel}
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ flexShrink: 0 }}
                            onClick={() => setMapPickerTarget("hazard")}
                          >
                            <MapPin size={13} color="#dc2626" /> {at.pinOnMap}
                          </button>
                        </div>
                      </div>
                      <button className="btn btn-danger" type="submit" disabled={busy} style={{ marginTop: "auto" }}>
                        {at.publishHazardBtn}
                      </button>
                    </form>
                  </div>
                </div>

                {/* Full-Width Citizen Field Reports Queue cleanly below */}
                <div className="admin-panel">
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
                    {at.citizenReportsTitle} ({pendingReports.length} pending)
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 10 }}>
                    Ground hazard reports submitted by citizens. Approving upgrades them to official road closures and reroutes traffic; rejecting removes them.
                  </div>
                  {pendingReports.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--text-subtle)" }}>{at.noCitizenReports}</div>
                  ) : (
                    <div style={{ overflowX: "auto" }}>
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>ID</th>
                            <th>Location / Road</th>
                            <th>Hazard</th>
                            <th>Status</th>
                            <th>Details</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pendingReports.map((rep) => (
                            <tr key={rep.road_id}>
                              <td className="mono">#{rep.road_id}</td>
                              <td>
                                <strong>{rep.road_name}</strong>
                              </td>
                              <td>{rep.hazard_type}</td>
                              <td><span className="badge badge-orange">{rep.accessibility_status}</span></td>
                              <td style={{ fontSize: 11.5, maxWidth: 260 }}>{rep.description}</td>
                              <td>
                                <div style={{ display: "flex", gap: 5 }}>
                                  <button
                                    className="btn btn-primary btn-sm"
                                    disabled={busy}
                                    onClick={() => handleVerifyCitizenReport(rep.road_id, "approve")}
                                  >
                                    Approve
                                  </button>
                                  <button
                                    className="btn btn-danger btn-sm"
                                    disabled={busy}
                                    onClick={() => handleVerifyCitizenReport(rep.road_id, "reject")}
                                  >
                                    Reject
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === "simulation" && session.user.role === "admin" && (
              <div className="admin-panel">
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Disaster Simulation Mode (Admin Only)</div>
                <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 0 }}>
                  Inject clearly-labelled <code>[SIMULATED]</code> conditions to test live DSSI recalculation,
                  overcrowding redistribution, and map synchronization without affecting official feeds.
                </p>
                <div className="form-grid" style={{ marginBottom: 12 }}>
                  <div>
                    <label className="field-label">Target Shelter</label>
                    <select
                      className="text-input"
                      value={simShelterId || String(adminShelters[0]?.shelter_id || "")}
                      onChange={(e) => setSimShelterId(e.target.value)}
                    >
                      {adminShelters.map((s) => (
                        <option key={s.shelter_id} value={s.shelter_id}>
                          #{s.shelter_id} — {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="field-label">Simulated Hazard Type</label>
                    <select className="text-input" value={simHazardType} onChange={(e) => setSimHazardType(e.target.value)}>
                      <option value="flood">Flood</option>
                      <option value="fire">Urban Fire</option>
                      <option value="cyclone">Cyclone</option>
                      <option value="evacuation_order">Evacuation Order</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label">Severity</label>
                    <select className="text-input" value={simSeverity} onChange={(e) => setSimSeverity(e.target.value)}>
                      <option value="extreme">Extreme (Triggers Safety Override)</option>
                      <option value="severe">Severe</option>
                      <option value="moderate">Moderate</option>
                    </select>
                  </div>
                </div>
                <DemoScenarioBanner
                  busy={busy}
                  onLoadDemoScenario={handleLoadDemoScenario}
                  onClearDemoScenario={handleClearDemoScenario}
                />

                <div
                  style={{
                    padding: 10,
                    marginBottom: 14,
                    background: "var(--bg-subtle)",
                    border: "1px solid var(--border)",
                    borderRadius: 3,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>One-Click Crisis Cascade Scenario</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                      Simultaneously floods the top demo shelter, blocks its access road, and surges the 2nd shelter to 95% — watch the map auto-divert live.
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button className="btn btn-danger" disabled={busy} onClick={handleSimulateCascade}>
                      Trigger Cyclone + Flood Cascade
                    </button>
                    <button className="btn" disabled={busy} onClick={handleResetSimulations}>
                      Reset All Simulations & Baselines
                    </button>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn btn-danger" disabled={busy} onClick={handleSimulateHazardAtShelter}>
                    1. Inject Simulated Hazard Zone
                  </button>
                  <button className="btn btn-primary" disabled={busy} onClick={handleSimulateEvacueeSurge}>
                    2. Simulate Evacuee Surge (+80)
                  </button>
                  <button className="btn" disabled={busy} onClick={handleSimulateFacilityOutage}>
                    3. Simulate Medical & Water Outage
                  </button>
                  <button className="btn" disabled={busy} onClick={handleResetSimulations}>
                    Reset All Simulated Hazards & Roads
                  </button>
                </div>
              </div>
            )}

            {tab === "resilience" && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14 }}>
                <div className="admin-panel">
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{at.offlineReports} ({meshMsgs.length})</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 8 }}>
                    Messages shared between nearby phones when mobile data was down.
                  </div>
                  {meshMsgs.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--text-subtle)" }}>No offline reports received yet.</div>
                  ) : (
                    meshMsgs.slice(0, 12).map((m) => {
                      let readable = "";
                      if (typeof m.payload === "string") {
                        try {
                          const parsed = JSON.parse(m.payload);
                          readable = parsed?.note || parsed?.message || m.payload;
                        } catch {
                          readable = m.payload;
                        }
                      } else {
                        readable = m.payload?.note || m.payload?.message || "Shared update";
                      }
                      const kindLabel = String(m.payload_type || "update").replace(/_/g, " ");
                      return (
                        <div key={m.message_id} style={{ fontSize: 12, padding: "6px 0", borderBottom: "1px solid var(--border-light)" }}>
                          <span className="badge badge-blue" style={{ marginRight: 6, textTransform: "capitalize" }}>{kindLabel}</span>
                          <span>{readable}</span>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="admin-panel">
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{at.familyCheckIns} ({reunProfiles.length})</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 8 }}>
                    Separated family members looking for each other using check-in codes.
                  </div>
                  {reunProfiles.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--text-subtle)" }}>No active family check-ins.</div>
                  ) : (
                    reunProfiles.slice(0, 12).map((p) => (
                      <div key={p.id} style={{ fontSize: 12, padding: "6px 0", borderBottom: "1px solid var(--border-light)" }}>
                        <span className="mono badge badge-blue" style={{ marginRight: 6 }}>{p.reunification_code}</span>
                        <strong>{p.missing_person_name}</strong>{" "}
                        <span style={{ color: "var(--text-muted)" }}>
                          · {p.status === "matched" ? "Reunited" : "Searching"} · {p.shelter_name || "No shelter linked"}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="admin-panel">
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{at.safeCheckIns} ({safeBroadcasts.length})</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 8 }}>
                    One-tap safety confirmations sent by residents to their emergency contacts.
                  </div>
                  {safeBroadcasts.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--text-subtle)" }}>No safety check-ins logged yet.</div>
                  ) : (
                    safeBroadcasts.slice(0, 12).map((b) => (
                      <div key={b.id} style={{ fontSize: 12, padding: "6px 0", borderBottom: "1px solid var(--border-light)" }}>
                        <span className="badge badge-green" style={{ marginRight: 6 }}>
                          {b.recipients_count || 1} contact{(b.recipients_count || 1) > 1 ? "s" : ""} notified
                        </span>
                        <span>{b.status_message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {tab === "sources" && (
              <div className="admin-panel">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div style={{ fontWeight: 600 }}>{at.externalSources}</div>
                  <button className="btn btn-primary btn-sm" onClick={triggerIngestion} disabled={busy}>
                    <RefreshCw size={12} /> Run Live Ingestion Now
                  </button>
                </div>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Tier</th>
                      <th>Nature</th>
                      <th>Status</th>
                      <th>Records</th>
                      <th>Last Success</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sources.map((src) => (
                      <tr key={src.source_key}>
                        <td>
                          <strong>{src.name}</strong>
                          <div style={{ fontSize: 11, color: "var(--text-subtle)" }}>{src.organisation}</div>
                        </td>
                        <td>{src.reliability_tier}</td>
                        <td>{src.data_nature}</td>
                        <td>
                          <span
                            className={`badge ${
                              src.status === "ok"
                                ? "badge-green"
                                : src.status === "restricted"
                                  ? "badge-orange"
                                  : "badge-grey"
                            }`}
                          >
                            {src.status}
                          </span>
                        </td>
                        <td className="mono">{src.records_last_run ?? "—"}</td>
                        <td className="mono">
                          {src.last_success_at ? new Date(src.last_success_at).toLocaleString() : "—"}
                        </td>
                        <td style={{ maxWidth: 280, fontSize: 11.5 }}>{src.last_error || src.usage_notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === "audit" && (
              <div className="admin-panel">
                <div style={{ fontWeight: 600, marginBottom: 8 }}>{at.auditTrail}</div>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Actor</th>
                      <th>Action</th>
                      <th>Entity</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.map((a) => (
                      <tr key={a.audit_id}>
                        <td className="mono">{new Date(a.created_at).toLocaleString()}</td>
                        <td>{a.actor_email || "system"}</td>
                        <td className="mono">{a.action}</td>
                        <td className="mono">
                          {a.entity_type}#{a.entity_id}
                        </td>
                        <td className="mono" style={{ maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis" }}>
                          {JSON.stringify(a.after_state)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {/* Interactive Pin-on-Map Modal for Add Shelter, Block Road, and Publish Hazard Zone */}
      <MapLocationPickerModal
        open={mapPickerTarget !== null}
        title={
          mapPickerTarget === "shelter"
            ? "Pin Shelter Location on Map"
            : mapPickerTarget === "road"
              ? "Pin Blocked Street on Map"
              : "Pin Disaster Hazard Center on Map"
        }
        initialLat={
          mapPickerTarget === "hazard"
            ? Number(evLat) || 20.2706
            : Number(newLat) || 20.2706
        }
        initialLon={
          mapPickerTarget === "hazard"
            ? Number(evLon) || 85.8294
            : Number(newLon) || 85.8294
        }
        onClose={() => setMapPickerTarget(null)}
        onPicked={({ lat, lon, label }) => {
          if (mapPickerTarget === "shelter") {
            setNewLat(lat.toFixed(5));
            setNewLon(lon.toFixed(5));
            setNewLocLabel(label);
            if (!newName.trim() && !/^\d+\.\d+/.test(label)) {
              setNewName(label.split(",")[0].trim());
            }
          } else if (mapPickerTarget === "road") {
            // Create a 350m blocked street LineString centered on the pinned street point
            const p1 = `${(lon - 0.0018).toFixed(5)},${(lat - 0.0012).toFixed(5)}`;
            const p2 = `${(lon + 0.0018).toFixed(5)},${(lat + 0.0012).toFixed(5)}`;
            setRoadCoords(`${p1}; ${p2}`);
            setRoadLocLabel(label);
            if (!roadName.trim() && !/^\d+\.\d+/.test(label)) {
              setRoadName(label.split(",")[0].trim());
            }
          } else if (mapPickerTarget === "hazard") {
            setEvLat(lat.toFixed(5));
            setEvLon(lon.toFixed(5));
            setEvLocLabel(label);
          }
          setMapPickerTarget(null);
        }}
      />
    </div>
  );
}
