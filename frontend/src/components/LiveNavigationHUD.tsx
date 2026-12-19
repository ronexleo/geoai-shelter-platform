import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Compass,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  LocateFixed,
  Map as MapIcon,
  RotateCw,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { RouteResponse, RouteStep } from "../types";
import type { IndianLangCode } from "../i18n/languages";
import { speakText, stopSpeaking } from "../i18n/voice";
import { api } from "../api";

interface Props {
  route: RouteResponse;
  userLocation: { lat: number; lon: number };
  navOverview: boolean;
  navRoaming: boolean;
  navHeadingMode: "heading" | "north";
  navMapBearing: number;
  resolvedStepRoads?: Record<number, string>;
  language?: IndianLangCode;
  onToggleOverview: () => void;
  onToggleHeadingMode: () => void;
  onRotateStep: () => void;
  onLocationAdvance: (lat: number, lon: number, label: string) => void;
  onBearingChange: (bearing: number) => void;
  onRecenter: () => void;
  onStop: () => void;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function calcBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function formatDist(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  if (m >= 100) return `${Math.round(m / 10) * 10} m`;
  return `${Math.max(0, Math.round(m))} m`;
}

function cleanRoadLabel(raw?: string | null): string {
  const s = (raw || "").trim();
  if (!s || /^unnamed(\s+road)?$/i.test(s)) return "";
  return s;
}

function buildReadableInstruction(step: RouteStep | undefined, resolvedRoad: string, shelterName: string): string {
  if (!step) return "";
  const road = cleanRoadLabel(resolvedRoad || step.road_name);
  const rawInstr = (step.instruction || "").trim();
  // Replace any legacy "unnamed road" phrase cleanly
  if (rawInstr && !/unnamed/i.test(rawInstr)) {
    if (road && !rawInstr.toLowerCase().includes(road.toLowerCase()) && step.maneuver_type !== "arrive") {
      if (/\bon the road\b|\bonto the road\b/i.test(rawInstr)) {
        return rawInstr.replace(/\b(on|onto) the road\b/i, `$1 ${road}`);
      }
      if (/^(Turn|Keep|Head|Continue|Merge)/i.test(rawInstr) && !/\b(on|onto|toward)\b/i.test(rawInstr)) {
        return `${rawInstr} onto ${road}`;
      }
    }
    return rawInstr;
  }

  const mtype = (step.maneuver_type || "").toLowerCase();
  const mod = (step.modifier || "").replace(/_/g, " ").trim();
  if (mtype === "arrive") return `Arrive at ${shelterName}`;
  if (mtype === "depart") {
    return road ? `Head ${mod || "forward"} on ${road}` : `Head ${mod || "forward"} on the road`;
  }
  if (mtype === "roundabout" || mtype === "rotary") {
    return road ? `Take the roundabout onto ${road}` : "Continue through the roundabout";
  }
  if (mtype === "turn" || mtype === "end of road" || mtype === "fork" || mtype === "off ramp") {
    const verb = mtype === "fork" || mtype === "off ramp" ? "Keep" : "Turn";
    const dir = mod || "ahead";
    return road ? `${verb} ${dir} onto ${road}` : `${verb} ${dir} onto the road`;
  }
  if (mtype === "new name" || mtype === "continue") {
    return road ? `Continue on ${road}` : "Continue straight on the road";
  }
  return road ? `Continue onto ${road}` : "Continue on the road";
}

function ManeuverIcon({ step }: { step?: RouteStep }) {
  const mtype = step?.maneuver_type || "";
  const mod = step?.modifier || "";
  if (mtype === "arrive") return <Flag size={30} strokeWidth={2.4} />;
  if (mtype === "roundabout" || mtype === "rotary") return <RotateCw size={30} strokeWidth={2.4} />;
  if (mod.includes("left")) return <CornerUpLeft size={30} strokeWidth={2.4} />;
  if (mod.includes("right")) return <CornerUpRight size={30} strokeWidth={2.4} />;
  return <ArrowUp size={30} strokeWidth={2.4} />;
}

export function LiveNavigationHUD({
  route,
  userLocation,
  navOverview,
  navRoaming,
  navHeadingMode,
  navMapBearing,
  resolvedStepRoads = {},
  language = "en-IN",
  onToggleOverview,
  onToggleHeadingMode,
  onRotateStep,
  onLocationAdvance,
  onBearingChange,
  onRecenter,
  onStop,
}: Props) {
  const steps = route.selected_route?.steps || [];
  const [stepIdx, setStepIdx] = useState(0);
  const [voiceOn, setVoiceOn] = useState(true);
  const [arrived, setArrived] = useState(false);
  const lastSpokenKeyRef = useRef<string>("");
  const navSessionRef = useRef<string>(`NAV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);

  // Stop any playing navigation voice immediately when exiting navigation
  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  // Post navigation intent on start + 60s heartbeat for Route Congestion Forecast
  useEffect(() => {
    const sendIntent = () => {
      api
        .navigationIntent({
          session_id: navSessionRef.current,
          shelter_id: route.shelter_id,
          origin_lat: userLocation.lat,
          origin_lon: userLocation.lon,
          headcount: 1,
        })
        .catch(() => {});
    };
    sendIntent();
    const id = window.setInterval(sendIntent, 60000);
    return () => window.clearInterval(id);
  }, [route.shelter_id]);

  useEffect(() => {
    setStepIdx(0);
    setArrived(false);
    lastSpokenKeyRef.current = "";
  }, [route.shelter_id, route.calculated_at]);

  // Continuous live GPS tracking while navigating
  useEffect(() => {
    if (!navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lon = Number(pos.coords.longitude.toFixed(5));
        onLocationAdvance(lat, lon, `Navigating (±${Math.round(pos.coords.accuracy)} m)`);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 1500, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [onLocationAdvance]);

  // Update heading bearing toward next maneuver & auto-advance step as user moves
  useEffect(() => {
    if (!steps.length) return;
    const distToDest = haversineMeters(
      userLocation.lat,
      userLocation.lon,
      route.destination.latitude,
      route.destination.longitude
    );
    if (distToDest <= 45) {
      setArrived(true);
      setStepIdx(steps.length - 1);
      return;
    }

    const nextIdx = Math.min(stepIdx + 1, steps.length - 1);
    const nextLoc = steps[nextIdx]?.location;
    if (nextLoc && nextLoc.length === 2) {
      const b = calcBearing(userLocation.lat, userLocation.lon, nextLoc[1], nextLoc[0]);
      onBearingChange(b);
      const d = haversineMeters(userLocation.lat, userLocation.lon, nextLoc[1], nextLoc[0]);
      if (d <= 45 && nextIdx > stepIdx) {
        setStepIdx(nextIdx);
      }
    }
  }, [userLocation.lat, userLocation.lon, steps, stepIdx, route.destination, onBearingChange]);

  const currentStep = steps[stepIdx];
  const nextStep = steps[stepIdx + 1];

  const currentRoad = cleanRoadLabel(resolvedStepRoads[stepIdx] || currentStep?.road_name) || "Road";
  const currentInstruction = buildReadableInstruction(
    currentStep,
    resolvedStepRoads[stepIdx] || "",
    route.shelter_name
  );
  const nextInstruction = buildReadableInstruction(
    nextStep,
    resolvedStepRoads[stepIdx + 1] || "",
    route.shelter_name
  );

  // Turn-by-turn single-channel neural voice guidance (never overlaps or double-speaks)
  useEffect(() => {
    if (!voiceOn) {
      stopSpeaking();
      return;
    }
    if (!currentStep) return;
    const key = `${route.shelter_id}:${stepIdx}:${arrived ? "arrived" : "go"}`;
    if (lastSpokenKeyRef.current === key) return;
    lastSpokenKeyRef.current = key;
    const spokenDist =
      !arrived && currentStep.distance_m >= 50
        ? currentStep.distance_m >= 1000
          ? `In ${(currentStep.distance_m / 1000).toFixed(1)} kilometers, `
          : `In ${Math.round(currentStep.distance_m / 10) * 10} meters, `
        : "";
    speakText(
      arrived ? `You have arrived at ${route.shelter_name}.` : `${spokenDist}${currentInstruction}`,
      language
    );
  }, [voiceOn, stepIdx, currentStep, currentInstruction, arrived, route.shelter_name, route.shelter_id, language]);

  const { distToNextTurn, remainingDist, remainingMins, etaStr } = useMemo(() => {
    let toTurn = currentStep?.distance_m ?? 0;
    const targetLoc = nextStep?.location || currentStep?.location;
    if (targetLoc && targetLoc.length === 2) {
      toTurn = haversineMeters(userLocation.lat, userLocation.lon, targetLoc[1], targetLoc[0]);
    }
    const remSteps = steps.slice(stepIdx);
    const remDist = arrived
      ? 0
      : remSteps.reduce((acc, s) => acc + (s.distance_m || 0), 0) || route.selected_route?.distance_m || 0;
    const remSec = arrived
      ? 0
      : remSteps.reduce((acc, s) => acc + (s.duration_s || 0), 0) || route.selected_route?.duration_s || 0;
    const mins = arrived ? 0 : Math.max(1, Math.round(remSec / 60));
    const eta = new Date(Date.now() + remSec * 1000).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    return { distToNextTurn: toTurn, remainingDist: remDist, remainingMins: mins, etaStr: eta };
  }, [currentStep, nextStep, steps, stepIdx, userLocation, arrived, route.selected_route]);

  function handleSimulateNextWaypoint() {
    const targetIdx = Math.min(stepIdx + 1, steps.length - 1);
    const loc = steps[targetIdx]?.location;
    if (loc && loc.length === 2) {
      setStepIdx(targetIdx);
      onLocationAdvance(loc[1], loc[0], `Navigating (${targetIdx + 1}/${steps.length})`);
      if (targetIdx === steps.length - 1) setArrived(true);
    }
  }

  const bannerBg =
    route.route_status === "blocked_by_hazard"
      ? "#b91c1c"
      : route.route_status === "caution_hazards_nearby"
        ? "#b45309"
        : "#0f5338";

  const thenBg =
    route.route_status === "blocked_by_hazard"
      ? "#991b1b"
      : route.route_status === "caution_hazards_nearby"
        ? "#92400e"
        : "#0b3f2a";

  return (
    <>
      {/* Google Maps-Style Top Emerald Turn Banner + Docked "Then" Pill */}
      <div className="gmaps-nav-top-wrap">
        <div className="gmaps-nav-banner" style={{ background: bannerBg }}>
          <div className="gmaps-nav-arrow">
            <ManeuverIcon step={currentStep} />
            {!arrived && <div className="gmaps-nav-arrow-dist">{formatDist(distToNextTurn)}</div>}
          </div>
          <div className="gmaps-nav-road">
            <div className="gmaps-nav-title">
              {arrived ? "Arrived" : currentRoad}
            </div>
            <div className="gmaps-nav-sub">
              {arrived ? route.shelter_name : currentInstruction}
            </div>
          </div>
        </div>
        {!arrived && nextStep && (
          <div className="gmaps-nav-then-pill" style={{ background: thenBg }}>
            <span>Then</span>
            <span style={{ opacity: 0.92 }}>{nextInstruction}</span>
          </div>
        )}
      </div>

      {/* Google Maps-Style Floating Right Circular Controls (Voice, Compass/Heading, Rotate, Overview, Step) */}
      <div className="gmaps-nav-fab-stack">
        <button
          className="gmaps-fab"
          onClick={() => setVoiceOn((v) => !v)}
          title={voiceOn ? "Mute voice guidance" : "Unmute voice guidance"}
          aria-label={voiceOn ? "Mute voice guidance" : "Unmute voice guidance"}
        >
          {voiceOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
        <button
          className="gmaps-fab"
          onClick={onToggleHeadingMode}
          style={navHeadingMode === "north" ? { background: "#eff6ff", color: "#1a73e8", border: "1.5px solid #1a73e8" } : undefined}
          title={navHeadingMode === "heading" ? "Switch to North-Up (2D)" : "Switch to Heading-Up (3D)"}
          aria-label={navHeadingMode === "heading" ? "Switch to North-Up" : "Switch to Heading-Up"}
        >
          <Compass
            size={18}
            style={{
              transform: `rotate(${-Math.round(navMapBearing)}deg)`,
              transition: "transform 0.2s ease",
            }}
          />
        </button>
        <button
          className="gmaps-fab"
          onClick={onRotateStep}
          title="Rotate map 45° (or twist / right-drag anywhere)"
          aria-label="Rotate map"
        >
          <RotateCw size={17} />
        </button>
        <button
          className="gmaps-fab"
          onClick={onToggleOverview}
          style={navOverview ? { background: "#1a73e8", color: "#ffffff" } : undefined}
          title={navOverview ? "Return to driving view" : "Show full route overview"}
          aria-label={navOverview ? "Return to driving view" : "Show full route overview"}
        >
          <MapIcon size={18} />
        </button>
        {!arrived && steps.length > 1 && (
          <button
            className="gmaps-fab"
            onClick={handleSimulateNextWaypoint}
            title="Advance to next turn"
            aria-label="Advance to next turn"
          >
            <SkipForward size={17} />
          </button>
        )}
      </div>

      {/* Prominent Google Maps-Style "Re-center" Pill whenever user roams or pans away */}
      {(navRoaming || navOverview) && (
        <button
          type="button"
          className="gmaps-recenter-pill"
          onClick={onRecenter}
          aria-label="Re-center navigation on live location"
        >
          <LocateFixed size={17} />
          <span>Re-center</span>
        </button>
      )}

      {/* Google Maps-Style Clean Bottom White Trip Sheet (Beacon removed) */}
      <div className="gmaps-nav-bottom">
        <div>
          <div className="gmaps-nav-eta">
            {arrived ? "Arrived" : `${remainingMins} min`}
          </div>
          <div className="gmaps-nav-meta">
            <span>{formatDist(remainingDist)}</span>
            <span>·</span>
            <span>{etaStr}</span>
            <span>·</span>
            <span>{route.shelter_name}</span>
          </div>
        </div>
        <button className="gmaps-exit-btn" onClick={onStop} title="Exit Navigation" aria-label="Exit Navigation">
          <X size={20} strokeWidth={2.5} />
        </button>
      </div>
    </>
  );
}
