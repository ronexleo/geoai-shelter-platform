import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Navigation,
  Phone,
  Share2,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";
import { api } from "../api";
import { getStrings, type IndianLangCode } from "../i18n/languages";
import { FeatureInfoTip } from "./FeatureInfoTip";
import type {
  FamilyGroup,
  Reservation,
  RouteResponse,
  ShelterInventoryItem,
  ShelterRiskReport,
  ShelterSummary,
} from "../types";

interface Props {
  shelter: ShelterSummary;
  userLocation: { lat: number; lon: number };
  members: FamilyGroup;
  language?: IndianLangCode;
  activeRoute: RouteResponse | null;
  selectedRouteIndex: number | null;
  onSelectRouteIndex: (idx: number) => void;
  activeReservation: Reservation | null;
  routeProfile: "driving" | "foot";
  onChangeProfile: (p: "driving" | "foot") => void;
  onStartNavigation: (shelter: ShelterSummary) => void;
  onReservationCreated: (res: Reservation) => void;
  onCancelReservation: (bookingCode: string) => Promise<void>;
  onSelectAlternative: (shelterId: number) => void;
  onClose: () => void;
  isOffline?: boolean;
  isCachedRoute?: boolean;
  lastUpdatedAt?: string | null;
  feedStaleWarning?: string | null;
  onRefresh?: () => void;
}

const CAT_LABELS: Record<string, { label: string; cls: string }> = {
  verified_fact: { label: "Verified Fact", cls: "badge-green" },
  official_warning: { label: "Official Warning", cls: "badge-red" },
  model_prediction: { label: "Model Prediction", cls: "badge-blue" },
  unverified_info: { label: "Unverified", cls: "badge-orange" },
  unknown_condition: { label: "Unknown", cls: "badge-grey" },
  demonstration_data: { label: "Demo Data", cls: "badge-orange" },
};

function toTelHref(phone: string | null | undefined): string {
  const raw = (phone || "112").split("/")[0].replace(/[^+\d]/g, "");
  return `tel:${raw || "112"}`;
}

export function ShelterInspector({
  shelter,
  userLocation,
  members,
  language = "en-IN",
  activeRoute,
  selectedRouteIndex,
  onSelectRouteIndex,
  activeReservation,
  routeProfile,
  onChangeProfile,
  onStartNavigation,
  onReservationCreated,
  onCancelReservation,
  onSelectAlternative,
  onClose,
  isOffline = false,
  isCachedRoute = false,
  lastUpdatedAt = null,
  feedStaleWarning = null,
  onRefresh,
}: Props) {
  const t = getStrings(language);
  const [report, setReport] = useState<ShelterRiskReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Collapsible detail sections (hidden by default so only essential info is shown first)
  const [openRoutes, setOpenRoutes] = useState(false);
  const [openFacilities, setOpenFacilities] = useState(false);
  const [openForecast, setOpenForecast] = useState(false);
  const [openRiskReport, setOpenRiskReport] = useState(false);
  const [openBreakdown, setOpenBreakdown] = useState(false);

  // Mobile Google-Maps-style slidable bottom sheet state (peek = ~1/3, full = ~88%)
  const [sheetSnap, setSheetSnap] = useState<"peek" | "half" | "full">("peek");
  const [dragHeightPx, setDragHeightPx] = useState<number | null>(null);
  const dragRef = useRef<{ startY: number; startH: number; lastH: number; moved: boolean } | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setSheetSnap("peek");
    setDragHeightPx(null);
  }, [shelter.shelter_id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function onHandlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const vh = window.innerHeight || 700;
    const measuredH =
      panelRef.current?.getBoundingClientRect().height ||
      (sheetSnap === "full" ? vh * 0.86 : sheetSnap === "half" ? vh * 0.6 : vh * 0.4);
    dragRef.current = { startY: e.clientY, startH: measuredH, lastH: measuredH, moved: false };
    setDragHeightPx(measuredH);
  }

  function onHandlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    const dy = dragRef.current.startY - e.clientY;
    if (Math.abs(dy) > 5) dragRef.current.moved = true;
    const vh = window.innerHeight || 700;
    const nextH = Math.max(80, Math.min(vh - 54, dragRef.current.startH + dy));
    dragRef.current.lastH = nextH;
    setDragHeightPx(nextH);
  }

  function onHandlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const { moved, lastH } = dragRef.current;
    const vh = window.innerHeight || 700;
    dragRef.current = null;
    setDragHeightPx(null);
    if (!moved) {
      setSheetSnap((s) => (s === "peek" ? "full" : "peek"));
      return;
    }
    if (lastH < vh * 0.2) {
      onClose();
    } else if (lastH > vh * 0.7) {
      setSheetSnap("full");
    } else if (lastH > vh * 0.48) {
      setSheetSnap("half");
    } else {
      setSheetSnap("peek");
    }
  }

  const totalMembers = members.adults + members.children + members.elderly + members.disabilities;
  const defaultNeeds = [
    members.children > 0 ? `${members.children} child${members.children > 1 ? "ren" : ""}` : "",
    members.elderly > 0 ? `${members.elderly} elderly` : "",
    members.disabilities > 0 ? `${members.disabilities} mobility/accessibility` : "",
    members.needs_medical ? "medical support" : "",
  ]
    .filter(Boolean)
    .join(", ");

  const [showReserveForm, setShowReserveForm] = useState(false);
  const [resName, setResName] = useState("");
  const [resContact, setResContact] = useState("");
  const [resParty, setResParty] = useState(String(totalMembers));
  const [resNeeds, setResNeeds] = useState(defaultNeeds);
  const [resBusy, setResBusy] = useState(false);
  const [resErr, setResErr] = useState<string | null>(null);
  const [resAnonymous, setResAnonymous] = useState(false);
  const [showShareBar, setShowShareBar] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [inventory, setInventory] = useState<ShelterInventoryItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    api
      .shelterInventory(shelter.shelter_id)
      .then((items) => {
        if (!cancelled) setInventory(items);
      })
      .catch(() => {
        if (!cancelled) setInventory([]);
      });
    return () => {
      cancelled = true;
    };
  }, [shelter.shelter_id]);

  useEffect(() => {
    setResParty(String(totalMembers));
    setResNeeds(defaultNeeds);
  }, [totalMembers, defaultNeeds]);

  useEffect(() => {
    setReport(null);
    setReportError(null);
  }, [shelter.shelter_id]);

  // Lazy-load AI risk report only when user expands the AI Risk Report section
  useEffect(() => {
    if (!openRiskReport || report || loadingReport) return;
    let cancelled = false;
    setLoadingReport(true);
    setReportError(null);
    api
      .riskReport(shelter.shelter_id, userLocation.lat, userLocation.lon)
      .then((r) => {
        if (!cancelled) setReport(r);
      })
      .catch((e) => {
        if (!cancelled) setReportError("We couldn't load the safety details right now. Please try again.");
      })
      .finally(() => {
        if (!cancelled) setLoadingReport(false);
      });
    return () => {
      cancelled = true;
    };
  }, [openRiskReport, shelter.shelter_id, userLocation.lat, userLocation.lon, report, loadingReport]);

  const isThisShelterReserved =
    activeReservation &&
    activeReservation.shelter_id === shelter.shelter_id &&
    activeReservation.status !== "cancelled";

  const canReserve =
    shelter.operational_status !== "closed" &&
    shelter.operational_status !== "unsafe" &&
    shelter.operational_status !== "full" &&
    shelter.structural_verification !== "unsafe";

  async function handleSubmitReservation(e: React.FormEvent) {
    e.preventDefault();
    setResErr(null);
    setResBusy(true);
    try {
      const created = await api.createReservation(shelter.shelter_id, {
        user_name: resAnonymous ? undefined : resName.trim(),
        contact_id: resAnonymous ? undefined : resContact.trim(),
        anonymous: resAnonymous,
        party_size: Math.max(1, Math.min(20, Number(resParty) || 1)),
        special_needs: resNeeds.trim() || undefined,
        origin_lat: userLocation.lat,
        origin_lon: userLocation.lon,
      });
      onReservationCreated(created);
      setShowReserveForm(false);
      setResName("");
      setResContact("");
    } catch (err: any) {
      setResErr("We couldn't complete pre-registration right now. Please try again.");
    } finally {
      setResBusy(false);
    }
  }

  const sc = shelter.score;
  const eligBadge =
    sc?.marker_color === "green"
      ? "badge-green"
      : sc?.marker_color === "orange"
        ? "badge-orange"
        : sc?.marker_color === "red"
          ? "badge-red"
          : "badge-grey";

  const occPct =
    shelter.current_occupancy != null && shelter.total_capacity
      ? `${Math.round((shelter.current_occupancy / shelter.total_capacity) * 100)}%`
      : "Unknown";
  const occDetail =
    shelter.current_occupancy != null && shelter.total_capacity != null
      ? `${shelter.current_occupancy}/${shelter.total_capacity}`
      : "—";

  const routeCandidates =
    activeRoute && activeRoute.shelter_id === shelter.shelter_id && activeRoute.selected_route
      ? [activeRoute.selected_route, ...activeRoute.alternatives].sort((a, b) => a.route_index - b.route_index)
      : [];

  const chosenRoute =
    selectedRouteIndex != null
      ? routeCandidates.find((r) => r.route_index === selectedRouteIndex) || activeRoute?.selected_route || null
      : activeRoute && activeRoute.shelter_id === shelter.shelter_id
        ? activeRoute.selected_route
        : null;

  function buildEvacuationShareText(): string {
    const mapsUrl = `https://maps.google.com/?q=${shelter.latitude},${shelter.longitude}`;
    const eta =
      activeRoute && activeRoute.shelter_id === shelter.shelter_id && activeRoute.selected_route
        ? ` | ETA: ${Math.round(activeRoute.selected_route.duration_s / 60)} min (${(activeRoute.selected_route.distance_m / 1000).toFixed(1)} km)`
        : "";
    const booking =
      isThisShelterReserved && activeReservation
        ? `\nBooking Code: ${activeReservation.booking_code} (${activeReservation.party_size} member${activeReservation.party_size > 1 ? "s" : ""})`
        : `\nMembers: ${totalMembers}`;
    return [
      `EVACUATION PLAN — ${shelter.name}`,
      `Status: ${shelter.operational_status.toUpperCase()} | Safety score: ${sc ? `${sc.suitability_score.toFixed(0)}/100` : "N/A"}${eta}`,
      booking.trim(),
      `Shelter Contact: ${shelter.contact_phone || "112 / NDMA 1078"}`,
      `GPS Pin: ${mapsUrl}`,
      `Emergency Helplines: 112 (National) | 1078 (NDMA) | 108 (Ambulance)`,
    ].join("\n");
  }

  async function handleSharePlan() {
    const text = buildEvacuationShareText();
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: `Evacuation Plan: ${shelter.name}`, text });
        return;
      } catch {
        // User cancelled or share unavailable — fall through to inline share bar
      }
    }
    setShowShareBar((v) => !v);
  }

  async function handleCopyShareText() {
    try {
      await navigator.clipboard.writeText(buildEvacuationShareText());
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <aside
      ref={panelRef}
      className={`right-panel mobile-sheet-${sheetSnap} ${dragHeightPx != null ? "is-dragging" : ""}`}
      style={dragHeightPx != null ? { height: `${dragHeightPx}px` } : undefined}
    >
      {/* Mobile-Only Google Maps Hold-and-Drag Handle (hidden on desktop) */}
      <div
        className="mobile-sheet-handle"
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        onPointerCancel={onHandlePointerUp}
        role="slider"
        aria-label="Drag or tap to resize shelter panel"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={sheetSnap === "full" ? 100 : sheetSnap === "half" ? 60 : 40}
        tabIndex={0}
      >
        <span className="mobile-sheet-pill" />
      </div>

      {/* CLEAN ESSENTIAL HEADER (no cluttered badge pile or redundant phone number) */}
      <div className="panel-header">
        <div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{shelter.name}</div>
          <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 3 }}>
            {shelter.distance_m != null ? `Distance from location: ${(shelter.distance_m / 1000).toFixed(1)} km · ` : ""}
            <span style={{ textTransform: "capitalize" }}>{shelter.operational_status}</span>
          </div>
          <div style={{ fontSize: 10.5, color: "var(--text-subtle)", marginTop: 3 }}>
            {shelter.is_demo
              ? "Simulated"
              : shelter.verification_status === "official"
                ? "Official"
                : shelter.verification_status === "verified"
                  ? "Reported"
                  : "Potential shelter (OSM — Unverified)"}{" "}
            · Source: {shelter.source.replace(/_/g, " ")} · Last updated:{" "}
            {lastUpdatedAt
              ? new Date(lastUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
              : shelter.last_verified_at
                ? new Date(shelter.last_verified_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                : "Prototype record"}
          </div>
        </div>
        <button className="btn btn-sm" onClick={onClose} aria-label="Close shelter panel">
          <X size={14} />
        </button>
      </div>

      <div className="panel-body">
        {/* Offline Outdated-Data Warning */}
        {isOffline && (
          <div className="notice-box notice-orange" style={{ marginBottom: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 11.5 }}>Offline data may be outdated</div>
            <div style={{ fontSize: 11, marginTop: 2 }}>
              Showing saved records
              {lastUpdatedAt ? ` (Last updated ${new Date(lastUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})` : ""}. Verify locally before leaving.
            </div>
          </div>
        )}

        {/* Critical Alerts (only when relevant) */}
        {sc && sc.critical_flags.length > 0 && (
          <div className="notice-box notice-red">
            <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 5, marginBottom: 2 }}>
              <AlertTriangle size={13} /> Safety Override
            </div>
            {sc.critical_flags.map((f, i) => (
              <div key={i}>• {f}</div>
            ))}
          </div>
        )}

        {shelter.occupancy_trend === "filling_fast" && shelter.urgency_note && (
          <div className="notice-box notice-orange" style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
            <Clock size={14} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>{shelter.urgency_note}</div>
          </div>
        )}

        {/* Prominent Pre-Navigation Route Hazard Warning Banner (visible BEFORE user starts navigation) */}
        {(() => {
          const matchingRoute = activeRoute && activeRoute.shelter_id === shelter.shelter_id ? activeRoute : null;
          const activeOpt =
            matchingRoute?.alternatives?.find((r) => r.route_index === selectedRouteIndex) ||
            matchingRoute?.selected_route ||
            null;
          const hits = activeOpt?.hazard_intersections || [];
          const effStatus = activeOpt?.route_status || matchingRoute?.route_status;
          const isBlocked =
            effStatus === "blocked_by_hazard" ||
            hits.some((h) => h.kind === "road_closure" && (h.accessibility_status === "closed" || h.accessibility_status === "impassable"));
          const isCaution = !isBlocked && (effStatus === "caution_hazards_nearby" || hits.length > 0);
          if (!isBlocked && !isCaution) return null;
          const hasAlts = (matchingRoute?.alternatives?.length || 0) > 1;
          return (
            <div
              className={`route-hazard-prebanner ${isBlocked ? "is-blocked" : "is-caution"}`}
              role="alert"
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 12 }}>
                <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                <span>
                  {isBlocked
                    ? "Route Hazard Alert: Blocked road or severe hazard ahead"
                    : "Route Caution: Reported hazard near this route"}
                </span>
              </div>
              {hits.length > 0 && (
                <div style={{ fontSize: 11.5, marginTop: 4, lineHeight: 1.4 }}>
                  {hits.slice(0, 3).map((h, idx) => (
                    <div key={`${h.kind}-${h.id}-${idx}`}>
                      • {h.title} ({h.kind === "road_closure" ? h.accessibility_status || "road hazard" : h.severity})
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginTop: 5, fontSize: 11 }}>
                <span>Review road conditions before departing.</span>
                {hasAlts && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 22, padding: "0 7px", fontSize: 10.5 }}
                    onClick={() => setOpenRoutes(true)}
                  >
                    Compare routes
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {/* ESSENTIAL ACTIONS: Start Navigation, Call, Pre-Register */}
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
            <button
              className={`btn ${activeRoute?.shelter_id === shelter.shelter_id && activeRoute.route_status === "blocked_by_hazard" ? "btn-danger" : "btn-primary"}`}
              style={{ flex: "1 1 130px", minWidth: 0 }}
              onClick={() => onStartNavigation(shelter)}
            >
              <Navigation size={13} />{" "}
              {isOffline
                ? "View Saved Route"
                : activeRoute?.shelter_id === shelter.shelter_id && activeRoute.route_status === "blocked_by_hazard"
                  ? `${t.startNavigation} (Hazard Ahead)`
                  : t.startNavigation}
            </button>
            <a
              className="btn"
              href={toTelHref(shelter.contact_phone)}
              style={{ textDecoration: "none", padding: "0 9px" }}
              title={`Call ${shelter.contact_phone || "112"}`}
            >
              <Phone size={13} /> {t.callLabel}
            </a>
            <button className="btn" type="button" style={{ padding: "0 9px" }} onClick={handleSharePlan} title="Share evacuation plan & GPS pin">
              <Share2 size={13} /> {t.shareLabel}
            </button>
            <select
              className="text-input"
              aria-label="Travel mode"
              style={{ width: 68, padding: "0 6px" }}
              value={routeProfile}
              disabled={isOffline}
              title={isOffline ? "Route switching unavailable offline" : "Travel mode"}
              onChange={(e) => onChangeProfile(e.target.value as "driving" | "foot")}
            >
              <option value="driving">{t.driveLabel}</option>
              <option value="foot">{t.walkLabel}</option>
            </select>
          </div>

          {showShareBar && (
            <div
              style={{
                marginTop: 6,
                padding: 8,
                background: "var(--bg-subtle)",
                border: "1px solid var(--border)",
                borderRadius: 3,
                display: "flex",
                gap: 6,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-muted)", flex: "1 0 100%" }}>
                Share Evacuation Plan & GPS Pin:
              </span>
              <a
                className="btn btn-sm"
                style={{ textDecoration: "none" }}
                target="_blank"
                rel="noreferrer"
                href={`https://wa.me/?text=${encodeURIComponent(buildEvacuationShareText())}`}
              >
                WhatsApp
              </a>
              <a
                className="btn btn-sm"
                style={{ textDecoration: "none" }}
                href={`sms:?body=${encodeURIComponent(buildEvacuationShareText())}`}
              >
                SMS
              </a>
              <button className="btn btn-sm" type="button" onClick={handleCopyShareText}>
                {shareCopied ? "Copied!" : "Copy Text"}
              </button>
            </div>
          )}

          {!isThisShelterReserved && (
            <div className="attached-pill-group" style={{ width: "100%", marginTop: 6 }}>
              <button
                className="btn attached-main-btn"
                style={{ flex: 1, justifyContent: "center" }}
                disabled={!canReserve || isOffline}
                onClick={() => setShowReserveForm((v) => !v)}
              >
                <UserPlus size={13} />{" "}
                {isOffline
                  ? "Pre-registration unavailable offline — call shelter"
                  : canReserve
                    ? `${t.preRegisterLabel} (${totalMembers})`
                    : t.unsafeClosed}
              </button>
              <FeatureInfoTip
                attached
                align="right"
                title="Pre-Register Arrival"
                body="Reserves space for your group at this shelter, generates a Gate Pass booking code, and updates live occupancy for shelter staff."
              />
            </div>
          )}

          {showReserveForm && !isThisShelterReserved && (
            <form
              onSubmit={handleSubmitReservation}
              style={{
                marginTop: 8,
                padding: 10,
                background: "var(--bg-subtle)",
                border: "1px solid var(--border)",
                borderRadius: 3,
                display: "flex",
                flexDirection: "column",
                gap: 7,
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 12 }}>Shelter Pre-Registration</div>
              {resErr && <div className="notice-box notice-red">{resErr}</div>}
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={resAnonymous}
                  onChange={(e) => setResAnonymous(e.target.checked)}
                />
                <span>Anonymous mode (no name or phone stored — privacy protected)</span>
              </label>
              {!resAnonymous && (
                <>
                  <input
                    className="text-input"
                    placeholder="Primary contact name *"
                    value={resName}
                    onChange={(e) => setResName(e.target.value)}
                    required
                  />
                  <input
                    className="text-input"
                    placeholder="Phone number or email *"
                    value={resContact}
                    onChange={(e) => setResContact(e.target.value)}
                    required
                  />
                </>
              )}
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="text-input"
                  type="number"
                  min={1}
                  max={20}
                  style={{ width: 84 }}
                  value={resParty}
                  onChange={(e) => setResParty(e.target.value)}
                  title="Total members"
                />
                <input
                  className="text-input"
                  placeholder="Special requirements"
                  value={resNeeds}
                  onChange={(e) => setResNeeds(e.target.value)}
                />
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn btn-primary btn-sm" type="submit" disabled={resBusy} style={{ flex: 1 }}>
                  {resBusy ? "Submitting…" : "Confirm Pre-Registration"}
                </button>
                <button className="btn btn-sm" type="button" onClick={() => setShowReserveForm(false)}>
                  Cancel
                </button>
              </div>
            </form>
          )}

          {isThisShelterReserved && activeReservation && (
            <div
              className="notice-box"
              style={{ marginTop: 8, background: "var(--green-bg)", borderColor: "#86efac", color: "#14532d" }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <CheckCircle2 size={13} /> Pre-Registered (
                  {activeReservation.status === "coming" ? "EN ROUTE" : activeReservation.status.toUpperCase()})
                </span>
                <span className="mono">{activeReservation.booking_code}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 4 }}>
                <div style={{ fontSize: 11.5 }}>
                  <div>
                    {activeReservation.user_name} · {activeReservation.party_size} member
                    {activeReservation.party_size > 1 ? "s" : ""}
                  </div>
                  <div style={{ fontSize: 10.5, opacity: 0.85 }}>ID: {activeReservation.contact_id}</div>
                  <div style={{ fontSize: 10, opacity: 0.75, marginTop: 2 }}>Show Gate Pass at shelter check-in</div>
                </div>
                {/* Offline pure-SVG deterministic Gate Pass visual code (zero external QR API leak) */}
                <svg
                  width="44"
                  height="44"
                  viewBox="0 0 7 7"
                  aria-label={`Gate pass ${activeReservation.booking_code}`}
                  style={{ flexShrink: 0, background: "#fff", padding: 3, border: "1px solid #86efac", borderRadius: 2 }}
                >
                  {Array.from({ length: 49 }).map((_, idx) => {
                    const r = Math.floor(idx / 7);
                    const c = idx % 7;
                    const code = activeReservation.booking_code;
                    const bit =
                      (r === 0 || r === 6 || c === 0 || c === 6)
                        ? (r + c) % 2 === 0
                        : ((code.charCodeAt((r * 7 + c) % code.length) + r * 3 + c * 5) % 2) === 0;
                    return bit ? <rect key={idx} x={c} y={r} width={1} height={1} fill="#14532d" /> : null;
                  })}
                </svg>
              </div>
              {activeReservation.status === "coming" && (
                <button
                  className="btn btn-danger btn-sm"
                  style={{ marginTop: 6, width: "100%" }}
                  onClick={() => onCancelReservation(activeReservation.booking_code)}
                >
                  Cancel Pre-Registration
                </button>
              )}
            </div>
          )}
        </div>

        {/* ESSENTIAL METRICS STRIP */}
        {sc && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginBottom: 10 }}>
            <div className="metric-cell" style={{ padding: "6px 8px" }}>
              <div style={{ fontSize: 10.5, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 3 }}>
                <span>{t.suitabilityLabel}</span>
                <FeatureInfoTip
                  title="Safety Score"
                  body="Ranks shelter suitability using remaining capacity, nearby hazards, medical/food facilities, and travel distance."
                />
              </div>
              <div style={{ fontSize: 16, fontWeight: 700 }} className="mono">
                {sc.suitability_score.toFixed(0)}/100
              </div>
            </div>
            <div className="metric-cell" style={{ padding: "6px 8px" }}>
              <div style={{ fontSize: 10.5, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 3 }}>
                <span>{t.confidenceLabel}</span>
                <FeatureInfoTip
                  align="right"
                  title="Data Confidence"
                  body="Measures how verified and recent this shelter's capacity, structural, and hazard records are."
                />
              </div>
              <div style={{ fontSize: 16, fontWeight: 700 }} className="mono">
                {sc.confidence_score.toFixed(0)}/100
              </div>
            </div>
            <div className="metric-cell" style={{ padding: "6px 8px" }}>
              <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{t.occupancyLabel}</div>
              <div style={{ fontSize: 15, fontWeight: 700 }} className="mono">
                {shelter.group_fit?.remaining_capacity != null
                  ? `${shelter.group_fit.remaining_capacity} free`
                  : occPct}
              </div>
              <div style={{ fontSize: 10, color: "var(--text-subtle)" }}>
                {occDetail} · {occPct} full
              </div>
            </div>
          </div>
        )}

        {/* CLEAR DISTANCE & ROUTE SUMMARY (semantic class so High-Contrast mode renders clearly!) */}
        {(shelter.distance_m != null || chosenRoute) && (
          <div className="route-summary-card">
            {(isOffline || isCachedRoute) && chosenRoute && (
              <div className="route-saved-label">Route from saved data</div>
            )}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: chosenRoute ? "1fr 1fr 1fr" : "1fr",
                gap: 6,
              }}
            >
              <div>
                <div className="route-metric-lbl">Distance from location</div>
                <div className="mono route-metric-val">
                  {shelter.distance_m != null ? `${(shelter.distance_m / 1000).toFixed(1)} km` : "—"}
                </div>
              </div>
              {chosenRoute && (
                <>
                  <div>
                    <div className="route-metric-lbl">Road route distance</div>
                    <div className="mono route-metric-val route-metric-accent">
                      {(chosenRoute.distance_m / 1000).toFixed(1)} km
                    </div>
                  </div>
                  <div>
                    <div className="route-metric-lbl">Estimated travel time</div>
                    <div className="mono route-metric-val">
                      {Math.max(1, Math.round(chosenRoute.duration_s / 60))} min
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* T2.3: Reported Supplies (semantic classes for bulletproof High-Contrast support) */}
        {inventory.length > 0 && (
          <div className="supply-card">
            <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 5 }}>{t.supplyInventoryLabel}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5 }}>
              {inventory.map((it) => {
                const labelMap: Record<string, string> = {
                  food_kits: t.foodKitsLabel,
                  water_liters: t.waterLitersLabel,
                  blankets: t.blanketsLabel,
                  medicine_kits: t.medicineKitsLabel,
                };
                const isLow =
                  (it.resource_type === "water_liters" && it.quantity < 250) ||
                  (it.resource_type === "food_kits" && it.quantity < 60) ||
                  (it.resource_type === "medicine_kits" && it.quantity < 15) ||
                  (it.resource_type === "blankets" && it.quantity < 50);
                return (
                  <div
                    key={it.resource_type}
                    className={`supply-row ${isLow ? "supply-low" : ""}`}
                  >
                    <span>{labelMap[it.resource_type] || it.resource_type}</span>
                    <strong className="mono">
                      {it.quantity}
                    </strong>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Essential Member & Disaster Resource Match */}
        {shelter.group_fit && (
          <div
            className={`notice-box ${shelter.group_fit.fits_group ? "notice-blue" : "notice-red"}`}
            style={{ marginBottom: 10 }}
          >
            <div style={{ fontWeight: 600 }}>
              {shelter.group_fit.fits_group
                ? `Eligible for ${totalMembers} Member${totalMembers > 1 ? "s" : ""}`
                : "Insufficient Capacity / Ineligible"}
              {shelter.group_fit.remaining_capacity != null && ` · ${shelter.group_fit.remaining_capacity} free`}
            </div>
            {shelter.group_fit.blockers.map((b, i) => (
              <div key={i}>• {b}</div>
            ))}
            {shelter.group_fit.reasons.slice(0, 2).map((r, i) => (
              <div key={i}>• {r}</div>
            ))}
          </div>
        )}

        {/* COLLAPSIBLE 1: Multi-Route Risk Comparison */}
        {routeCandidates.length > 0 && (
          <div>
            <button className="accordion-btn" onClick={() => setOpenRoutes((v) => !v)}>
              <span>{t.routeComparisonLabel} ({routeCandidates.length})</span>
              {openRoutes ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            {openRoutes && (
              <div style={{ paddingBottom: 10 }}>
                <table className="data-table" style={{ fontSize: 11.5 }}>
                  <thead>
                    <tr>
                      <th>Route</th>
                      <th>Road distance / Est. time</th>
                      <th>Hazards</th>
                    </tr>
                  </thead>
                  <tbody>
                    {routeCandidates.map((cand, i) => {
                      const isChosen =
                        selectedRouteIndex != null ? cand.route_index === selectedRouteIndex : cand.is_selected;
                      return (
                        <tr
                          key={cand.route_index}
                          onClick={() => onSelectRouteIndex(cand.route_index)}
                          style={{ cursor: "pointer", background: isChosen ? "var(--accent-bg)" : undefined }}
                        >
                          <td>
                            <strong>Route {String.fromCharCode(65 + i)}</strong>
                          </td>
                          <td className="mono">
                            {(cand.distance_m / 1000).toFixed(1)} km · {Math.max(1, Math.round(cand.duration_s / 60))}m
                          </td>
                          <td
                            style={{
                              color:
                                cand.route_status === "blocked_by_hazard"
                                  ? "var(--red)"
                                  : cand.route_status === "caution_hazards_nearby"
                                    ? "var(--orange)"
                                    : "var(--green)",
                            }}
                          >
                            {cand.hazard_intersections.length > 0
                              ? cand.hazard_intersections.map((h) => h.title).join("; ")
                              : "No reported hazards"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* COLLAPSIBLE 2: Facilities, Contact & Structural Details */}
        <div>
          <button className="accordion-btn" onClick={() => setOpenFacilities((v) => !v)}>
            <span>{t.facilitiesLabel}</span>
            {openFacilities ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          {openFacilities && (
            <div style={{ paddingBottom: 10 }}>
              <table className="kv-table">
                <tbody>
                  <tr>
                    <td>ID</td>
                    <td className="mono">SHL-{shelter.shelter_id}</td>
                  </tr>
                  <tr>
                    <td>{t.callLabel}</td>
                    <td>{shelter.contact_person || "Local Emergency Desk"}</td>
                  </tr>
                  <tr>
                    <td>{t.structuralLabel}</td>
                    <td style={{ textTransform: "capitalize" }}>
                      {shelter.structural_verification.replace(/_/g, " ")}
                    </td>
                  </tr>
                  <tr>
                    <td>{t.medicalLabel}</td>
                    <td style={{ textTransform: "capitalize" }}>{shelter.medical_facilities.replace(/_/g, " ")}</td>
                  </tr>
                  <tr>
                    <td>{t.foodLabel} / {t.waterLabel}</td>
                    <td style={{ textTransform: "capitalize" }}>
                      {shelter.food_availability} / {shelter.water_availability}
                    </td>
                  </tr>
                  <tr>
                    <td>{t.electricityLabel} / {t.sanitationLabel}</td>
                    <td style={{ textTransform: "capitalize" }}>
                      {shelter.electricity_availability} / {shelter.sanitation}
                    </td>
                  </tr>
                  <tr>
                    <td>Elevation (DEM)</td>
                    <td>{shelter.elevation_m != null ? `${shelter.elevation_m.toFixed(1)} m` : "Unknown"}</td>
                  </tr>
                  <tr>
                    <td>Accessibility</td>
                    <td>{shelter.accessibility_information || "Unknown"}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* COLLAPSIBLE 2b: Predictive Overcrowding & Resource Shortages */}
        <div>
          <button className="accordion-btn" onClick={() => setOpenForecast((v) => !v)}>
            <span>{t.occupancyForecastLabel}</span>
            {openForecast ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          {openForecast && (
            <div style={{ paddingBottom: 10 }}>
              {shelter.occupancy_forecast && (
                <div className="notice-box" style={{ marginBottom: 8, fontSize: 11.5 }}>
                  <div style={{ fontWeight: 600, marginBottom: 3 }}>
                    Occupancy Forecast <span className="badge badge-orange">Simulated Prototype</span>
                  </div>
                  {shelter.occupancy_forecast.status === "ok" ? (
                    <div className="mono" style={{ marginBottom: 3 }}>
                      1h: {shelter.occupancy_forecast.projected_1h_pct}% · 3h:{" "}
                      {shelter.occupancy_forecast.projected_3h_pct}% · 6h:{" "}
                      {shelter.occupancy_forecast.projected_6h_pct}%
                      {shelter.occupancy_forecast.estimated_hours_to_full != null &&
                        ` · Est. full in ~${shelter.occupancy_forecast.estimated_hours_to_full}h`}
                    </div>
                  ) : null}
                  <div style={{ color: "var(--text-muted)" }}>{shelter.occupancy_forecast.note}</div>
                </div>
              )}

              {shelter.resource_shortages && shelter.resource_shortages.length > 0 && (
                <table className="kv-table">
                  <tbody>
                    {shelter.resource_shortages.map((r) => {
                      const cls =
                        r.shortage_risk === "adequate"
                          ? "badge-green"
                          : r.shortage_risk === "watch"
                            ? "badge-orange"
                            : r.shortage_risk === "shortage_likely" || r.shortage_risk === "critical_shortage"
                              ? "badge-red"
                              : "badge-grey";
                      return (
                        <tr key={r.resource}>
                          <td>{r.resource}</td>
                          <td>
                            <span className={`badge ${cls}`}>{r.shortage_risk.replace(/_/g, " ")}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        {/* COLLAPSIBLE 3: AI Risk Assessment Report */}
        <div>
          <button className="accordion-btn" onClick={() => setOpenRiskReport((v) => !v)}>
            <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <ShieldCheck size={13} /> AI Risk Report & Alternatives
            </span>
            {openRiskReport ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          {openRiskReport && (
            <div style={{ paddingBottom: 10 }}>
              {loadingReport && <div style={{ color: "var(--text-muted)" }}>Generating risk report…</div>}
              {reportError && <div className="notice-box notice-red">{reportError}</div>}
              {report && (
                <div>
                  <p style={{ margin: "4px 0 8px 0", fontSize: 12 }}>{report.summary}</p>
                  {report.potential_risks.map((it, i) => {
                    const meta = CAT_LABELS[it.category] || CAT_LABELS.unverified_info;
                    return (
                      <div key={i} style={{ marginBottom: 4, fontSize: 11.5 }}>
                        <span className={`badge ${meta.cls}`} style={{ marginRight: 5 }}>
                          {meta.label}
                        </span>
                        {it.text}
                      </div>
                    );
                  })}
                  {report.missing_information.length > 0 && (
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 6 }}>
                      <strong>Missing:</strong> {report.missing_information.join("; ")}
                    </div>
                  )}
                  {report.alternative_shelters.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ fontWeight: 600, fontSize: 11.5, marginBottom: 4 }}>Alternative Shelters</div>
                      {report.alternative_shelters.map((a) => (
                        <button
                          key={a.shelter_id}
                          className="btn btn-sm"
                          style={{ width: "100%", justifyContent: "space-between", marginBottom: 4 }}
                          onClick={() => onSelectAlternative(a.shelter_id)}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{a.name}</span>
                          <span className="mono">{a.suitability_score?.toFixed(0)}/100</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* COLLAPSIBLE 4: Safety score details */}
        {sc && (
          <div>
            <button className="accordion-btn" onClick={() => setOpenBreakdown((v) => !v)}>
              <span>Safety score details</span>
              {openBreakdown ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            {openBreakdown && (
              <div style={{ paddingBottom: 10 }}>
                <table className="kv-table">
                  <tbody>
                    {sc.dimensions.map((d) => (
                      <tr key={d.name}>
                        <td style={{ textTransform: "capitalize" }}>
                          {d.name.replace(/_/g, " ")} ({Math.round(d.weight * 100)}%)
                        </td>
                        <td className="mono">
                          {d.raw_score ?? "—"} ({d.data_status})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {/* Short Prototype Disclosure */}
        <div
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: "1px solid var(--border-light)",
            fontSize: 10.5,
            color: "var(--text-subtle)",
            lineHeight: 1.4,
          }}
        >
          Prototype data may include demonstration and stale records. Recommendations support decision-making and do not replace local emergency authorities.
        </div>
      </div>
    </aside>
  );
}
