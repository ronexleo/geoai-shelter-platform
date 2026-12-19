import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Download,
  Globe,
  HelpCircle,
  Info,
  Layers,
  List,
  Lock,
  MapPin,
  MessageSquare,
  MoreVertical,
  Navigation,
  Phone,
  Play,
  Scale,
  Search,
  Send,
  Shield,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api } from "./api";
import { INDIAN_LANGUAGES, getStrings, type IndianLangCode } from "./i18n/languages";
import { initVoiceEngine, speakText, stopSpeaking } from "./i18n/voice";
import { AccessibilityToggle } from "./components/AccessibilityToggle";
import { CongestionLayer } from "./components/CongestionLayer";
import { FeatureInfoTip } from "./components/FeatureInfoTip";
import { InitialLoadingScreen } from "./components/InitialLoadingScreen";
import { MapView } from "./components/MapView";
import { PWAInstallPrompt } from "./components/PWAInstallPrompt";
import bhubaneswarBootstrap from "./data/bhubaneswarBootstrap.json";
import { SafeBroadcast } from "./components/SafeBroadcast";
import { ShelterInspector } from "./components/ShelterInspector";
import { SOSButton } from "./components/SOSButton";
import {
  enqueueOfflineAction,
  flushOfflineQueue,
  loadOfflineQueue,
  type QueuedEmergencyAction,
} from "./services/offlineQueue";

const AdminDashboard = lazy(() =>
  import("./components/AdminDashboard").then((m) => ({ default: m.AdminDashboard }))
);
const LiveNavigationHUD = lazy(() =>
  import("./components/LiveNavigationHUD").then((m) => ({ default: m.LiveNavigationHUD }))
);
const MeshSharePanel = lazy(() =>
  import("./components/MeshSharePanel").then((m) => ({ default: m.MeshSharePanel }))
);
const OfflineAppGuideModal = lazy(() =>
  import("./components/OfflineAppGuideModal").then((m) => ({ default: m.OfflineAppGuideModal }))
);
const ReunificationHub = lazy(() =>
  import("./components/ReunificationHub").then((m) => ({ default: m.ReunificationHub }))
);
const ShelterCompareModal = lazy(() =>
  import("./components/ShelterCompareModal").then((m) => ({ default: m.ShelterCompareModal }))
);
import type {
  AssistantAction,
  DisasterEvent,
  DisasterNeeds,
  DisasterScenario,
  FamilyGroup,
  HeatmapMode,
  HospitalFacility,
  MapLayerState,
  RegionProfile,
  Reservation,
  RoadCondition,
  RouteResponse,
  ShelterSummary,
  SOSAlert,
  SpecialNeedsFilter,
  UserSession,
} from "./types";

const LAST_LOC_KEY = "geoai_last_location_v2";
const ACTIVE_RES_KEY = "geoai_active_reservation_v1";
const MEMBERS_KEY = "geoai_members_v1";
const OFFLINE_CACHE_KEY = "geoai_offline_cache_v1";
const FALLBACK_LOC = { lat: 20.2706, lon: 85.8294, label: "Bhubaneswar — Cyclone Demo" };

function isNearBhubaneswarDemo(lat: number, lon: number): boolean {
  return Math.abs(lat - 20.2706) < 0.08 && Math.abs(lon - 85.8294) < 0.08;
}

const BOOTSTRAP_REC = (bhubaneswarBootstrap as any).rec;
const BOOTSTRAP_DISASTERS = ((bhubaneswarBootstrap as any).disasters || []) as DisasterEvent[];
const BOOTSTRAP_ROADS = ((bhubaneswarBootstrap as any).roads || []) as RoadCondition[];

interface OfflineSnapshot {
  cachedAt: string;
  shelters: ShelterSummary[];
  recommended: ShelterSummary | null;
  activeRoute: RouteResponse | null;
  disasters: DisasterEvent[];
  roads: RoadCondition[];
  hospitals: HospitalFacility[];
}

function saveOfflineSnapshot(snap: OfflineSnapshot) {
  try {
    localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(snap));
  } catch {
    // ignore quota errors
  }
}

function loadOfflineSnapshot(): OfflineSnapshot | null {
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    return raw ? (JSON.parse(raw) as OfflineSnapshot) : null;
  } catch {
    return null;
  }
}

function loadSavedMembers(): FamilyGroup {
  try {
    const raw = localStorage.getItem(MEMBERS_KEY);
    if (raw) return { adults: 1, children: 0, elderly: 0, disabilities: 0, needs_medical: false, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return { adults: 1, children: 0, elderly: 0, disabilities: 0, needs_medical: false };
}

function loadSavedLocation(): { lat: number; lon: number; label: string } {
  try {
    const raw = localStorage.getItem(LAST_LOC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.lat === "number" && typeof parsed.lon === "number") {
        return { lat: parsed.lat, lon: parsed.lon, label: parsed.label || "Last saved location" };
      }
    }
  } catch {
    // ignore storage errors
  }
  return FALLBACK_LOC;
}

function saveLocation(lat: number, lon: number, label: string) {
  try {
    localStorage.setItem(LAST_LOC_KEY, JSON.stringify({ lat, lon, label }));
  } catch {
    // ignore
  }
}

function loadSavedReservation(): Reservation | null {
  try {
    const raw = localStorage.getItem(ACTIVE_RES_KEY);
    return raw ? (JSON.parse(raw) as Reservation) : null;
  } catch {
    return null;
  }
}

function saveReservation(res: Reservation | null) {
  try {
    if (res && res.status !== "cancelled") {
      localStorage.setItem(ACTIVE_RES_KEY, JSON.stringify(res));
    } else {
      localStorage.removeItem(ACTIVE_RES_KEY);
    }
  } catch {
    // ignore
  }
}

export default function App() {
  const initialLoc = loadSavedLocation();
  const [view, setView] = useState<"map" | "admin">("map");
  const [sidebarTab, setSidebarTab] = useState<"shelters" | "hospitals" | "alerts" | "layers" | "emergency">("shelters");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSheetSnap, setMobileSheetSnap] = useState<"peek" | "half" | "full">("peek");
  const [mobileDragPx, setMobileDragPx] = useState<number | null>(null);
  const mobileDragRef = useRef<{ startY: number; startH: number; lastH: number; moved: boolean } | null>(null);
  const leftSidebarRef = useRef<HTMLElement | null>(null);
  const [mobileOverflowOpen, setMobileOverflowOpen] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [mobileHeatmapOpen, setMobileHeatmapOpen] = useState(false);
  const [demoSimActive, setDemoSimActive] = useState<boolean>(() => isNearBhubaneswarDemo(initialLoc.lat, initialLoc.lon));
  const [demoSimExpanded, setDemoSimExpanded] = useState(false);

  const [userLocation, setUserLocation] = useState({ lat: initialLoc.lat, lon: initialLoc.lon });
  const [locationLabel, setLocationLabel] = useState(initialLoc.label);
  const [pickLocationMode, setPickLocationMode] = useState(false);
  const [flyTo, setFlyTo] = useState<{ lat: number; lon: number; zoom?: number; seq: number } | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);
  const routeCacheRef = useRef<Map<string, RouteResponse>>(new Map());
  // Show the GIS radar discovery loading screen until initial nearby facilities finish loading
  const [initialLoadDone, setInitialLoadDone] = useState<boolean>(false);

  useEffect(() => {
    if (initialLoadDone) return;
    const timer = window.setTimeout(() => setInitialLoadDone(true), 8000);
    return () => window.clearTimeout(timer);
  }, [initialLoadDone]);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    { display_name: string; name: string; latitude: number; longitude: number }[]
  >([]);

  const startsInBbsr = isNearBhubaneswarDemo(initialLoc.lat, initialLoc.lon);
  const [shelters, setShelters] = useState<ShelterSummary[]>(() =>
    startsInBbsr ? ((BOOTSTRAP_REC?.shelters || []) as ShelterSummary[]) : []
  );
  const [recommended, setRecommended] = useState<ShelterSummary | null>(() =>
    startsInBbsr ? ((BOOTSTRAP_REC?.recommended_shelter || null) as ShelterSummary | null) : null
  );
  const [redistributionNote, setRedistributionNote] = useState<string | null>(() =>
    startsInBbsr ? (BOOTSTRAP_REC?.redistribution_note || null) : null
  );
  const [selectedShelterId, setSelectedShelterId] = useState<number | null>(() => {
    const isDesktop = typeof window !== "undefined" && window.innerWidth > 960;
    return isDesktop && startsInBbsr
      ? ((BOOTSTRAP_REC?.recommended_shelter?.shelter_id ?? null) as number | null)
      : null;
  });
  const [activeRoute, setActiveRoute] = useState<RouteResponse | null>(() =>
    startsInBbsr ? ((BOOTSTRAP_REC?.recommended_route || null) as RouteResponse | null) : null
  );
  const [selectedRouteIndex, setSelectedRouteIndex] = useState<number | null>(() =>
    startsInBbsr ? (BOOTSTRAP_REC?.recommended_route?.selected_route?.route_index ?? null) : null
  );
  const [showUnverified, setShowUnverified] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [showMoreTools, setShowMoreTools] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(() =>
    startsInBbsr ? (BOOTSTRAP_REC?.data_freshness?.evaluated_at || new Date().toISOString()) : null
  );
  const [isCachedRoute, setIsCachedRoute] = useState<boolean>(startsInBbsr);
  const [queuedActions, setQueuedActions] = useState<QueuedEmergencyAction[]>(loadOfflineQueue);
  const hospitalsFetchedRef = useRef<string | null>(null);
  const [isNavigating, setIsNavigating] = useState(false);
  const [navBearing, setNavBearing] = useState(0);
  const [navOverview, setNavOverview] = useState(false);
  const [navRoaming, setNavRoaming] = useState(false);
  const [navHeadingMode, setNavHeadingMode] = useState<"heading" | "north">("heading");
  const [navMapBearing, setNavMapBearing] = useState(0);
  const [navRotateDelta, setNavRotateDelta] = useState<{ delta: number; seq: number } | null>(null);
  const [resolvedStepRoads, setResolvedStepRoads] = useState<Record<number, string>>({});
  const [navRecenterSeq, setNavRecenterSeq] = useState(0);
  const [routeProfile, setRouteProfile] = useState<"driving" | "foot">("driving");

  // Active Disaster Scenario & Predicted Resource / Member Needs
  const [disasterScenario, setDisasterScenario] = useState<DisasterScenario>("auto");
  const [disasterNeeds, setDisasterNeeds] = useState<DisasterNeeds | null>(null);
  const [showNeedsPanel, setShowNeedsPanel] = useState(false);

  // Members Profile (persisted so recommendations & AI always keep member types in mind)
  const [showGroupPanel, setShowGroupPanel] = useState(false);
  const [familyGroup, setFamilyGroup] = useState<FamilyGroup>(loadSavedMembers);

  // Shelter Comparison Mode (explicit toggle — clean normal view until user clicks Compare)
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [showCompareModal, setShowCompareModal] = useState(false);

  // Dynamic Disaster Heatmap
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMode>("off");
  const [heatmapData, setHeatmapData] = useState<{
    features: any[];
    count: number;
    has_simulated_data: boolean;
  } | null>(null);

  const [activeReservation, setActiveReservation] = useState<Reservation | null>(loadSavedReservation);

  const [disasters, setDisasters] = useState<DisasterEvent[]>(() => (startsInBbsr ? BOOTSTRAP_DISASTERS : []));
  const [roads, setRoads] = useState<RoadCondition[]>(() => (startsInBbsr ? BOOTSTRAP_ROADS : []));
  const [hospitals, setHospitals] = useState<HospitalFacility[]>([]);
  const [regionProfile, setRegionProfile] = useState<RegionProfile | null>(null);
  const [feedStaleWarning, setFeedStaleWarning] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() => typeof navigator !== "undefined" && !navigator.onLine);
  const [offlineCachedAt, setOfflineCachedAt] = useState<string | null>(null);

  // Citizen Field Hazard Report state
  const [showHazardReport, setShowHazardReport] = useState(false);
  const [reportHazardType, setReportHazardType] = useState<
    "flooded_road" | "fallen_tree" | "landslide" | "fire_smoke" | "blocked_road"
  >("flooded_road");
  const [reportRoadName, setReportRoadName] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<string | null>(null);

  // Multilingual (12 Indian Languages), Neural Voice, Battery Saver & Legend state
  const [language, setLanguage] = useState<IndianLangCode>(() => {
    try {
      const saved = localStorage.getItem("geoai_lang_v1") as IndianLangCode | null;
      return saved || "en-IN";
    } catch {
      return "en-IN";
    }
  });
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [batterySaver, setBatterySaver] = useState(false);
  const [legendCollapsed, setLegendCollapsed] = useState(false);
  const [appInstalledFlag, setAppInstalledFlag] = useState<boolean>(() => {
    try {
      return localStorage.getItem("geoai_app_installed_v1") === "1";
    } catch {
      return false;
    }
  });
  const isStandaloneApp =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true);
  const isInstalledApp = isStandaloneApp;
  const showInstallButton = !isStandaloneApp && !appInstalledFlag;
  const [alwaysShowAppGuide, setAlwaysShowAppGuide] = useState<boolean>(() => {
    try {
      return localStorage.getItem("geoai_app_guide_always_v1") === "1";
    } catch {
      return false;
    }
  });
  const [showAppGuide, setShowAppGuide] = useState<boolean>(() => {
    if (!isStandaloneApp) return false;
    try {
      const always = localStorage.getItem("geoai_app_guide_always_v1") === "1";
      const seen = localStorage.getItem("geoai_app_guide_seen_v1") === "1";
      return always || !seen;
    } catch {
      return true;
    }
  });
  const t = getStrings(language);

  useEffect(() => {
    initVoiceEngine();
  }, []);

  function handleLanguageChange(next: IndianLangCode) {
    setLanguage(next);
    stopSpeaking();
    setIsSpeaking(false);
    try {
      localStorage.setItem("geoai_lang_v1", next);
    } catch {
      // ignore
    }
  }

  function handleSpeakRecommended() {
    if (isSpeaking) {
      stopSpeaking();
      setIsSpeaking(false);
      return;
    }
    const target = selectedShelter || recommended;
    let spoken: string;
    if (target) {
      const distKm = target.distance_m != null ? (target.distance_m / 1000).toFixed(1) : "nearby";
      const mins =
        activeRoute && activeRoute.shelter_id === target.shelter_id && activeRoute.selected_route
          ? Math.max(1, Math.round(activeRoute.selected_route.duration_s / 60))
          : Math.max(2, Math.round(((target.distance_m || 1500) / 1000) * 3));
      spoken = t.voiceSummaryTemplate(target.name, distKm, mins, target.operational_status);
    } else if (disasters.length > 0) {
      spoken = `There are ${disasters.length} active alerts near ${locationLabel}. Top alert: ${disasters[0].title}. Emergency helplines: 112, NDMA 1078, Ambulance 108.`;
    } else {
      spoken = `Emergency helplines for India: Dial 112 for National Emergency, 1078 for Disaster Management, and 108 for Ambulance.`;
    }
    setIsSpeaking(true);
    speakText(spoken, language, () => setIsSpeaking(false));
  }

  function handleClearLocalData() {
    if (
      !window.confirm(
        "Clear saved location, active shelter booking, members profile, and offline cache from this device?"
      )
    ) {
      return;
    }
    try {
      localStorage.removeItem(LAST_LOC_KEY);
      localStorage.removeItem(ACTIVE_RES_KEY);
      localStorage.removeItem(MEMBERS_KEY);
      localStorage.removeItem(OFFLINE_CACHE_KEY);
    } catch {
      // ignore
    }
    stopSpeaking();
    setIsSpeaking(false);
    setActiveReservation(null);
    setOfflineCachedAt(null);
    setRealtimeAlert("Privacy: Local GPS, cache, and member preferences cleared from this browser.");
  }

  const [layers, setLayers] = useState<MapLayerState>({
    shelters: true,
    floodExposure: false,
    disasterRisk: true,
    roadClosures: true,
    hospitals: true,
    evacuationRoutes: true,
  });

  const [wsConnected, setWsConnected] = useState(false);
  const [wsUnavailable, setWsUnavailable] = useState(false);
  const [wsVersion, setWsVersion] = useState(0);
  const [realtimeAlert, setRealtimeAlert] = useState<string | null>(null);

  // Auto-dismiss bottom-corner toast notifications after 4.5 seconds
  useEffect(() => {
    if (!realtimeAlert) return;
    const id = window.setTimeout(() => setRealtimeAlert(null), 4500);
    return () => window.clearTimeout(id);
  }, [realtimeAlert]);

  // Emergency Assistant state
  const [assistantInput, setAssistantInput] = useState("");
  const [assistantMessages, setAssistantMessages] = useState<
    {
      role: "user" | "assistant";
      text: string;
      meta?: string;
      actions?: AssistantAction[];
      followUps?: string[];
    }[]
  >([]);
  const [assistantLoading, setAssistantLoading] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // T1.2 SOS, T2.2 Accessibility, T2.4 Special Needs Filters
  const [sosAlerts, setSosAlerts] = useState<SOSAlert[]>([]);
  const [activeSos, setActiveSos] = useState<SOSAlert | null>(null);
  const [highContrast, setHighContrast] = useState(false);
  const [specialNeeds, setSpecialNeeds] = useState<SpecialNeedsFilter>({
    pet_friendly: false,
    baby_friendly: false,
    elderly_friendly: false,
  });

  // 5 Unique Resilience Features + Permanent Install App prompt state
  const [showMeshPanel, setShowMeshPanel] = useState(false);
  const [showReunification, setShowReunification] = useState(false);
  const [showCongestion, setShowCongestion] = useState(false);
  const [congestionGeoJSON, setCongestionGeoJSON] = useState<{
    type: "FeatureCollection";
    features: any[];
    summary?: string;
  } | null>(null);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [showOfflineInfo, setShowOfflineInfo] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const onInstalled = () => {
      setAppInstalledFlag(true);
      setDeferredInstallPrompt(null);
      try {
        localStorage.setItem("geoai_app_installed_v1", "1");
      } catch {
        // ignore
      }
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function handlePermanentInstallClick() {
    if (deferredInstallPrompt) {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        setAppInstalledFlag(true);
        try {
          localStorage.setItem("geoai_app_installed_v1", "1");
        } catch {
          // ignore
        }
      }
      setDeferredInstallPrompt(null);
      return;
    }
    setShowInstallHelp(true);
  }

  useEffect(() => {
    if (!showCongestion) {
      setCongestionGeoJSON(null);
      return;
    }
    let cancelled = false;
    api
      .congestionForecast(userLocation.lat, userLocation.lon, 20)
      .then((fc) => {
        if (!cancelled) setCongestionGeoJSON(fc);
      })
      .catch(() => {
        if (!cancelled) setCongestionGeoJSON(null);
      });
    return () => {
      cancelled = true;
    };
  }, [showCongestion, userLocation.lat, userLocation.lon, wsVersion]);

  const [session, setSession] = useState<UserSession | null>(null);

  // Keep selectedShelter always in sync with the latest `shelters` list
  const selectedShelter = selectedShelterId != null
    ? shelters.find((s) => s.shelter_id === selectedShelterId) ?? null
    : null;

  const manualLocationSetRef = useRef(false);

  const applyNewLocation = useCallback((lat: number, lon: number, label: string, keepNav = false, isManual = true) => {
    if (isManual) manualLocationSetRef.current = true;
    if (!keepNav) {
      setSelectedShelterId(null);
      setActiveRoute(null);
      setShelters([]);
      setHospitals([]);
      setRecommended(null);
      setIsNavigating(false);
      routeCacheRef.current.clear();
    }
    setPickLocationMode(false);
    setUserLocation({ lat, lon });
    setLocationLabel(label);
    saveLocation(lat, lon, label);
    if (!keepNav) {
      setFlyTo({ lat, lon, zoom: 12.6, seq: Date.now() });
    }
  }, []);

  const reqSeqRef = useRef(0);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const wsRefreshTimerRef = useRef<number | null>(null);
  const demoJustLoadedRef = useRef(false);
  const locCacheRef = useRef<
    Map<
      string,
      {
        ts: number;
        shelters: ShelterSummary[];
        recommended: ShelterSummary | null;
        route: RouteResponse | null;
        disasters: DisasterEvent[];
        roads: RoadCondition[];
        redistributionNote: string | null;
        disasterNeeds: any;
      }
    >
  >(new Map());

  const refreshData = useCallback(
    async (
      lat: number,
      lon: number,
      profile: "driving" | "foot" = routeProfile,
      preserveSelection = false,
      groupOverride?: FamilyGroup,
      disasterOverride?: DisasterScenario,
      specialOverride?: SpecialNeedsFilter
    ) => {
      const seq = ++reqSeqRef.current;
      refreshAbortRef.current?.abort();
      const ctrl = new AbortController();
      refreshAbortRef.current = ctrl;
      const grp = groupOverride ?? familyGroup;
      const dType = disasterOverride ?? disasterScenario;
      const sn = specialOverride ?? specialNeeds;
      const cacheKey = `${lat.toFixed(2)}:${lon.toFixed(2)}:${profile}:${dType}:${grp.adults}:${grp.children}:${grp.elderly}:${grp.disabilities}:${grp.needs_medical}:${sn.pet_friendly}:${sn.baby_friendly}:${sn.elderly_friendly}`;
      const hit = locCacheRef.current.get(cacheKey);
      if (hit && Date.now() - hit.ts < 120_000) {
        // Instant 0ms paint from in-memory location cache while refreshing silently in background
        setShelters(hit.shelters);
        setRecommended(hit.recommended);
        setRedistributionNote(hit.redistributionNote);
        setDisasterNeeds(hit.disasterNeeds);
        setDisasters(hit.disasters);
        setRoads(hit.roads);
        if (!preserveSelection && hit.route) {
          setActiveRoute(hit.route);
          setSelectedRouteIndex(hit.route.selected_route?.route_index ?? null);
        }
        setInitialLoadDone(true);
      }
      setLoadingData(true);
      const loadingWatchdog = window.setTimeout(() => {
        if (seq === reqSeqRef.current) {
          setLoadingData(false);
          setInitialLoadDone(true);
        }
      }, 10000);
      try {
        // Fire map alerts, road closures, and hospitals INDEPENDENTLY so they render immediately (<300ms)
        // without waiting for shelter scoring + OSRM routing!
        let latestDisasters = disasters;
        let latestRoads = roads;
        api
          .disasters(lat, lon, ctrl.signal)
          .then((dRes) => {
            if (seq === reqSeqRef.current) {
              const finalDis = dRes.length > 0 ? dRes : isNearBhubaneswarDemo(lat, lon) ? BOOTSTRAP_DISASTERS : dRes;
              latestDisasters = finalDis;
              setDisasters(finalDis);
              const existing = locCacheRef.current.get(cacheKey);
              if (existing) existing.disasters = finalDis;
            }
          })
          .catch(() => {});
        api
          .roads(lat, lon, ctrl.signal)
          .then((rRes) => {
            if (seq === reqSeqRef.current) {
              const finalRoads = rRes.length > 0 ? rRes : isNearBhubaneswarDemo(lat, lon) ? BOOTSTRAP_ROADS : rRes;
              latestRoads = finalRoads;
              setRoads(finalRoads);
              const existing = locCacheRef.current.get(cacheKey);
              if (existing) existing.roads = finalRoads;
            }
          })
          .catch(() => {});
        api
          .hospitals(lat, lon, ctrl.signal)
          .then((hRes) => {
            if (seq === reqSeqRef.current) {
              setHospitals(hRes.slice(0, 50));
              hospitalsFetchedRef.current = `${lat.toFixed(3)},${lon.toFixed(3)}`;
            }
          })
          .catch(() => {});
        const recRes = await api.recommendations(lat, lon, profile, 60, grp, dType, sn, ctrl.signal);
        const disRes = latestDisasters;
        const roadRes = latestRoads;
        const hospRes = hospitals;
        // Discard stale response if user already searched/moved to a newer location
        if (seq !== reqSeqRef.current) return;
        api.sosListPublicActive().then(setSosAlerts).catch(() => {});
        // Merge/deduplicate overlapping shelter records cleanly by normalized name + proximity (~150m)
        const uniqueShelters = recRes.shelters.filter((s, index, list) => {
          const norm = s.name.replace(/^\[DEMO\]\s*/i, "").trim().toLowerCase();
          return (
            list.findIndex((item) => {
              const inorm = item.name.replace(/^\[DEMO\]\s*/i, "").trim().toLowerCase();
              const closeCoords =
                Math.abs(item.latitude - s.latitude) < 0.0015 &&
                Math.abs(item.longitude - s.longitude) < 0.0015;
              return (inorm === norm && closeCoords) ||
                (item.name.trim().toLowerCase() === s.name.trim().toLowerCase() &&
                  item.latitude.toFixed(4) === s.latitude.toFixed(4) &&
                  item.longitude.toFixed(4) === s.longitude.toFixed(4));
            }) === index
          );
        });
        const nowIso = recRes.data_freshness.evaluated_at || new Date().toISOString();
        const hospList = hospRes.slice(0, 50);
        routeCacheRef.current.clear();
        if (recRes.recommended_shelter && recRes.recommended_route) {
          routeCacheRef.current.set(
            `${recRes.recommended_shelter.shelter_id}:${lat.toFixed(3)}:${lon.toFixed(3)}:${profile}`,
            recRes.recommended_route
          );
        }
        setShelters(uniqueShelters);
        setRecommended(recRes.recommended_shelter);
        setRedistributionNote(recRes.redistribution_note || null);
        setDisasterNeeds(recRes.disaster_needs || null);
        if (!preserveSelection) {
          setActiveRoute(recRes.recommended_route);
          setSelectedRouteIndex(recRes.recommended_route?.selected_route?.route_index ?? null);
          setIsCachedRoute(false);
          if (
            typeof window !== "undefined" &&
            window.innerWidth > 960 &&
            recRes.recommended_shelter
          ) {
            setSelectedShelterId(recRes.recommended_shelter.shelter_id);
          }
        }
        setLastUpdatedAt(nowIso);
        locCacheRef.current.set(cacheKey, {
          ts: Date.now(),
          shelters: uniqueShelters,
          recommended: recRes.recommended_shelter,
          route: recRes.recommended_route,
          disasters: disRes,
          roads: roadRes,
          redistributionNote: recRes.redistribution_note || null,
          disasterNeeds: recRes.disaster_needs || null,
        });
        if (!recRes.data_freshness.hazard_feeds_available) {
          setFeedStaleWarning("Hazard updates are unavailable right now.");
        } else if (recRes.data_freshness.latest_feed_age_minutes != null && recRes.data_freshness.latest_feed_age_minutes > 90) {
          const age = Math.round(recRes.data_freshness.latest_feed_age_minutes / 60);
          setFeedStaleWarning(`Hazard updates are ${age} hour${age === 1 ? "" : "s"} old.`);
        } else {
          setFeedStaleWarning(null);
        }
        setApiError(null);
        setIsOffline(false);
        setOfflineCachedAt(null);
        saveOfflineSnapshot({
          cachedAt: nowIso,
          shelters: uniqueShelters,
          recommended: recRes.recommended_shelter,
          activeRoute: preserveSelection ? activeRoute : recRes.recommended_route,
          disasters: disRes,
          roads: roadRes,
          hospitals: hospList,
        });
      } catch (err: any) {
        if (seq !== reqSeqRef.current || err?.name === "AbortError") return;
        console.error("Failed to load geospatial data:", err);
        const netDown = typeof navigator !== "undefined" && !navigator.onLine;
        const snap = loadOfflineSnapshot();
        if (snap && snap.shelters.length > 0 && netDown) {
          setShelters(snap.shelters);
          setRecommended(snap.recommended);
          if (!preserveSelection) setActiveRoute(snap.activeRoute);
          setDisasters(snap.disasters);
          setRoads(snap.roads);
          setHospitals(snap.hospitals);
          setIsOffline(true);
          setIsCachedRoute(true);
          setOfflineCachedAt(snap.cachedAt);
          setLastUpdatedAt(snap.cachedAt);
          setApiError(null);
        } else if (isNearBhubaneswarDemo(lat, lon) && BOOTSTRAP_REC?.shelters?.length) {
          setShelters((prev) => (prev.length > 0 ? prev : (BOOTSTRAP_REC.shelters as ShelterSummary[])));
          setRecommended((prev) => prev || (BOOTSTRAP_REC.recommended_shelter as ShelterSummary | null));
          setDisasters((prev) => (prev.length > 0 ? prev : BOOTSTRAP_DISASTERS));
          setRoads((prev) => (prev.length > 0 ? prev : BOOTSTRAP_ROADS));
          setIsCachedRoute(true);
          setIsOffline(netDown);
          setApiError(null);
        } else {
          setIsOffline(netDown);
          setApiError("We couldn't update emergency information right now. Please try again.");
        }
      } finally {
        window.clearTimeout(loadingWatchdog);
        if (seq === reqSeqRef.current) {
          setLoadingData(false);
          setInitialLoadDone(true);
        }
      }
    },
    [routeProfile, familyGroup, disasterScenario, specialNeeds]
  );

  // Fetch Dynamic Disaster Heatmap when mode or location changes
  useEffect(() => {
    if (heatmapMode === "off") {
      setHeatmapData(null);
      return;
    }
    let cancelled = false;
    api
      .heatmap(heatmapMode, userLocation.lat, userLocation.lon)
      .then((res) => {
        if (!cancelled) setHeatmapData(res);
      })
      .catch(() => {
        if (!cancelled) setHeatmapData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [heatmapMode, userLocation.lat, userLocation.lon, wsVersion]);

  // Sync saved reservation with server on load
  useEffect(() => {
    if (!activeReservation?.booking_code) return;
    api
      .getReservation(activeReservation.booking_code)
      .then((fresh: Reservation) => {
        if (fresh.status === "cancelled") {
          setActiveReservation(null);
          saveReservation(null);
        } else {
          setActiveReservation(fresh);
          saveReservation(fresh);
        }
      })
      .catch(() => {
        // Keep local copy if offline
      });
  }, []);

  // Safety fallback dismissal only if live network fetch stalls; normal dismissal happens when refreshData finishes
  useEffect(() => {
    if (initialLoadDone) return;
    const t = window.setTimeout(() => setInitialLoadDone(true), 12000);
    return () => window.clearTimeout(t);
  }, [initialLoadDone]);

  // Lazy-fetch hospitals & region forecast only when requested (keeps initial load fast & map calm)
  useEffect(() => {
    if (sidebarTab !== "hospitals" && !layers.hospitals) return;
    if (isOffline) return;
    const locKey = `${userLocation.lat.toFixed(3)},${userLocation.lon.toFixed(3)}`;
    if (hospitalsFetchedRef.current === locKey && hospitals.length > 0) return;
    hospitalsFetchedRef.current = locKey;
    api
      .hospitals(userLocation.lat, userLocation.lon)
      .then((res) => setHospitals(res.slice(0, 25)))
      .catch(() => {});
  }, [sidebarTab, layers.hospitals, userLocation.lat, userLocation.lon, isOffline, hospitals.length]);

  useEffect(() => {
    if (sidebarTab !== "alerts" || isOffline) return;
    api
      .regionProfile(userLocation.lat, userLocation.lon)
      .then(setRegionProfile)
      .catch(() => {});
  }, [sidebarTab, userLocation.lat, userLocation.lon, isOffline]);

  // Keep map uncluttered by hiding unverified and closed shelters behind explicit filters by default
  const unverifiedCount = useMemo(
    () => shelters.filter((s) => !s.is_recommended && s.verification_status === "unverified").length,
    [shelters]
  );
  const closedCount = useMemo(
    () =>
      shelters.filter(
        (s) =>
          !s.is_recommended &&
          (s.operational_status === "closed" || s.operational_status === "unsafe")
      ).length,
    [shelters]
  );
  const demoScenarioCount = useMemo(
    () => shelters.filter((s) => s.is_demo).length,
    [shelters]
  );
  // Automatically show real discovered OSM potential shelters when a city has < 5 verified/demo shelters;
  // in demo-dense cities like Bhubaneswar, keep unverified & closed records tucked behind Filters.
  const verifiedOrDemoCount = useMemo(
    () => shelters.filter((s) => s.verification_status !== "unverified" || s.is_demo).length,
    [shelters]
  );
  const autoShowPotential = verifiedOrDemoCount < 5;
  const visibleShelters = useMemo(
    () =>
      shelters.filter((s) => {
        if (s.is_recommended) return true;
        if (!showUnverified && !autoShowPotential && s.verification_status === "unverified") return false;
        if (!showClosed && (s.operational_status === "closed" || s.operational_status === "unsafe")) {
          return false;
        }
        return true;
      }),
    [shelters, showUnverified, showClosed, autoShowPotential]
  );

  // On-demand GPS detection with animated radar feedback + smooth map relocation
  const handleDetectGPS = useCallback(
    (silent = false) => {
      if (!navigator.geolocation) {
        if (!silent) setLocationLabel("Geolocation not supported by browser");
        return;
      }
      if (!silent) {
        setDetectingGps(true);
        setRealtimeAlert("Locating your GPS position…");
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setDetectingGps(false);
          if (silent && manualLocationSetRef.current) return;
          const lat = Number(pos.coords.latitude.toFixed(5));
          const lon = Number(pos.coords.longitude.toFixed(5));
          applyNewLocation(lat, lon, `Current GPS (±${Math.round(pos.coords.accuracy)} m)`, false, !silent);
          setFlyTo({ lat, lon, zoom: 13.6, seq: Date.now() });
          if (!silent) setRealtimeAlert(null);
        },
        () => {
          setDetectingGps(false);
          if (!silent) setRealtimeAlert("GPS unavailable — allow location permission or search a place.");
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    },
    [applyNewLocation]
  );

  // Track browser online/offline transitions + auto-flush queued emergency actions on reconnect
  const flushQueuedNow = useCallback(async () => {
    const { delivered, remaining } = await flushOfflineQueue();
    setQueuedActions(remaining);
    if (delivered > 0) {
      setRealtimeAlert(`Reconnected — ${delivered} queued emergency update(s) sent automatically.`);
      api.sosListPublicActive().then(setSosAlerts).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!isOffline && queuedActions.length > 0) {
      flushQueuedNow();
    }
  }, [isOffline, queuedActions.length, flushQueuedNow]);

  useEffect(() => {
    const onOffline = () => {
      setIsOffline(true);
      setIsCachedRoute(true);
      const snap = loadOfflineSnapshot();
      if (snap) {
        setOfflineCachedAt(snap.cachedAt);
        setLastUpdatedAt(snap.cachedAt);
      }
    };
    const onOnline = () => {
      setIsOffline(false);
      flushQueuedNow();
      refreshData(userLocation.lat, userLocation.lon, routeProfile, true);
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [userLocation.lat, userLocation.lon, routeProfile, refreshData, flushQueuedNow]);

  async function handleSubmitCitizenHazard(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      hazard_type: reportHazardType,
      latitude: userLocation.lat,
      longitude: userLocation.lon,
      road_name: reportRoadName.trim() || undefined,
    };
    if (isOffline || (typeof navigator !== "undefined" && !navigator.onLine)) {
      enqueueOfflineAction("road_report", `Road hazard: ${payload.road_name || payload.hazard_type}`, payload);
      setQueuedActions(loadOfflineQueue());
      setReportRoadName("");
      setShowHazardReport(false);
      setReportFeedback("Waiting to send — road hazard report saved locally until reconnected.");
      return;
    }
    setReportBusy(true);
    setReportFeedback(null);
    try {
      const res = await api.reportCitizenHazard(payload);
      setReportRoadName("");
      setShowHazardReport(false);
      setReportFeedback(`Reported: ${res.road_name} (Unverified citizen report — expires in 6h).`);
      setRealtimeAlert(`FIELD REPORT: ${res.road_name} marked ${res.accessibility_status}. Routes updated.`);
      refreshData(userLocation.lat, userLocation.lon, routeProfile, true);
    } catch {
      enqueueOfflineAction("road_report", `Road hazard: ${payload.road_name || payload.hazard_type}`, payload);
      setQueuedActions(loadOfflineQueue());
      setReportFeedback("Network unavailable — saved as 'Waiting to send' until reconnected.");
    } finally {
      setReportBusy(false);
    }
  }

  // Refetch shelters, hospitals, alerts, roads, and shortest route whenever location changes (outside live nav)
  const navRef = useRef(isNavigating);
  navRef.current = isNavigating;
  useEffect(() => {
    if (!navRef.current) {
      refreshData(userLocation.lat, userLocation.lon, routeProfile, false);
    }
  }, [userLocation.lat, userLocation.lon]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [assistantMessages, assistantLoading]);

  // Real-time WebSocket sync shared across Map AND Admin Dashboard
  const activeResRef = useRef(activeReservation);
  activeResRef.current = activeReservation;

  useEffect(() => {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const wsUrl = `${proto}://${window.location.host}/ws/updates`;
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let failedAttempts = 0;
    let everConnected = false;

    function connect() {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        everConnected = true;
        failedAttempts = 0;
        setWsConnected(true);
        setWsUnavailable(false);
      };
      ws.onclose = () => {
        setWsConnected(false);
        failedAttempts += 1;
        // On serverless deployments where WebSockets are unavailable, stop retrying after 2 failed attempts
        if (everConnected || failedAttempts < 2) {
          timer = window.setTimeout(connect, everConnected ? 4000 : 2000);
        } else {
          setWsUnavailable(true);
        }
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === "connected") return;

          setWsVersion((v) => v + 1);

          if (msg.type === "reservation_created") {
            setRealtimeAlert(
              `INCOMING: ${msg.payload.user_name} (+${msg.payload.party_size}) reserved space at ${msg.payload.shelter_name}.`
            );
          } else if (msg.type === "reservation_cancelled") {
            setRealtimeAlert(
              `CANCELLED: ${msg.payload.user_name} cancelled reservation at ${msg.payload.shelter_name}.`
            );
            if (activeResRef.current?.booking_code === msg.payload.booking_code) {
              setActiveReservation(null);
              saveReservation(null);
            }
          } else if (msg.type === "reservation_status_updated") {
            setRealtimeAlert(
              `RESERVATION ${String(msg.payload.status).toUpperCase()}: ${msg.payload.user_name} at ${msg.payload.shelter_name}.`
            );
            if (activeResRef.current?.booking_code === msg.payload.booking_code) {
              if (msg.payload.status === "cancelled") {
                setActiveReservation(null);
                saveReservation(null);
              } else {
                const updated = { ...activeResRef.current, status: msg.payload.status } as Reservation;
                setActiveReservation(updated);
                saveReservation(updated);
              }
            }
          } else if (msg.type === "shelter_updated" && msg.payload?.became_ineligible) {
            setRealtimeAlert(
              `ALERT: ${msg.payload.name} became INELIGIBLE (${(msg.payload.critical_flags || []).join("; ")}).`
            );
          } else if (msg.type === "disaster_event_created") {
            setRealtimeAlert(`NEW HAZARD: ${msg.payload.title} (${msg.payload.severity}). Scores updated.`);
          } else if (msg.type === "road_condition_updated") {
            setRealtimeAlert(
              `ROAD UPDATE: ${msg.payload.road_name || "Road"} marked ${msg.payload.accessibility_status}.`
            );
          } else if (msg.type === "sos_created") {
            setRealtimeAlert(`SOS ALERT #${msg.payload.id}: ${msg.payload.party_size} member(s) requesting help.`);
            api.sosListPublicActive().then(setSosAlerts).catch(() => {});
          } else if (msg.type === "sos_acknowledged") {
            setRealtimeAlert(`SOS #${msg.payload.id} acknowledged — help is being dispatched.`);
            setActiveSos((prev) => (prev && prev.id === msg.payload.id ? { ...prev, status: "acknowledged", acknowledged_by: msg.payload.acknowledged_by } : prev));
            api.sosListPublicActive().then(setSosAlerts).catch(() => {});
          } else if (msg.type === "sos_resolved") {
            setActiveSos((prev) => (prev && prev.id === msg.payload.id ? null : prev));
            api.sosListPublicActive().then(setSosAlerts).catch(() => {});
          } else if (msg.type === "scenario_loaded") {
            setRealtimeAlert(`DEMO SCENARIO LOADED: ${msg.payload.shelters} shelters, ${msg.payload.hazards} hazards, ${msg.payload.roads} road closures.`);
          } else if (msg.type === "reunification_matched") {
            setRealtimeAlert(`FAMILY LOCATED: ${msg.payload.missing_person_name} (Code ${msg.payload.reunification_code}) matched at ${msg.payload.shelter_name}!`);
          } else if (msg.type === "safety_broadcast_created") {
            setRealtimeAlert(`I'M SAFE BROADCAST: Delivered to ${msg.payload.recipients_count} emergency contact(s).`);
          } else if (msg.type === "mesh_message_created") {
            setRealtimeAlert(`MESH RELAY: New ${msg.payload.payload_type} packet synced from ${msg.payload.sender_device_id || "peer"}.`);
          }

          if (wsRefreshTimerRef.current) window.clearTimeout(wsRefreshTimerRef.current);
          wsRefreshTimerRef.current = window.setTimeout(() => {
            refreshData(userLocation.lat, userLocation.lon, routeProfile, true);
          }, 1200);
        } catch {
          // ignore malformed messages
        }
      };
    }

    connect();
    return () => {
      if (timer) window.clearTimeout(timer);
      if (wsRefreshTimerRef.current) window.clearTimeout(wsRefreshTimerRef.current);
      ws?.close();
    };
  }, [userLocation.lat, userLocation.lon, routeProfile, refreshData]);

  // Instant Type-Ahead Autocomplete Search (Google Maps style — triggers as soon as user types >=2 chars!)
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    const id = window.setTimeout(() => {
      api
        .geocode(q)
        .then((res) => {
          if (!cancelled) setSearchResults(res.slice(0, 6));
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [searchQuery]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setLocationLabel(q);
    try {
      const res = await api.geocode(q);
      if (res.length > 0) {
        selectSearchResult(res[0]);
      } else {
        setSearchResults([]);
        setLocationLabel(`No location found for "${q}"`);
      }
    } catch {
      setSearchResults([]);
    }
  }

  function openMobileTab(tab: "shelters" | "hospitals" | "alerts" | "layers" | "emergency") {
    if (mobileMenuOpen && sidebarTab === tab) {
      setMobileMenuOpen(false);
      setMobileSheetSnap("peek");
      return;
    }
    setSelectedShelterId(null);
    setShowCompareModal(false);
    setShowReunification(false);
    setShowMeshPanel(false);
    setShowHazardReport(false);
    setPickLocationMode(false);
    setSidebarTab(tab);
    setMobileSheetSnap("peek");
    setMobileMenuOpen(true);
  }

  function onMobileSheetPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    const vh = window.innerHeight || 700;
    const measuredH =
      leftSidebarRef.current?.getBoundingClientRect().height ||
      (mobileSheetSnap === "full" ? vh * 0.82 : mobileSheetSnap === "half" ? vh * 0.56 : vh * 0.36);
    mobileDragRef.current = { startY: e.clientY, startH: measuredH, lastH: measuredH, moved: false };
    setMobileDragPx(measuredH);
  }

  function onMobileSheetPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!mobileDragRef.current) return;
    const dy = mobileDragRef.current.startY - e.clientY;
    if (Math.abs(dy) > 5) mobileDragRef.current.moved = true;
    const vh = window.innerHeight || 700;
    const nextH = Math.max(70, Math.min(vh - 108, mobileDragRef.current.startH + dy));
    mobileDragRef.current.lastH = nextH;
    setMobileDragPx(nextH);
  }

  function onMobileSheetPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!mobileDragRef.current) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const { moved, lastH } = mobileDragRef.current;
    const vh = window.innerHeight || 700;
    mobileDragRef.current = null;
    setMobileDragPx(null);
    if (!moved) {
      setMobileSheetSnap((s) => (s === "peek" ? "full" : "peek"));
      return;
    }
    if (lastH < vh * 0.18) {
      setMobileMenuOpen(false);
      setMobileSheetSnap("peek");
    } else if (lastH > vh * 0.68) {
      setMobileSheetSnap("full");
    } else if (lastH > vh * 0.46) {
      setMobileSheetSnap("half");
    } else {
      setMobileSheetSnap("peek");
    }
  }

  async function handleSelectHospital(h: HospitalFacility, startNav = false) {
    setSelectedShelterId(null);
    setMobileMenuOpen(false);
    setShowCompareModal(false);
    setShowReunification(false);
    setShowMeshPanel(false);
    setShowHazardReport(false);
    try {
      const rt = await api.routeToHospital(h.facility_id, userLocation.lat, userLocation.lon, routeProfile);
      setActiveRoute(rt);
      setSelectedRouteIndex(rt.selected_route?.route_index ?? null);
      if (startNav && rt.selected_route) {
        setNavOverview(false);
        setIsNavigating(true);
      } else {
        setRealtimeAlert(`Hospital Route: ${h.name} (${(h.distance_m / 1000).toFixed(1)} km)`);
      }
    } catch {
      setFlyTo({ lat: h.latitude, lon: h.longitude, zoom: 14.0, seq: Date.now() });
    }
  }

  function handleStartBhubaneswarDemo() {
    setSearchQuery("");
    setSearchResults([]);
    setMobileMenuOpen(false);
    setMobileOverflowOpen(false);
    setDemoSimActive(true);
    setDemoSimExpanded(false);
    setSelectedShelterId(null);
    const cleanNeeds = { pet_friendly: false, baby_friendly: false, elderly_friendly: false };
    setSpecialNeeds(cleanNeeds);
    applyNewLocation(20.2706, 85.8294, "Bhubaneswar — Cyclone Demo Simulation", false, true);
    setRealtimeAlert("Demo Simulation ON — Bhubaneswar test data loaded (18 shelters, 4 hazard zones, 5 blocked roads).");
  }

  function handleStopDemoSimulation() {
    setDemoSimActive(false);
    setDemoSimExpanded(false);
    handleDetectGPS(false);
    setRealtimeAlert("Demo Simulation OFF — returning to your live GPS location.");
  }

  function handleClearSearchToGps() {
    setSearchQuery("");
    setSearchResults([]);
    setDemoSimActive(false);
    handleDetectGPS(false);
  }

  function selectSearchResult(item: { name: string; latitude: number; longitude: number }) {
    setSearchResults([]);
    setSearchQuery("");
    setMobileMenuOpen(false);
    setSelectedShelterId(null);
    const cleanNeeds = { pet_friendly: false, baby_friendly: false, elderly_friendly: false };
    setSpecialNeeds(cleanNeeds);
    applyNewLocation(item.latitude, item.longitude, item.name, false, true);
  }

  async function handleSelectShelter(sh: ShelterSummary) {
    setSelectedShelterId(sh.shelter_id);
    setMobileMenuOpen(false);
    setShowCompareModal(false);
    setShowReunification(false);
    setShowMeshPanel(false);
    setShowHazardReport(false);
    setPickLocationMode(false);
    const cacheKey = `${sh.shelter_id}:${userLocation.lat.toFixed(3)}:${userLocation.lon.toFixed(3)}:${routeProfile}`;
    const cached = routeCacheRef.current.get(cacheKey);
    if (cached) {
      setActiveRoute(cached);
      setSelectedRouteIndex(cached.selected_route?.route_index ?? null);
      return;
    }
    try {
      const rt = await api.routeToShelter(sh.shelter_id, userLocation.lat, userLocation.lon, routeProfile);
      routeCacheRef.current.set(cacheKey, rt);
      setActiveRoute(rt);
      setSelectedRouteIndex(rt.selected_route?.route_index ?? null);
    } catch {
      setRealtimeAlert(`We couldn't calculate a route to ${sh.name} right now. The shelter location is still shown.`);
      setFlyTo({ lat: sh.latitude, lon: sh.longitude, zoom: 13.0, seq: Date.now() });
    }
  }

  async function handleStartNavigation(sh: ShelterSummary, profileOverride?: "driving" | "foot") {
    const p = profileOverride ?? routeProfile;
    let rt = activeRoute;
    if (!rt || rt.shelter_id !== sh.shelter_id || profileOverride) {
      rt = await api.routeToShelter(sh.shelter_id, userLocation.lat, userLocation.lon, p);
      setActiveRoute(rt);
    }
    // If user picked a specific alternative route in Multi-Route Risk Comparison, navigate along it!
    if (rt && rt.selected_route && selectedRouteIndex != null && rt.selected_route.route_index !== selectedRouteIndex) {
      const all = [rt.selected_route, ...rt.alternatives];
      const chosen = all.find((c) => c.route_index === selectedRouteIndex);
      if (chosen) {
        rt = {
          ...rt,
          selected_route: { ...chosen, is_selected: true },
          alternatives: all.filter((c) => c.route_index !== chosen.route_index),
          route_status: chosen.route_status,
        };
        setActiveRoute(rt);
      }
    }
    setNavRoaming(false);
    setNavOverview(false);
    setResolvedStepRoads({});
    setIsNavigating(true);
    setSelectedShelterId(null); // Google Maps-style uncluttered live navigation canvas
    setMobileMenuOpen(false);
    setMobileOverflowOpen(false);
  }

  function toggleCompareShelter(shelterId: number, e: React.MouseEvent) {
    e.stopPropagation();
    setCompareIds((prev) => {
      if (prev.includes(shelterId)) return prev.filter((id) => id !== shelterId);
      if (prev.length >= 3) return [...prev.slice(1), shelterId];
      return [...prev, shelterId];
    });
  }

  // Lightweight serverless sync when WebSocket isn't connected (paused automatically in Battery Saver or Offline mode)
  useEffect(() => {
    if (wsConnected || batterySaver || isOffline) return;
    const syncIfVisible = () => {
      if (document.visibilityState === "visible" && !navRef.current && navigator.onLine) {
        setWsVersion((v) => v + 1);
        refreshData(userLocation.lat, userLocation.lon, routeProfile, true);
      }
    };
    const id = window.setInterval(syncIfVisible, 20000);
    window.addEventListener("focus", syncIfVisible);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", syncIfVisible);
    };
  }, [wsConnected, batterySaver, isOffline, userLocation.lat, userLocation.lon, routeProfile, refreshData]);

  // Guarantee Map always reflects every Admin change immediately upon returning from Admin to Map view
  const prevViewRef = useRef(view);
  useEffect(() => {
    const cameFromAdmin = prevViewRef.current !== "map" && view === "map";
    prevViewRef.current = view;
    if (cameFromAdmin && !navRef.current) {
      if (demoJustLoadedRef.current) {
        demoJustLoadedRef.current = false;
        refreshData(20.2706, 85.8294, routeProfile, false);
        return;
      }
      refreshData(userLocation.lat, userLocation.lon, routeProfile, true);
    }
  }, [view]);

  function updateFamilyGroup(patch: Partial<FamilyGroup>) {
    const next = { ...familyGroup, ...patch };
    setFamilyGroup(next);
    try {
      localStorage.setItem(MEMBERS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    refreshData(userLocation.lat, userLocation.lon, routeProfile, false, next, disasterScenario);
  }

  function updateDisasterScenario(next: DisasterScenario) {
    setDisasterScenario(next);
    if (next !== "auto") setShowNeedsPanel(true);
    refreshData(userLocation.lat, userLocation.lon, routeProfile, false, familyGroup, next);
  }

  function handleReservationCreated(res: Reservation) {
    setActiveReservation(res);
    saveReservation(res);
    refreshData(userLocation.lat, userLocation.lon, routeProfile, true);
  }

  async function handleCancelReservation(bookingCode: string) {
    try {
      await api.cancelReservation(bookingCode, "Cancelled by visitor", activeReservation?.cancellation_token || undefined);
      setActiveReservation(null);
      saveReservation(null);
      setRealtimeAlert(`Your reservation (${bookingCode}) has been cancelled and the space released.`);
      refreshData(userLocation.lat, userLocation.lon, routeProfile, true);
    } catch (err: any) {
      setRealtimeAlert("We couldn't cancel the reservation right now. Please try again.");
    }
  }

  async function sendAssistantQuery(q: string) {
    const trimmed = q.trim();
    if (!trimmed || assistantLoading) return;
    setAssistantMessages((prev) => [...prev, { role: "user", text: trimmed }]);
    setAssistantInput("");
    setAssistantLoading(true);
    try {
      const res = await api.assistant({
        message: trimmed,
        latitude: userLocation.lat,
        longitude: userLocation.lon,
        selected_shelter_id: selectedShelter?.shelter_id,
        disaster_type: disasterScenario,
        language,
        ...familyGroup,
      });
      setAssistantMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: res.answer,
          meta: "Guidance based on the information currently available",
          actions: res.suggested_actions || [],
          followUps: res.follow_up_prompts || [],
        },
      ]);
    } catch (err: any) {
      setAssistantMessages((prev) => [
        ...prev,
        { role: "assistant", text: "The assistant is unavailable right now. Try a quick action above or call emergency services." },
      ]);
    } finally {
      setAssistantLoading(false);
    }
  }

  function handleAskAssistant(e: React.FormEvent) {
    e.preventDefault();
    sendAssistantQuery(assistantInput);
  }

  if (view === "admin") {
    return (
      <Suspense fallback={<div style={{ padding: 24, fontFamily: "system-ui" }}>Loading operations console…</div>}>
        <AdminDashboard
          shelters={shelters}
          session={session}
          wsVersion={wsVersion}
          wsConnected={wsConnected}
          wsBanner={realtimeAlert}
          language={language}
          highContrast={highContrast}
          onLanguageChange={handleLanguageChange}
          onLogin={setSession}
          onLogout={() => setSession(null)}
          onDataChanged={() => refreshData(userLocation.lat, userLocation.lon, routeProfile, false)}
          onDemoScenarioLoaded={() => {
            demoJustLoadedRef.current = true;
            const cleanNeeds = { pet_friendly: false, baby_friendly: false, elderly_friendly: false };
            setSpecialNeeds(cleanNeeds);
            setRealtimeAlert("18 shelters in the loaded demo scenario (4 hazard zones, 5 road closures).");
            applyNewLocation(20.2706, 85.8294, "Bhubaneswar — Cyclone Demo");
            setView("map");
            refreshData(20.2706, 85.8294, routeProfile, false, familyGroup, disasterScenario, cleanNeeds);
          }}
          onBackToMap={() => setView("map")}
        />
      </Suspense>
    );
  }

  const activeDir = INDIAN_LANGUAGES.find((l) => l.code === language)?.dir || "ltr";

  return (
    <div className={`app-shell ${highContrast ? "high-contrast" : ""}`} dir={activeDir}>
      {/* Initial GIS Radar Discovery Splash Screen */}
      <InitialLoadingScreen
        ready={initialLoadDone}
        lat={userLocation.lat}
        lon={userLocation.lon}
        locationLabel={locationLabel}
      />

      {/* LEFT SIDEBAR (auto-hidden during Google Maps-style full-screen navigation) */}
      {!isNavigating && <aside
        ref={leftSidebarRef}
        className={`left-sidebar ${mobileMenuOpen ? `mobile-open mobile-sheet-${mobileSheetSnap}` : ""} ${mobileDragPx != null ? "is-dragging" : ""}`}
        style={mobileDragPx != null ? { height: `${mobileDragPx}px` } : undefined}
      >
        {/* Mobile-Only Google Maps Hold-and-Drag Sheet Handle (hidden on desktop) */}
        <div
          className="mobile-sheet-handle"
          onPointerDown={onMobileSheetPointerDown}
          onPointerMove={onMobileSheetPointerMove}
          onPointerUp={onMobileSheetPointerUp}
          onPointerCancel={onMobileSheetPointerUp}
          role="slider"
          aria-label="Drag or tap to resize sheet"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={mobileSheetSnap === "full" ? 100 : mobileSheetSnap === "half" ? 58 : 36}
          tabIndex={0}
        >
          <span className="mobile-sheet-pill" />
        </div>
        <PWAInstallPrompt onInstalled={() => setAppInstalledFlag(true)} />
        <div className="brand-bar">
          <div className="brand-title">
            <Compass size={17} color="#1d4ed8" />
            <span>GeoAI Shelter</span>
            {wsConnected && <span className="ws-dot live" title="Synced" />}
          </div>
          <div style={{ display: "flex", gap: 4, alignItems: "center", flexShrink: 0 }}>
            {showInstallButton && (
              <div className="attached-pill-group">
                <button
                  className="btn btn-sm attached-main-btn"
                  onClick={handlePermanentInstallClick}
                  title="Install Offline Emergency App"
                >
                  <Download size={12} /> App
                </button>
                <FeatureInfoTip
                  attached
                  title="Offline Emergency App"
                  body="Installs directly on your phone or PC for when networks fail:"
                  bullets={[
                    "Works offline with cached maps & shelters",
                    "Unlocks Battery Saver & Nearby Device Share",
                    "Queues SOS & 'I'm Safe' until signal returns",
                  ]}
                  ariaLabel="What does the offline app do?"
                />
              </div>
            )}
            {isStandaloneApp && (
              <button
                className="btn btn-sm"
                onClick={() => setShowAppGuide(true)}
                title="Offline & Emergency Mode Guide"
              >
                <HelpCircle size={12} /> Guide
              </button>
            )}
            {isInstalledApp && (
              <button
                className={`btn btn-sm ${batterySaver ? "btn-primary" : ""}`}
                onClick={() => setBatterySaver((v) => !v)}
                title={t.batterySaver}
              >
                <BatteryCharging size={12} />
              </button>
            )}
            <button
              className="btn btn-sm"
              onClick={() => setShowReunification(true)}
              title="Household Members & Family Check-In"
            >
              <Users size={12} /> {familyGroup.adults + familyGroup.children + familyGroup.elderly + familyGroup.disabilities}
            </button>
            <button
              className={`btn btn-sm ${showMoreTools ? "btn-primary" : ""}`}
              onClick={() => setShowMoreTools((v) => !v)}
              title="Language, contrast, voice & privacy tools"
              aria-expanded={showMoreTools}
            >
              <Globe size={12} /> Tools
            </button>
            <button className="btn btn-sm" onClick={() => setView("admin")} title="Administrator Dashboard">
              <Shield size={12} /> {t.adminConsole}
            </button>
          </div>
        </div>

        {/* Collapsible Language (12 Indian Languages), Voice Guidance & Privacy Strip */}
        {showMoreTools && (
          <div
            style={{
              padding: "6px 12px",
              borderBottom: "1px solid var(--border-light)",
              background: "var(--bg-subtle)",
              display: "flex",
              alignItems: "center",
              gap: 5,
              flexWrap: "wrap",
            }}
          >
          <Globe size={12} color="var(--text-muted)" />
          <select
            className="text-input"
            aria-label="Language"
            style={{ width: "auto", padding: "2px 6px", fontSize: 11, height: 24, flex: 1, minWidth: 110 }}
            value={language}
            onChange={(e) => handleLanguageChange(e.target.value as IndianLangCode)}
          >
            {INDIAN_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.nativeName} ({l.englishName})
              </option>
            ))}
          </select>
          <button
            className={`btn btn-sm ${isSpeaking ? "btn-primary" : ""}`}
            style={{ height: 24, padding: "0 7px", fontSize: 11 }}
            onClick={handleSpeakRecommended}
            title="Speak shelter evacuation guidance or emergency helplines"
          >
            {isSpeaking ? <VolumeX size={11} /> : <Volume2 size={11} />}{" "}
            {isSpeaking ? t.stopVoice : t.speakGuidance}
          </button>
          {isInstalledApp && (
            <button
              className="btn btn-sm"
              style={{ height: 24, padding: "0 6px", fontSize: 11 }}
              onClick={() => setShowMeshPanel(true)}
              title="Nearby Device Share (No Internet Needed)"
            >
              Nearby
            </button>
          )}
          <AccessibilityToggle highContrast={highContrast} onToggle={() => setHighContrast((v) => !v)} />
          <button
            className="btn btn-sm"
            style={{ height: 24, padding: "0 6px", fontSize: 11 }}
            onClick={handleClearLocalData}
            title={`${t.privacyGps} — ${t.clearData}`}
          >
            <Lock size={10} /> <Trash2 size={10} />
          </button>
        </div>
        )}

        {/* 1-Tap Evacuate Now CTA — ONLY shown during genuine evacuation-grade emergencies or simulated emergency demos (never for routine fog/cold/weather advisories) */}
        {recommended &&
          disasters.some((d) => {
            const dtype = (d.disaster_type || "").toLowerCase();
            const isEvacHazard =
              dtype === "evacuation_order" ||
              dtype === "cyclone" ||
              dtype === "flood" ||
              dtype === "earthquake" ||
              dtype === "fire" ||
              dtype === "wildfire" ||
              dtype === "urban_fire" ||
              dtype === "landslide" ||
              dtype === "tsunami" ||
              dtype === "storm_surge";
            const isEmergencySeverity =
              d.severity === "extreme" || d.severity === "severe" || dtype === "evacuation_order";
            return isEvacHazard && isEmergencySeverity;
          }) && (
          <div style={{ padding: "7px 12px", borderBottom: "1px solid var(--border-light)", background: "#eff6ff" }}>
            <button
              className="btn btn-primary"
              style={{ width: "100%", justifyContent: "space-between", fontSize: 12, padding: "7px 10px" }}
              onClick={() => handleStartNavigation(recommended)}
            >
              <span style={{ display: "flex", alignItems: "center", gap: 6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                <Navigation size={13} /> {t.evacuateNow}: {recommended.name.replace(/^\[DEMO\]\s*/i, "")}
              </span>
              <span className="mono" style={{ fontSize: 11, flexShrink: 0, marginLeft: 6 }}>
                {recommended.distance_m != null ? `${(recommended.distance_m / 1000).toFixed(1)} km` : ""}
              </span>
            </button>
          </div>
        )}

        {/* Location Search (live suggestions while typing + clear button; map moves only on click) */}
        <div className="search-block">
          <form onSubmit={handleSearch} className="search-row">
            <input
              className="text-input"
              aria-label="Search location"
              placeholder={isOffline ? "Search unavailable offline" : t.searchPlaceholder}
              value={searchQuery}
              disabled={isOffline}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {(searchQuery.length > 0 || !locationLabel.startsWith("Current GPS")) && !isOffline && (
              <button
                className="btn btn-sm"
                type="button"
                onClick={handleClearSearchToGps}
                aria-label="Clear searched location and return to GPS"
                title="Clear searched location & return to My GPS"
              >
                <X size={13} />
              </button>
            )}
            <button
              className="btn btn-primary"
              type="submit"
              disabled={isOffline}
              aria-label="Search location"
              title={isOffline ? "Search unavailable offline" : "Search location"}
            >
              <Search size={14} />
            </button>
          </form>
          <div className="location-meta" style={{ justifyContent: "space-between", gap: 6 }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {pickLocationMode
                ? "Click on map to set location…"
                : loadingData
                  ? "Loading nearby facilities…"
                  : apiError && shelters.length === 0
                    ? "Nearby facilities unavailable"
                    : initialLoadDone && shelters.length === 0
                      ? "No additional facilities found"
                      : locationLabel}
            </span>
            {!locationLabel.startsWith("Current GPS") && (
              <button
                type="button"
                onClick={handleClearSearchToGps}
                title="Clear searched place and return to my GPS location"
                style={{
                  border: "none",
                  background: "transparent",
                  color: "#1d4ed8",
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                  flexShrink: 0,
                  padding: 0,
                }}
              >
                <Crosshair size={11} /> My GPS
              </button>
            )}
          </div>
          {searchResults.length > 0 && (
            <div className="search-results">
              {searchResults.map((r, i) => (
                <button key={i} className="search-result-item" onClick={() => selectSearchResult(r)}>
                  <div style={{ fontWeight: 500 }}>{r.name}</div>
                  <div style={{ fontSize: 11, color: "var(--text-subtle)" }}>{r.display_name}</div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Active Reservation Pass Strip */}
        {activeReservation && activeReservation.status !== "cancelled" && (
          <div
            style={{
              padding: "9px 12px",
              background: "var(--green-bg)",
              borderBottom: "1px solid #86efac",
              color: "#14532d",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 700 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <CheckCircle2 size={12} /> PRE-REGISTERED (
                {activeReservation.status === "coming" ? "EN ROUTE" : activeReservation.status.toUpperCase()})
              </span>
              <span className="mono">{activeReservation.booking_code}</span>
            </div>
            <div style={{ fontWeight: 600, fontSize: 12.5, marginTop: 2 }}>{activeReservation.shelter_name}</div>
            <div style={{ fontSize: 11, marginTop: 2 }}>
              Desk: <span className="mono">{activeReservation.shelter_contact_phone || "112 / 1078"}</span> ·{" "}
              {activeReservation.party_size} member{activeReservation.party_size > 1 ? "s" : ""}
            </div>
            <div style={{ display: "flex", gap: 5, marginTop: 6 }}>
              <button
                className="btn btn-primary btn-sm"
                style={{ flex: 1 }}
                onClick={() => {
                  const found = shelters.find((s) => s.shelter_id === activeReservation.shelter_id);
                  if (found) {
                    handleStartNavigation(found);
                  } else {
                    api
                      .routeToShelter(
                        activeReservation.shelter_id,
                        userLocation.lat,
                        userLocation.lon,
                        routeProfile
                      )
                      .then((rt) => {
                        setActiveRoute(rt);
                        setIsNavigating(true);
                      });
                  }
                }}
              >
                <Navigation size={12} /> Navigate
              </button>
              <a
                className="btn btn-sm"
                href={`tel:${(activeReservation.shelter_contact_phone || "112").split("/")[0].replace(/[^+\d]/g, "") || "112"}`}
                style={{ textDecoration: "none" }}
                title="Call Shelter Directly"
              >
                <Phone size={12} /> Call
              </a>
              {activeReservation.status === "coming" && (
                <button
                  className="btn btn-danger btn-sm"
                  onClick={() => handleCancelReservation(activeReservation.booking_code)}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}

        {/* Compact Recommended Shelter Card — Essential Facts Only (full details open in right panel) */}
        {recommended && (() => {
          const recRoute =
            activeRoute && activeRoute.shelter_id === recommended.shelter_id
              ? activeRoute.selected_route
              : null;
          return (
            <div className="rec-strip" onClick={() => handleSelectShelter(recommended)}>
              <div className="rec-label">
                <span>
                  {recommended.verification_status === "unverified"
                    ? "★ Potential Shelter (OSM — Unverified)"
                    : "★ Top Recommended"}
                </span>
                <span className="mono">Safety score {recommended.score?.suitability_score.toFixed(0)}/100</span>
              </div>
              <div className="rec-name">{recommended.name}</div>
              <div className="rec-sub">
                {recommended.distance_m != null ? `${(recommended.distance_m / 1000).toFixed(1)} km from location` : ""}
                {recRoute
                  ? ` · ${(recRoute.distance_m / 1000).toFixed(1)} km road (${Math.max(1, Math.round(recRoute.duration_s / 60))} min)`
                  : ""}
                {recommended.group_fit?.remaining_capacity != null
                  ? ` · ${recommended.group_fit.remaining_capacity} free`
                  : ""}
              </div>
              {isOffline && (
                <div style={{ marginTop: 4, fontSize: 10.5, color: "#92400e", fontWeight: 600 }}>
                  Offline data may be outdated{recRoute ? " · Route from saved data" : ""}
                </div>
              )}
            </div>
          );
        })()}

        {/* Sidebar Navigation Tabs */}
        <div className="tab-bar">
          <button
            className={`tab-btn ${sidebarTab === "shelters" ? "active" : ""}`}
            onClick={() => setSidebarTab("shelters")}
          >
            <List size={12} /> {t.shelters}
          </button>
          <button
            className={`tab-btn ${sidebarTab === "hospitals" ? "active" : ""}`}
            onClick={() => {
              setSidebarTab("hospitals");
              setLayers((l) => (l.hospitals ? l : { ...l, hospitals: true }));
            }}
          >
            <span style={{ fontWeight: 800, color: "#dc2626", fontSize: 11 }}>H</span> {t.hospitalsLabel} ({hospitals.length})
          </button>
          <button
            className={`tab-btn ${sidebarTab === "alerts" ? "active" : ""}`}
            onClick={() => setSidebarTab("alerts")}
          >
            <AlertTriangle size={12} /> {t.alerts} ({disasters.length})
          </button>
          <button
            className={`tab-btn ${sidebarTab === "layers" ? "active" : ""}`}
            onClick={() => setSidebarTab("layers")}
          >
            <Layers size={12} /> {t.layers}
          </button>
          <button
            className={`tab-btn ${sidebarTab === "emergency" ? "active" : ""}`}
            onClick={() => setSidebarTab("emergency")}
          >
            <MessageSquare size={12} /> {t.assistant}
          </button>
        </div>

        {/* Sidebar Body */}
        <div className="sidebar-body">
          {sidebarTab === "shelters" && (
            <div>
              {/* Clean, Uncongested Single-Row Action Bar (Members · Filters · Compare) */}
              <div
                style={{
                  padding: "9px 12px",
                  borderBottom: "1px solid var(--border-light)",
                  background: "var(--bg-subtle)",
                }}
              >
                <div style={{ display: "grid", gridTemplateColumns: compareMode ? "1fr 1fr" : "1fr 1fr 1fr", gap: 6 }}>
                  {!compareMode && (
                    <>
                      <button
                        className={`btn btn-sm ${showGroupPanel ? "btn-primary" : ""}`}
                        style={{ justifyContent: "center" }}
                        onClick={() => {
                          setShowGroupPanel((v) => !v);
                          setShowFilterPanel(false);
                        }}
                      >
                        <Users size={12} /> Members (
                        {familyGroup.adults + familyGroup.children + familyGroup.elderly + familyGroup.disabilities})
                      </button>
                      <button
                        className={`btn btn-sm ${showFilterPanel || specialNeeds.pet_friendly || specialNeeds.baby_friendly || specialNeeds.elderly_friendly || disasterScenario !== "auto" ? "btn-primary" : ""}`}
                        style={{ justifyContent: "center" }}
                        onClick={() => {
                          setShowFilterPanel((v) => !v);
                          setShowGroupPanel(false);
                        }}
                        aria-expanded={showFilterPanel}
                      >
                        <Layers size={12} /> Filters
                        {(Number(specialNeeds.pet_friendly) + Number(specialNeeds.baby_friendly) + Number(specialNeeds.elderly_friendly) + (disasterScenario !== "auto" ? 1 : 0)) > 0
                          ? ` (${Number(specialNeeds.pet_friendly) + Number(specialNeeds.baby_friendly) + Number(specialNeeds.elderly_friendly) + (disasterScenario !== "auto" ? 1 : 0)})`
                          : ""}
                      </button>
                      <div className="attached-pill-group" style={{ justifyContent: "center" }}>
                        <button
                          className="btn btn-sm attached-main-btn"
                          style={{ flex: 1, justifyContent: "center" }}
                          onClick={() => {
                            setCompareMode(true);
                            setCompareIds([]);
                            setShowFilterPanel(false);
                            setShowGroupPanel(false);
                          }}
                          title="Compare 2–3 shelters side by side"
                        >
                          <Scale size={12} /> Compare
                        </button>
                        <FeatureInfoTip
                          attached
                          align="right"
                          title="Compare Shelters"
                          body="Select 2 or 3 shelters from the list to compare distance, free space, medical/food supplies, and wheelchair access side by side."
                        />
                      </div>
                    </>
                  )}
                  {compareMode && (
                    <>
                      <button
                        className={`btn btn-sm ${compareIds.length >= 2 ? "btn-primary" : ""}`}
                        style={{ justifyContent: "center" }}
                        disabled={compareIds.length < 2}
                        onClick={() => setShowCompareModal(true)}
                      >
                        <Scale size={12} /> Compare ({compareIds.length}/3)
                      </button>
                      <button
                        className="btn btn-sm"
                        style={{ justifyContent: "center" }}
                        onClick={() => {
                          setCompareMode(false);
                          setCompareIds([]);
                        }}
                      >
                        Done
                      </button>
                    </>
                  )}
                </div>

                {/* Tidy Collapsible Filters Drawer (Needs · Disaster Type · Map Visibility) */}
                {showFilterPanel && (
                  <div style={{ marginTop: 9, paddingTop: 8, borderTop: "1px solid var(--border-light)", display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-muted)", marginRight: 2 }}>{t.needsLabel}</span>
                      {(
                        [
                          ["pet_friendly", t.petFriendly],
                          ["baby_friendly", t.babyFriendly],
                          ["elderly_friendly", t.elderlyFriendly],
                        ] as [keyof SpecialNeedsFilter, string][]
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          className={`btn btn-sm ${specialNeeds[k] ? "btn-primary" : ""}`}
                          style={{ height: 24, padding: "0 8px", fontSize: 11 }}
                          onClick={() => {
                            const next = { ...specialNeeds, [k]: !specialNeeds[k] };
                            setSpecialNeeds(next);
                            refreshData(userLocation.lat, userLocation.lon, routeProfile, false, familyGroup, disasterScenario, next);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      <label style={{ fontSize: 11, fontWeight: 600, color: "var(--text-muted)" }} htmlFor="scenario-select">
                        Hazard:
                      </label>
                      <select
                        id="scenario-select"
                        className="text-input"
                        style={{ flex: 1, minWidth: 110, padding: "4px 6px", fontSize: 12 }}
                        value={disasterScenario}
                        onChange={(e) => updateDisasterScenario(e.target.value as DisasterScenario)}
                      >
                        <option value="auto">Auto Risk</option>
                        <option value="flood">Flood</option>
                        <option value="fire">Urban Fire</option>
                        <option value="cyclone">Cyclone</option>
                        <option value="earthquake">Earthquake</option>
                        <option value="landslide">Landslide</option>
                        <option value="fog">Dense Fog</option>
                      </select>
                      {!autoShowPotential && unverifiedCount > 0 && (
                        <button
                          type="button"
                          className={`btn btn-sm ${showUnverified ? "btn-primary" : ""}`}
                          style={{ height: 26, fontSize: 11 }}
                          onClick={() => setShowUnverified((v) => !v)}
                        >
                          {showUnverified ? "Hide Unverified" : `+ Unverified (${unverifiedCount})`}
                        </button>
                      )}
                      {closedCount > 0 && (
                        <button
                          type="button"
                          className={`btn btn-sm ${showClosed ? "btn-primary" : ""}`}
                          style={{ height: 26, fontSize: 11 }}
                          onClick={() => setShowClosed((v) => !v)}
                        >
                          {showClosed ? "Hide Closed" : `+ Closed (${closedCount})`}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {disasterNeeds && (disasterScenario !== "auto" || showNeedsPanel) && (
                  <div style={{ marginTop: 7, padding: "6px 8px", background: "#ffffff", border: "1px solid var(--border-light)", borderRadius: 3, fontSize: 11.5 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600 }}>
                      <span>{disasterNeeds.disaster_label} Resources</span>
                      <button
                        style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: 11, color: "var(--accent)" }}
                        onClick={() => setShowNeedsPanel((v) => !v)}
                      >
                        {showNeedsPanel ? "Hide" : "Show"}
                      </button>
                    </div>
                    {showNeedsPanel && (
                      <div style={{ marginTop: 4, color: "var(--text-muted)" }}>
                        {disasterNeeds.required_resources.slice(0, 3).map((r, i) => (
                          <div key={i}>• {r}</div>
                        ))}
                        {disasterNeeds.member_needs.map((m, i) => (
                          <div key={`m-${i}`} style={{ color: "var(--text)", marginTop: 2 }}>• {m}</div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {showGroupPanel && (
                  <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                      <label>
                        Adults
                        <input
                          className="text-input"
                          type="number"
                          min={1}
                          max={20}
                          value={familyGroup.adults}
                          onChange={(e) => updateFamilyGroup({ adults: Math.max(1, Number(e.target.value) || 1) })}
                        />
                      </label>
                      <label>
                        Children
                        <input
                          className="text-input"
                          type="number"
                          min={0}
                          max={20}
                          value={familyGroup.children}
                          onChange={(e) => updateFamilyGroup({ children: Math.max(0, Number(e.target.value) || 0) })}
                        />
                      </label>
                      <label>
                        Elderly
                        <input
                          className="text-input"
                          type="number"
                          min={0}
                          max={20}
                          value={familyGroup.elderly}
                          onChange={(e) => updateFamilyGroup({ elderly: Math.max(0, Number(e.target.value) || 0) })}
                        />
                      </label>
                      <label>
                        Disabilities
                        <input
                          className="text-input"
                          type="number"
                          min={0}
                          max={20}
                          value={familyGroup.disabilities}
                          onChange={(e) =>
                            updateFamilyGroup({ disabilities: Math.max(0, Number(e.target.value) || 0) })
                          }
                        />
                      </label>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={familyGroup.needs_medical}
                        onChange={(e) => updateFamilyGroup({ needs_medical: e.target.checked })}
                      />
                      Requires on-site medical facilities
                    </label>
                  </div>
                )}
              </div>

              {loadingData && shelters.length === 0 && (
                <div style={{ padding: 12, color: "var(--text-muted)" }}>
                  Discovering real nearby facilities and calculating scores…
                </div>
              )}
              {!loadingData && shelters.length === 0 && !apiError && (
                <div style={{ padding: 12, color: "var(--text-muted)" }}>
                  No shelter records were found in this area yet. Existing demonstration shelters will appear when available.
                </div>
              )}
              {compareMode && (
                <div className="notice-box notice-blue" style={{ margin: "6px 10px", fontSize: 11.5 }}>
                  Select 2–3 shelters below to compare side-by-side, or click <strong>Back</strong> to return to normal view.
                </div>
              )}
              {shelters.length > 0 && (
                <div className="shelter-count-bar">
                  <strong>{visibleShelters.length} shelters currently visible in this map area</strong>
                  {demoScenarioCount > 0 && ` · ${demoScenarioCount} in loaded demo scenario`}
                  {lastUpdatedAt && ` · Last updated ${new Date(lastUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
                </div>
              )}
              {visibleShelters.map((sh) => {
                const dotCls = sh.is_recommended ? "dot-rec" : `dot-${sh.score?.marker_color ?? "grey"}`;
                const isCompared = compareIds.includes(sh.shelter_id);
                const fits = sh.group_fit ? sh.group_fit.fits_group : true;
                return (
                  <div
                    key={sh.shelter_id}
                    className={`shelter-row ${
                      compareMode
                        ? isCompared
                          ? "selected"
                          : ""
                        : selectedShelter?.shelter_id === sh.shelter_id
                          ? "selected"
                          : ""
                    }`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Open ${sh.name}`}
                    onClick={(e) => (compareMode ? toggleCompareShelter(sh.shelter_id, e) : handleSelectShelter(sh))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        if (compareMode) toggleCompareShelter(sh.shelter_id, e as any);
                        else handleSelectShelter(sh);
                      }
                    }}
                  >
                    <span className={`status-dot ${dotCls}`} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 12.5, display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                        <span>{sh.name}</span>
                        {sh.occupancy_trend === "filling_fast" && (
                          <span className="badge badge-orange">Filling Fast</span>
                        )}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                        {sh.distance_m != null ? `${(sh.distance_m / 1000).toFixed(1)} km from location` : ""} ·{" "}
                        {sh.operational_status} · Safety score{" "}
                        <strong className="mono">{sh.score?.suitability_score.toFixed(0)}</strong> · Conf{" "}
                        <span className="mono">{sh.score?.confidence_score.toFixed(0)}</span>
                        {!fits && (
                          <span style={{ color: "var(--red)", marginLeft: 4, fontWeight: 600 }}>· Insufficient capacity</span>
                        )}
                      </div>
                    </div>
                    {compareMode && (
                      <button
                        className={`btn btn-sm ${isCompared ? "btn-primary" : ""}`}
                        style={{ padding: "2px 6px", fontSize: 11 }}
                        onClick={(e) => toggleCompareShelter(sh.shelter_id, e)}
                        title="Select for side-by-side comparison"
                      >
                        {isCompared ? "✓" : "+"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {sidebarTab === "hospitals" && (
            <div>
              <div style={{ padding: "8px 12px", borderBottom: "1px solid var(--border-light)", background: "var(--bg-subtle)", fontSize: 11.5, color: "var(--text-muted)" }}>
                {hospitals.length} {t.hospitalsLabel}. Select a hospital for directions that take nearby hazards into account.
              </div>
              {hospitals.length === 0 && (
                <div style={{ padding: 12, color: "var(--text-muted)", fontSize: 12 }}>
                  No hospitals loaded for this area yet.
                </div>
              )}
              {hospitals.map((h) => (
                <div
                  key={h.facility_id}
                  className="shelter-row"
                  role="button"
                  tabIndex={0}
                  aria-label={`Open ${h.name}`}
                  onClick={() => handleSelectHospital(h, false)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleSelectHospital(h, false);
                    }
                  }}
                >
                  <span
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 2,
                      background: "#ffffff",
                      color: "#b91c1c",
                      border: "1.5px solid #b91c1c",
                      fontWeight: 800,
                      fontSize: 11,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    H
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>{h.name}</div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                      {(h.distance_m / 1000).toFixed(1)} {t.kmAwayLabel} · {h.facility_type}
                      {h.emergency === "yes" ? " · 24/7 Emergency" : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button
                      className="btn btn-sm"
                      style={{ padding: "2px 6px", fontSize: 11 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectHospital(h, false);
                      }}
                    >
                      {t.routeLabel}
                    </button>
                    <button
                      className="btn btn-primary btn-sm"
                      style={{ padding: "2px 6px", fontSize: 11 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectHospital(h, true);
                      }}
                    >
                      <Navigation size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {sidebarTab === "alerts" && (
            <div style={{ padding: 10 }}>
              {regionProfile && (
                <div
                  style={{
                    padding: 9,
                    marginBottom: 10,
                    background: "var(--bg-subtle)",
                    border: "1px solid var(--border)",
                    borderRadius: 3,
                  }}
                >
                  <div className="section-title" style={{ marginBottom: 3 }}>
                    Regional Hazard Forecast
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 12.5 }}>{regionProfile.region_name}</div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 1 }}>
                    {regionProfile.region_classification}
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                    Vis:{" "}
                    {regionProfile.live_weather.visibility_m != null
                      ? `${(regionProfile.live_weather.visibility_m / 1000).toFixed(1)} km`
                      : "—"}{" "}
                    · 72h Rain: {regionProfile.live_weather.rain_72h_mm ?? "—"} mm · Slope:{" "}
                    {regionProfile.terrain.slope_deg ?? "—"}°
                  </div>
                  <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                    {regionProfile.hazards.map((h) => (
                      <div key={h.id} style={{ fontSize: 11.5 }}>
                        <span
                          className={`badge ${
                            h.level === "high" ? "badge-red" : h.level === "moderate" ? "badge-orange" : "badge-green"
                          }`}
                          style={{ marginRight: 5 }}
                        >
                          {h.level}
                        </span>
                        <strong>{h.label}:</strong> {h.summary}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Crowdsourced Citizen Field Hazard Report */}
              <div style={{ marginBottom: 10, padding: 8, background: "var(--bg-subtle)", border: "1px solid var(--border)", borderRadius: 3 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 600, fontSize: 12 }}>Citizen Road Hazard Report</span>
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => setShowHazardReport((v) => !v)}
                  >
                    {showHazardReport ? "Close" : "Report Blocked Road"}
                  </button>
                </div>
                {reportFeedback && (
                  <div style={{ fontSize: 11, color: "#15803d", marginTop: 5 }}>{reportFeedback}</div>
                )}
                {showHazardReport && (
                  <form onSubmit={handleSubmitCitizenHazard} style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                    <select
                      className="text-input"
                      value={reportHazardType}
                      onChange={(e) => setReportHazardType(e.target.value as any)}
                    >
                      <option value="flooded_road">Flooded Road (Impassable)</option>
                      <option value="blocked_road">Blocked Road / Debris (Impassable)</option>
                      <option value="landslide">Landslide / Slope Failure (Impassable)</option>
                      <option value="fallen_tree">Fallen Tree (Restricted)</option>
                      <option value="fire_smoke">Fire / Dense Smoke (Restricted)</option>
                    </select>
                    <input
                      className="text-input"
                      placeholder="Road / landmark name (optional)"
                      value={reportRoadName}
                      onChange={(e) => setReportRoadName(e.target.value)}
                    />
                    <div style={{ fontSize: 10.5, color: "var(--text-subtle)" }}>
                      Pinned to current location ({userLocation.lat.toFixed(4)}, {userLocation.lon.toFixed(4)}). Tagged as unverified for 6h.
                    </div>
                    <button className="btn btn-primary btn-sm" type="submit" disabled={reportBusy}>
                      {reportBusy ? "Submitting…" : "Submit Field Report"}
                    </button>
                  </form>
                )}
              </div>

              <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 8 }}>
                Live disaster feeds from NDMA SACHET CAP (official India warnings), GDACS, and USGS.
              </div>
              {disasters.length === 0 && <div style={{ color: "var(--text-muted)" }}>No active alerts recorded.</div>}
              {disasters.map((d) => (
                <div key={d.event_id} style={{ padding: "8px 0", borderBottom: "1px solid var(--border-light)" }}>
                  <div style={{ display: "flex", gap: 5, marginBottom: 3, flexWrap: "wrap" }}>
                    <span
                      className={`badge ${
                        d.severity === "extreme"
                          ? "badge-red"
                          : d.severity === "severe"
                            ? "badge-orange"
                            : "badge-grey"
                      }`}
                    >
                      {d.severity}
                    </span>
                    <span className="badge badge-blue">{d.disaster_type.replace(/_/g, " ")}</span>
                    {d.is_official && <span className="badge badge-green">Official</span>}
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>{d.title}</div>
                  {d.area_description && (
                    <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                      {d.area_description}
                    </div>
                  )}
                  <div style={{ fontSize: 10.5, color: "var(--text-subtle)", marginTop: 3 }}>
                    Source: {d.sender || d.source} · {new Date(d.reported_at).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}

          {sidebarTab === "layers" && (
            <div>
              {[
                { key: "shelters", label: `Emergency Shelters (${shelters.length})`, sub: "Color-coded by safety and confidence" },
                {
                  key: "floodExposure",
                  label: "Flood Exposure (Copernicus GloFAS WMS)",
                  sub: "Live 100-year floodplain & major rivers raster",
                },
                {
                  key: "disasterRisk",
                  label: `Disaster Risk Zones (${disasters.filter((d) => d.geometry).length})`,
                  sub: "NDMA SACHET polygons, GDACS, USGS",
                },
                {
                  key: "roadClosures",
                  label: `Road Closures & Hazards (${roads.length})`,
                  sub: "Reported impassable/restricted roads",
                },
                {
                  key: "hospitals",
                  label: `Nearby Hospitals (${hospitals.length})`,
                  sub: "Nearby health facilities",
                },
                {
                  key: "evacuationRoutes",
                  label: `Shortest Route (${activeRoute?.selected_route ? "Active" : "None"})`,
                  sub: "Routes checked against reported hazards",
                },
              ].map((item) => {
                const k = item.key as keyof MapLayerState;
                return (
                  <label key={k} className="layer-toggle">
                    <div>
                      <div style={{ fontWeight: 500 }}>{item.label}</div>
                      <div style={{ fontSize: 11, color: "var(--text-subtle)" }}>{item.sub}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={layers[k]}
                      onChange={() => setLayers((prev) => ({ ...prev, [k]: !prev[k] }))}
                    />
                  </label>
                );
              })}
            </div>
          )}

          {sidebarTab === "emergency" && (
            <div style={{ padding: 10, display: "flex", flexDirection: "column", height: "100%" }}>
              <div className="notice-box notice-red" style={{ fontSize: 11.5, marginBottom: 6 }}>
                <strong>Emergency Helplines (India):</strong>{" "}
                <a href="tel:112" style={{ color: "inherit", fontWeight: 700 }}>112</a> ·{" "}
                <a href="tel:1078" style={{ color: "inherit", fontWeight: 700 }}>1078 (NDMA)</a> ·{" "}
                <a href="tel:108" style={{ color: "inherit", fontWeight: 700 }}>108 (Ambulance)</a> ·{" "}
                <a href="tel:101" style={{ color: "inherit", fontWeight: 700 }}>101 (Fire)</a>
              </div>

              {/* Always-Accessible Quick Options Bar (Fixes frustrating empty assistant UX) */}
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 8 }}>
                {[
                  { label: "Safest Shelter", q: "Which is the safest recommended shelter near me right now?" },
                  { label: "Compare Top 2", q: "Compare the top 2 shelters near me" },
                  { label: "Route & Hazards", q: "Check shortest route and road hazards to recommended shelter" },
                  { label: "Medical & Supplies", q: "Which nearby shelters have medical, food and water?" },
                  { label: "Pet / Baby / Elderly", q: "Show pet, baby and elderly friendly shelters near me" },
                  { label: "Active Alerts", q: "What active disaster alerts and risks are near me?" },
                  { label: "Helplines & SOS", q: "Emergency helplines and SOS guidance" },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 24, padding: "0 8px", fontSize: 11, fontWeight: 500 }}
                    disabled={assistantLoading}
                    onClick={() => sendAssistantQuery(opt.q)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div style={{ flex: 1, overflowY: "auto", marginBottom: 8 }}>
                {assistantMessages.length === 0 && (
                  <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "6px 2px", lineHeight: 1.45 }}>
                Tap any quick option above or type your emergency question below. Answers use the shelter, route, and alert information currently available.
                  </div>
                )}
                {assistantMessages.map((m, i) => (
                  <div
                    key={i}
                    style={{
                      marginBottom: 8,
                      padding: 8,
                      borderRadius: 3,
                      background: m.role === "user" ? "var(--accent-bg)" : "var(--bg-subtle)",
                      border: "1px solid var(--border-light)",
                      whiteSpace: "pre-wrap",
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                      <span style={{ fontWeight: 600, fontSize: 11 }}>
                        {m.role === "user" ? "You" : m.meta || "Emergency Assistant"}
                      </span>
                      {m.role === "assistant" && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 20, padding: "0 5px", fontSize: 10 }}
                          onClick={() => speakText(m.text, language)}
                          title="Speak this response"
                        >
                          <Volume2 size={10} /> Speak
                        </button>
                      )}
                    </div>
                    <div>{m.text}</div>

                    {/* Direct Action Buttons (Navigate / Inspect mentioned shelters) */}
                    {m.role === "assistant" && m.actions && m.actions.length > 0 && (
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 7 }}>
                        {m.actions.map((act, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className={`btn btn-sm ${act.type === "navigate" ? "btn-primary" : ""}`}
                            style={{ height: 24, fontSize: 11 }}
                            onClick={() => {
                              const target = shelters.find((s) => s.shelter_id === act.shelter_id);
                              if (!target) return;
                              if (act.type === "navigate") handleStartNavigation(target);
                              else handleSelectShelter(target);
                            }}
                          >
                            {act.type === "navigate" ? <Navigation size={11} /> : <MapPin size={11} />} {act.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Contextual Follow-up Option Chips on the latest reply */}
                    {m.role === "assistant" && i === assistantMessages.length - 1 && m.followUps && m.followUps.length > 0 && (
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 7, paddingTop: 6, borderTop: "1px solid var(--border-light)" }}>
                        {m.followUps.slice(0, 3).map((fp) => (
                          <button
                            key={fp}
                            type="button"
                            className="btn btn-sm"
                            style={{ height: 22, fontSize: 10.5, fontWeight: 400 }}
                            disabled={assistantLoading}
                            onClick={() => sendAssistantQuery(fp)}
                          >
                            {fp}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {assistantLoading && (
                  <div className="assistant-thinking" role="status" aria-live="polite">
                    <span className="assistant-thinking-dot" aria-hidden="true" />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12, color: "var(--text)" }}>Preparing guidance…</div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        Reviewing nearby shelters, active alerts, and route conditions.
                      </div>
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>
              <form onSubmit={handleAskAssistant} style={{ display: "flex", gap: 5 }}>
                <input
                  className="text-input"
                  aria-label="Ask emergency assistant"
                  placeholder={isOffline ? "Assistant unavailable offline" : "Ask about shelters, routes, medical, pets, alerts…"}
                  value={assistantInput}
                  onChange={(e) => setAssistantInput(e.target.value)}
                  disabled={assistantLoading || isOffline}
                />
                <button className="btn btn-primary" type="submit" disabled={assistantLoading || isOffline} aria-label="Send message">
                  <Send size={13} />
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Clean Docked Emergency Footer (I'm Safe + SOS) + Short Prototype Disclaimer */}
        <div className="sidebar-emergency-footer">
          <SafeBroadcast
            userLocation={userLocation}
            currentShelterId={activeReservation?.shelter_id ?? selectedShelter?.shelter_id ?? null}
            label={t.imSafe}
            isOffline={isOffline}
            queuedCount={queuedActions.filter((q) => q.kind === "safe_broadcast").length}
            onBroadcastQueued={() => {
              setQueuedActions(loadOfflineQueue());
              setRealtimeAlert("Waiting to send — 'I'm Safe' status saved locally until reconnected.");
            }}
            onBroadcastSent={(b) =>
              setRealtimeAlert(`"I'm Safe" broadcast sent to ${b.recipients_count} contact(s) (${b.sent_via}).`)
            }
          />
          <SOSButton
            userLocation={userLocation}
            members={familyGroup}
            activeSos={activeSos}
            isOffline={isOffline}
            queuedCount={queuedActions.filter((q) => q.kind === "sos").length}
            onSosQueued={() => {
              setQueuedActions(loadOfflineQueue());
              setRealtimeAlert("Waiting to send — SOS saved locally and will send automatically when reconnected.");
            }}
            onSosCreated={(s) => {
              setActiveSos(s);
              setSosAlerts((prev) => [s, ...prev]);
              setRealtimeAlert(`SOS #${s.id} sent — help is being dispatched.`);
            }}
            onSosCancelled={() => {
              setActiveSos(null);
              api.sosListPublicActive().then(setSosAlerts).catch(() => {});
              setRealtimeAlert("Your SOS alert has been cancelled.");
            }}
          />
        </div>
        <div
          style={{
            padding: "5px 10px",
            fontSize: 10,
            color: "var(--text-subtle)",
            background: "var(--bg-subtle)",
            borderTop: "1px solid var(--border-light)",
            lineHeight: 1.35,
          }}
        >
          Prototype data (demo & reported records). Supports decisions; does not replace local emergency authorities.
        </div>
      </aside>}

      {/* MAIN MAP AREA */}
      <main className={`map-stage ${isNavigating ? "is-navigating" : ""}`}>
        {/* Mobile Backdrop ONLY when sheet is expanded to full height (at 1/3 peek, map stays live & interactive!) */}
        {mobileMenuOpen && mobileSheetSnap === "full" && (
          <div
            className="mobile-drawer-backdrop"
            onClick={() => setMobileSheetSnap("peek")}
            aria-hidden="true"
          />
        )}

        {/* Mobile-Only Top App Bar: GeoAI Shelter + Front-Page Members Pill + Permanent 3-dot Menu */}
        {!isNavigating && (
          <header className="mobile-top-header">
            <div className="mobile-top-brand">
              <Compass size={17} color="#1d4ed8" />
              <span>GeoAI Shelter</span>
              {wsConnected && <span className="ws-dot live" title="Synced" />}
            </div>
            <div className="mobile-top-actions" style={{ gap: 4 }}>
              <span className="attached-pill-group demo-sim-pill" style={{ height: 28 }}>
                <button
                  type="button"
                  className="btn btn-sm attached-main-btn"
                  style={{ height: 26, padding: "0 7px", fontSize: 11, color: "#b45309", fontWeight: 700 }}
                  onClick={handleStartBhubaneswarDemo}
                >
                  <Play size={10} /> Demo
                </button>
                <FeatureInfoTip
                  attached
                  align="right"
                  title="Demo Simulation (Test Data)"
                  body="Jumps to the Bhubaneswar Cyclone simulation with simulated test data (18 shelters, 4 hazard zones, 5 blocked roads) for judging."
                />
              </span>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 28, padding: "0 7px", fontSize: 11 }}
                onClick={() => setShowReunification(true)}
                aria-label="Members and family profile"
              >
                <Users size={12} /> ({familyGroup.adults + familyGroup.children + familyGroup.elderly + familyGroup.disabilities})
              </button>
              <button
                type="button"
                className="mobile-icon-btn"
                onClick={() => setMobileOverflowOpen((v) => !v)}
                aria-label="More options"
                aria-expanded={mobileOverflowOpen}
              >
                <MoreVertical size={18} />
              </button>
            </div>
            {mobileOverflowOpen && (
              <>
                <div
                  className="mobile-overflow-backdrop"
                  onClick={() => {
                    setMobileOverflowOpen(false);
                    setMobileToolsOpen(false);
                  }}
                />
                <div className="mobile-overflow-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="mobile-overflow-item primary"
                    onClick={() => {
                      setMobileOverflowOpen(false);
                      setMobileMenuOpen(false);
                      setView("admin");
                    }}
                  >
                    <Shield size={15} />
                    <span>{session ? "Admin Dashboard" : "Admin Login"}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="mobile-overflow-item"
                    onClick={() => setMobileToolsOpen((v) => !v)}
                  >
                    <Globe size={15} />
                    <span>Tools & Language</span>
                    {mobileToolsOpen ? <ChevronUp size={14} style={{ marginLeft: "auto" }} /> : <ChevronDown size={14} style={{ marginLeft: "auto" }} />}
                  </button>
                  {mobileToolsOpen && (
                    <div className="mobile-overflow-sub">
                      <select
                        className="text-input"
                        aria-label="Language"
                        style={{ width: "100%", height: 32, fontSize: 12, marginBottom: 6 }}
                        value={language}
                        onChange={(e) => handleLanguageChange(e.target.value as IndianLangCode)}
                      >
                        {INDIAN_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.nativeName} ({l.englishName})
                          </option>
                        ))}
                      </select>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${isSpeaking ? "btn-primary" : ""}`}
                          style={{ flex: 1, justifyContent: "center" }}
                          onClick={handleSpeakRecommended}
                        >
                          {isSpeaking ? <VolumeX size={13} /> : <Volume2 size={13} />}
                          {isSpeaking ? "Stop" : "Speak"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ justifyContent: "center" }}
                          onClick={() => {
                            setMobileOverflowOpen(false);
                            handleClearLocalData();
                          }}
                          title="Clear local data"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="mobile-overflow-item"
                    onClick={() => {
                      setHighContrast((v) => !v);
                      setMobileOverflowOpen(false);
                    }}
                  >
                    <span className="mobile-contrast-dot" aria-hidden="true" />
                    <span>High Contrast: {highContrast ? "On" : "Off"}</span>
                  </button>
                  {showInstallButton && (
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      <button
                        type="button"
                        role="menuitem"
                        className="mobile-overflow-item"
                        style={{ flex: 1 }}
                        onClick={() => {
                          setMobileOverflowOpen(false);
                          handlePermanentInstallClick();
                        }}
                      >
                        <Download size={15} />
                        <span>Install Offline App</span>
                      </button>
                      <button
                        type="button"
                        className="mobile-icon-btn"
                        style={{ width: 30, height: 30 }}
                        onClick={() => setShowOfflineInfo((v) => !v)}
                        aria-label="Offline app info"
                      >
                        <Info size={14} color="#1d4ed8" />
                      </button>
                    </div>
                  )}
                  {showInstallButton && showOfflineInfo && (
                    <div style={{ fontSize: 11, color: "var(--text-muted)", padding: "6px 10px", background: "var(--bg-subtle)", borderRadius: 6, lineHeight: 1.4 }}>
                      Works offline with cached maps & shelters, Battery Saver, Nearby Share, and queued SOS when signal drops.
                    </div>
                  )}
                  {isStandaloneApp && (
                    <button
                      type="button"
                      role="menuitem"
                      className="mobile-overflow-item"
                      onClick={() => {
                        setMobileOverflowOpen(false);
                        setShowAppGuide(true);
                      }}
                    >
                      <HelpCircle size={15} />
                      <span>Offline & Emergency Guide</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </header>
        )}

        {/* Mobile Google-Maps-Style Top Search Bar (stays visible even at 1/3 sheet height!) */}
        {!isNavigating && !(mobileMenuOpen && mobileSheetSnap === "full") && (
          <div className="mobile-top-search">
            <form onSubmit={handleSearch} className="mobile-search-pill">
              <button
                type="button"
                className="mobile-icon-btn"
                onClick={() => openMobileTab("shelters")}
                aria-label="Open shelters"
              >
                <Search size={16} color="#475569" />
              </button>
              <input
                className="mobile-search-input"
                placeholder={t.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="mobile-icon-btn"
                  onClick={() => {
                    setSearchQuery("");
                    setSearchResults([]);
                  }}
                  aria-label="Clear search"
                >
                  <X size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  className={`mobile-icon-btn ${detectingGps ? "gps-locating" : ""}`}
                  onClick={() => handleDetectGPS(false)}
                  aria-label="Detect GPS"
                >
                  <Crosshair size={16} color="#1d4ed8" className={detectingGps ? "gps-spin" : ""} />
                </button>
              )}
            </form>
            {searchResults.length > 0 && (
              <div className="mobile-search-dropdown">
                {searchResults.map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    className="mobile-search-item"
                    onClick={() => selectSearchResult(r)}
                  >
                    <MapPin size={14} color="#1d4ed8" style={{ flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {r.name}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-subtle)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {r.display_name}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Prominent On-Map Heatmap Switcher Bar (clean wrapped popover on mobile; full bar on desktop) */}
        {!isNavigating && (
          <div
            className={`map-heatmap-bar ${mobileHeatmapOpen ? "mobile-expanded" : "mobile-minimized"}`}
            role="group"
            aria-label="Dynamic Risk Heatmap"
          >
            <button
              type="button"
              className={`hm-pill mobile-hm-toggle ${heatmapMode !== "off" || showCongestion ? "active" : ""}`}
              onClick={() => setMobileHeatmapOpen((v) => !v)}
              aria-expanded={mobileHeatmapOpen}
              aria-label={mobileHeatmapOpen ? "Minimize heatmap controls" : "Expand heatmap controls"}
            >
              <Layers size={12} />
              <span>
                {mobileHeatmapOpen
                  ? "Heatmap Layers"
                  : heatmapMode === "off"
                    ? showCongestion
                      ? "Heatmap: Congestion"
                      : "Heatmap"
                    : `Heatmap: ${heatmapMode.replace(/_/g, " ")}`}
              </span>
              {mobileHeatmapOpen ? <X size={12} /> : <ChevronDown size={12} />}
            </button>
            <div className="hm-items-wrap">
              {(
                [
                  ["off", "Heatmap: Off"],
                  ["flood", "Flood"],
                  ["fog", "Fog"],
                  ["landslide", "Landslide"],
                  ["fire", "Fire"],
                  ["earthquake", "Quake"],
                  ["roads", "Roads"],
                  ["availability", "Capacity"],
                  ["supply_shortage", "Supplies"],
                ] as [HeatmapMode, string][]
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  className={`hm-pill hm-item ${heatmapMode === m ? "active" : ""}`}
                  onClick={() => {
                    setHeatmapMode(m);
                    setMobileHeatmapOpen(false);
                  }}
                >
                  {label}
                </button>
              ))}
              <span className="hm-item">
                <CongestionLayer
                  enabled={showCongestion}
                  onToggle={() => {
                    setShowCongestion((v) => !v);
                    setMobileHeatmapOpen(false);
                  }}
                  features={congestionGeoJSON?.features || []}
                />
              </span>
            </div>
          </div>
        )}

        {/* Real-time / Offline / Queued Actions / Pick Location Notice (no unsolicited congestion banner) */}
        {!isNavigating && (isOffline || queuedActions.length > 0 || apiError || realtimeAlert || pickLocationMode) && (
          <div
            className="map-top-notice"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
              ...(isOffline || queuedActions.length > 0
                ? { background: "#fffbeb", borderColor: "#d97706", color: "#92400e" }
                : apiError
                  ? { background: "#fef2f2", borderColor: "#dc2626", color: "#991b1b" }
                  : {}),
            }}
          >
            <span>
              {isOffline
                ? `Offline mode — Offline data may be outdated${offlineCachedAt ? ` (Last updated ${new Date(offlineCachedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})` : ""}.${queuedActions.length > 0 ? ` Waiting to send (${queuedActions.length}) on reconnect.` : ""} Emergency: `
                : queuedActions.length > 0
                  ? `Waiting to send (${queuedActions.length} queued emergency update${queuedActions.length > 1 ? "s" : ""})…`
                  : apiError
                    ? apiError
                    : pickLocationMode
                      ? "Click anywhere on the map to move your current location and refresh nearby shelters."
                      : realtimeAlert}
              {isOffline && (
                <>
                  <a href="tel:112" style={{ color: "#92400e", fontWeight: 700, marginRight: 6 }}>112</a>
                  <a href="tel:1078" style={{ color: "#92400e", fontWeight: 700, marginRight: 6 }}>NDMA 1078</a>
                  <a href="tel:108" style={{ color: "#92400e", fontWeight: 700 }}>Ambulance 108</a>
                </>
              )}
            </span>
            {(apiError || isOffline) && (
              <button
                className="btn btn-sm"
                onClick={() => refreshData(userLocation.lat, userLocation.lon, routeProfile, false)}
              >
                Refresh
              </button>
            )}
            {!apiError && !isOffline && realtimeAlert && !pickLocationMode && (
              <button
                style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0 }}
                onClick={() => setRealtimeAlert(null)}
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}

        <MapView
          userLocation={userLocation}
          shelters={visibleShelters}
          sosAlerts={sosAlerts}
          selectedShelterId={selectedShelter?.shelter_id ?? null}
          onSelectShelter={handleSelectShelter}
          onSelectHospital={(h) => handleSelectHospital(h, false)}
          route={activeRoute}
          selectedRouteIndex={selectedRouteIndex}
          onSelectRouteIndex={setSelectedRouteIndex}
          disasters={disasters}
          roads={roads}
          hospitals={hospitals}
          layers={layers}
          heatmapMode={heatmapMode}
          heatmapGeoJSON={heatmapData}
          congestionGeoJSON={congestionGeoJSON}
          isNavigating={isNavigating}
          navBearing={navBearing}
          navOverview={navOverview}
          navRoaming={navRoaming}
          navHeadingMode={navHeadingMode}
          navRecenterSeq={navRecenterSeq}
          navRotateDelta={navRotateDelta}
          onNavRoamingChange={setNavRoaming}
          onMapBearingChange={setNavMapBearing}
          onResolveStepRoads={(updates) => setResolvedStepRoads((prev) => ({ ...prev, ...updates }))}
          flyToTarget={flyTo}
          pickLocationMode={pickLocationMode}
          onPickLocation={(lat, lon) => applyNewLocation(lat, lon, `Selected (${lat.toFixed(3)}, ${lon.toFixed(3)})`)}
          onMapClick={() => {
            if (typeof window !== "undefined" && window.innerWidth <= 960) {
              setMobileMenuOpen(false);
              setSelectedShelterId(null);
              setMobileHeatmapOpen(false);
              setMobileOverflowOpen(false);
            }
            setDemoSimExpanded(false);
          }}
        />

        {/* Google Maps-Exact Live Turn-by-Turn Navigation HUD (lazy-loaded) */}
        {isNavigating && activeRoute && activeRoute.selected_route && (
          <Suspense fallback={null}>
            <LiveNavigationHUD
              route={activeRoute}
              userLocation={userLocation}
              navOverview={navOverview}
              navRoaming={navRoaming}
              navHeadingMode={navHeadingMode}
              navMapBearing={navMapBearing}
              resolvedStepRoads={resolvedStepRoads}
              language={language}
              onToggleOverview={() => {
                setNavRoaming(false);
                setNavOverview((v) => !v);
              }}
              onToggleHeadingMode={() => {
                setNavRoaming(false);
                setNavOverview(false);
                setNavHeadingMode((m) => (m === "heading" ? "north" : "heading"));
                setNavRecenterSeq((s) => s + 1);
              }}
              onRotateStep={() => {
                setNavRoaming(true);
                setNavRotateDelta({ delta: 45, seq: Date.now() });
              }}
              onLocationAdvance={(lat, lon, label) => applyNewLocation(lat, lon, label, true)}
              onBearingChange={setNavBearing}
              onRecenter={() => {
                setNavRoaming(false);
                setNavOverview(false);
                setNavRecenterSeq((s) => s + 1);
              }}
              onStop={() => {
                setIsNavigating(false);
                setNavOverview(false);
                setNavRoaming(false);
                setResolvedStepRoads({});
              }}
            />
          </Suspense>
        )}

        {/* Appealing On-Map Demo Simulation Pill (top of map — click to expand explanation & toggle ON/OFF) */}
        {!isNavigating && (
          <div className={`map-demo-sim-box ${demoSimActive ? "is-on" : ""}`}>
            <button
              type="button"
              className="map-demo-sim-trigger"
              onClick={() => setDemoSimExpanded((v) => !v)}
              aria-expanded={demoSimExpanded}
            >
              <span className={`demo-sim-dot ${demoSimActive ? "on" : ""}`} />
              <span>Demo Simulation: {demoSimActive ? "ON" : "OFF"}</span>
              {demoSimExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
            {demoSimExpanded && (
              <div className="map-demo-sim-card">
                <div style={{ fontWeight: 700, fontSize: 12.5, marginBottom: 4 }}>
                  Bhubaneswar Cyclone & Flood Demo (Test Data)
                </div>
                <p style={{ margin: "0 0 8px", fontSize: 11.5, color: "var(--text-muted)", lineHeight: 1.45 }}>
                  Try the full evacuation engine with clearly labelled simulated data: <strong>18 demo shelters</strong>,{" "}
                  <strong>4 active hazard zones</strong>, and <strong>5 blocked roads</strong> in Bhubaneswar — safe for judging & testing from any city.
                </p>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ flex: 1, justifyContent: "center" }}
                    onClick={handleStartBhubaneswarDemo}
                  >
                    <Play size={12} /> {demoSimActive ? "Reload Bhubaneswar Demo" : "Start Demo Simulation"}
                  </button>
                  {demoSimActive && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={handleStopDemoSimulation}
                    >
                      Turn Off
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Relocated Map Controls: Live GPS & Pin-Point Location Picker right on the Map (above attribution) */}
        {!isNavigating && (
          <div
            className={`map-location-controls ${mobileMenuOpen || selectedShelter ? "mobile-hidden" : ""}`}
            style={{
              position: "absolute",
              right: 12,
              bottom: 54,
              zIndex: 18,
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <button
              type="button"
              className={`btn ${detectingGps ? "gps-locating" : ""}`}
              style={{
                width: 38,
                height: 38,
                padding: 0,
                justifyContent: "center",
                borderRadius: 4,
                background: detectingGps ? "#eff6ff" : "#ffffff",
                borderColor: detectingGps ? "#1d4ed8" : undefined,
                boxShadow: "0 2px 6px rgba(0,0,0,0.18)",
              }}
              onClick={() => handleDetectGPS(false)}
              title="Use Live GPS Location"
              aria-label="Use Live GPS Location"
            >
              <Crosshair size={17} color="#1d4ed8" className={detectingGps ? "gps-spin" : ""} />
            </button>
            <button
              type="button"
              className={`btn ${pickLocationMode ? "btn-primary" : ""}`}
              style={{
                width: 38,
                height: 38,
                padding: 0,
                justifyContent: "center",
                borderRadius: 4,
                boxShadow: "0 2px 6px rgba(0,0,0,0.18)",
                ...(pickLocationMode ? {} : { background: "#ffffff" }),
              }}
              onClick={() => setPickLocationMode((v) => !v)}
              title="Pin-point location on map"
              aria-label="Pin-point location on map"
            >
              <MapPin size={17} color={pickLocationMode ? "#ffffff" : "#dc2626"} />
            </button>
          </div>
        )}

        {/* Collapsible Map Legend (hidden while live navigation HUD is active) */}
        {!isNavigating && (
          <div className="map-legend">
            <button
              type="button"
              onClick={() => setLegendCollapsed((v) => !v)}
              style={{
                width: "100%",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 14,
                border: "none",
                background: "transparent",
                padding: 0,
                fontWeight: 600,
                fontSize: 11.5,
                color: "var(--text)",
                cursor: "pointer",
                marginBottom: legendCollapsed ? 0 : 6,
              }}
            >
              <span style={{ whiteSpace: "nowrap" }}>{t.mapLegend}</span>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  color: "#1d4ed8",
                  background: "#eff6ff",
                  padding: "1px 6px",
                  borderRadius: 999,
                  whiteSpace: "nowrap",
                }}
              >
                {legendCollapsed ? "Show" : "Hide"}
              </span>
            </button>
            {!legendCollapsed && (
              <>
                <div className="legend-row">
                  <span className="status-dot dot-rec" style={{ marginTop: 0 }} /> {t.recommendedShelter}
                </div>
                <div className="legend-row">
                  <span className="status-dot dot-green" style={{ marginTop: 0 }} /> {t.eligible}
                </div>
                <div className="legend-row">
                  <span className="status-dot dot-orange" style={{ marginTop: 0 }} /> {t.caution}
                </div>
                <div className="legend-row">
                  <span className="status-dot dot-red" style={{ marginTop: 0 }} /> {t.unsafeClosed}
                </div>
                <div className="legend-row">
                  <span className="status-dot dot-grey" style={{ marginTop: 0 }} /> {t.unverified}
                </div>
                <div className="legend-row">
                  <span style={{ width: 12, height: 2, borderTop: "2px dashed #dc2626", display: "inline-block" }} /> {t.blockedRoad}
                </div>
              </>
            )}
            {heatmapMode !== "off" && (
              <div style={{ marginTop: 6, paddingTop: 5, borderTop: "1px solid var(--border-light)" }}>
                <div style={{ fontWeight: 600, color: "var(--text)" }}>Heatmap: {heatmapMode}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 3 }}>
                  <span>Low</span>
                  <div
                    style={{
                      flex: 1,
                      height: 7,
                      borderRadius: 2,
                      background: "linear-gradient(90deg, #15803d, #eab308, #f97316, #dc2626)",
                    }}
                  />
                  <span>High</span>
                </div>
              </div>
            )}
          </div>
        )}
        {/* Offline Nearby Share & App-Only Emergency Guide (lazy-loaded) */}
        {isStandaloneApp && showAppGuide && (
          <Suspense fallback={null}>
            <OfflineAppGuideModal
              open={showAppGuide}
              alwaysShow={alwaysShowAppGuide}
              onToggleAlwaysShow={(next) => {
                setAlwaysShowAppGuide(next);
                try {
                  localStorage.setItem("geoai_app_guide_always_v1", next ? "1" : "0");
                } catch {
                  // ignore
                }
              }}
              onClose={() => {
                setShowAppGuide(false);
                try {
                  localStorage.setItem("geoai_app_guide_seen_v1", "1");
                } catch {
                  // ignore
                }
              }}
            />
          </Suspense>
        )}
        {isInstalledApp && showMeshPanel && (
          <Suspense fallback={null}>
            <MeshSharePanel
              open={showMeshPanel}
              onClose={() => setShowMeshPanel(false)}
              userLocation={userLocation}
              isOffline={isOffline}
              onMeshSynced={(cnt) => setRealtimeAlert(`Nearby Share synced ${cnt} offline alert(s).`)}
            />
          </Suspense>
        )}
        {showReunification && (
          <Suspense fallback={null}>
            <ReunificationHub
              open={showReunification}
              onClose={() => setShowReunification(false)}
              members={familyGroup}
              onSaveMembers={(next) => {
                updateFamilyGroup(next);
                setRealtimeAlert(
                  `Members updated (${next.adults + next.children + next.elderly + next.disabilities} total) — recommendations recalculated.`
                );
              }}
              shelters={shelters}
              onMatched={(m) => setRealtimeAlert(m)}
            />
          </Suspense>
        )}
        {showInstallHelp && (
          <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Install GeoAI Shelter App">
            <div className="modal-card" style={{ maxWidth: 380 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
                  <Download size={15} color="#1d4ed8" /> Install GeoAI Shelter App
                </div>
                <button className="btn btn-sm" onClick={() => setShowInstallHelp(false)}>
                  <X size={13} />
                </button>
              </div>
              <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 0, lineHeight: 1.5 }}>
                Install the app to unlock <strong>Offline Emergency Mode</strong>, <strong>Battery Saver</strong>, and <strong>Nearby Device Share</strong> when internet is down:
              </p>
              <ul style={{ fontSize: 12, paddingLeft: 18, margin: "6px 0 12px", lineHeight: 1.5 }}>
                <li><strong>Chrome / Edge (Desktop):</strong> Click the install icon in the right side of the address bar.</li>
                <li><strong>Android Chrome:</strong> Tap menu (⋮) → <em>Install app</em> / <em>Add to Home screen</em>.</li>
                <li><strong>iPhone Safari:</strong> Tap Share → <em>Add to Home Screen</em>.</li>
              </ul>
              <button className="btn btn-primary btn-sm" style={{ width: "100%" }} onClick={() => setShowInstallHelp(false)}>
                Got it
              </button>
            </div>
          </div>
        )}
      </main>

      {/* RIGHT CONTEXTUAL SHELTER INSPECTOR */}
      {selectedShelter && (
        <ShelterInspector
          shelter={selectedShelter}
          userLocation={userLocation}
          members={familyGroup}
          language={language}
          activeRoute={activeRoute}
          selectedRouteIndex={selectedRouteIndex}
          onSelectRouteIndex={setSelectedRouteIndex}
          activeReservation={activeReservation}
          routeProfile={routeProfile}
          onChangeProfile={(p) => {
            setRouteProfile(p);
            api
              .routeToShelter(selectedShelter.shelter_id, userLocation.lat, userLocation.lon, p)
              .then((rt) => {
                setActiveRoute(rt);
                setSelectedRouteIndex(rt.selected_route?.route_index ?? null);
              })
              .catch(() => {});
          }}
          onStartNavigation={(sh) => handleStartNavigation(sh)}
          onReservationCreated={handleReservationCreated}
          onCancelReservation={handleCancelReservation}
          onSelectAlternative={(sid) => {
            const found = shelters.find((s) => s.shelter_id === sid);
            if (found) handleSelectShelter(found);
          }}
          isOffline={isOffline}
          isCachedRoute={isCachedRoute}
          lastUpdatedAt={lastUpdatedAt}
          feedStaleWarning={feedStaleWarning}
          onRefresh={() => refreshData(userLocation.lat, userLocation.lon, routeProfile, false)}
          onClose={() => setSelectedShelterId(null)}
        />
      )}

      {/* SHELTER COMPARISON MODAL (lazy-loaded) */}
      {showCompareModal && compareIds.length >= 2 && (
        <Suspense fallback={null}>
          <ShelterCompareModal
            shelterIds={compareIds}
            userLocation={userLocation}
            group={familyGroup}
            onSelectShelter={(sid) => {
              const found = shelters.find((s) => s.shelter_id === sid);
              if (found) handleSelectShelter(found);
            }}
            onClose={() => setShowCompareModal(false)}
          />
        </Suspense>
      )}

      {/* MOBILE BOTTOM NAVIGATION BAR (display:none on desktop > 960px) */}
      {!isNavigating && (
        <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
          <button
            type="button"
            className={`mobile-nav-item ${mobileMenuOpen && sidebarTab === "shelters" ? "active" : ""}`}
            onClick={() => openMobileTab("shelters")}
          >
            <List size={18} />
            <span>{t.shelters}</span>
            {shelters.length > 0 && <em className="mobile-nav-badge">{shelters.length}</em>}
          </button>
          <button
            type="button"
            className={`mobile-nav-item ${mobileMenuOpen && sidebarTab === "hospitals" ? "active" : ""}`}
            onClick={() => openMobileTab("hospitals")}
          >
            <span className="mobile-nav-h">H</span>
            <span>{t.hospitalsLabel}</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-item ${mobileMenuOpen && sidebarTab === "alerts" ? "active" : ""}`}
            onClick={() => openMobileTab("alerts")}
          >
            <AlertTriangle size={18} />
            <span>{t.alerts}</span>
            {disasters.length > 0 && <em className="mobile-nav-badge alert">{disasters.length}</em>}
          </button>
          <button
            type="button"
            className={`mobile-nav-item ${mobileMenuOpen && sidebarTab === "emergency" ? "active" : ""}`}
            onClick={() => openMobileTab("emergency")}
          >
            <MessageSquare size={18} />
            <span>{t.assistant}</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-item ${mobileMenuOpen && sidebarTab === "layers" ? "active" : ""}`}
            onClick={() => openMobileTab("layers")}
          >
            <Layers size={18} />
            <span>{t.layers}</span>
          </button>
        </nav>
      )}
    </div>
  );
}
