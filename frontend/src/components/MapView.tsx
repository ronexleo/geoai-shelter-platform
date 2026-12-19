import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type {
  DisasterEvent,
  HeatmapMode,
  HospitalFacility,
  MapLayerState,
  RoadCondition,
  RouteResponse,
  ShelterSummary,
  SOSAlert,
} from "../types";

interface MapViewProps {
  userLocation: { lat: number; lon: number };
  shelters: ShelterSummary[];
  sosAlerts?: SOSAlert[];
  selectedShelterId: number | null;
  onSelectShelter: (shelter: ShelterSummary) => void;
  onSelectHospital?: (hospital: HospitalFacility) => void;
  route: RouteResponse | null;
  selectedRouteIndex: number | null;
  onSelectRouteIndex?: (routeIndex: number) => void;
  disasters: DisasterEvent[];
  roads: RoadCondition[];
  hospitals: HospitalFacility[];
  layers: MapLayerState;
  heatmapMode: HeatmapMode;
  heatmapGeoJSON: any | null;
  congestionGeoJSON?: { type: "FeatureCollection"; features: any[] } | null;
  isNavigating: boolean;
  navBearing: number;
  navOverview: boolean;
  navRoaming?: boolean;
  navHeadingMode?: "heading" | "north";
  navRecenterSeq: number;
  navRotateDelta?: { delta: number; seq: number } | null;
  onNavRoamingChange?: (roaming: boolean) => void;
  onMapBearingChange?: (bearing: number) => void;
  onResolveStepRoads?: (roads: Record<number, string>) => void;
  flyToTarget: { lat: number; lon: number; zoom?: number; seq: number } | null;
  pickLocationMode: boolean;
  onPickLocation: (lat: number, lon: number) => void;
  onMapClick?: () => void;
}

const MARKER_COLORS: Record<string, string> = {
  green: "#10b981",
  orange: "#f59e0b",
  red: "#ef4444",
  grey: "#64748b",
};

const EMPTY_FC = { type: "FeatureCollection", features: [] };

export function MapView({
  userLocation,
  shelters,
  sosAlerts = [],
  selectedShelterId,
  onSelectShelter,
  onSelectHospital,
  route,
  selectedRouteIndex,
  onSelectRouteIndex,
  disasters,
  roads,
  hospitals,
  layers,
  heatmapMode,
  heatmapGeoJSON,
  congestionGeoJSON = null,
  isNavigating,
  navBearing,
  navOverview,
  navRoaming = false,
  navHeadingMode = "heading",
  navRecenterSeq,
  navRotateDelta = null,
  onNavRoamingChange,
  onMapBearingChange,
  onResolveStepRoads,
  flyToTarget,
  pickLocationMode,
  onPickLocation,
  onMapClick,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [zoomBucket, setZoomBucket] = useState(12);
  const shelterMarkersRef = useRef<maplibregl.Marker[]>([]);
  const hospitalMarkersRef = useRef<maplibregl.Marker[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const sosMarkersRef = useRef<maplibregl.Marker[]>([]);
  const hoverPopupRef = useRef<maplibregl.Popup | null>(null);
  const pickModeRef = useRef(pickLocationMode);
  const onPickRef = useRef(onPickLocation);
  const isNavRef = useRef(isNavigating);
  const navRoamingRef = useRef(navRoaming);
  const onRoamingChangeRef = useRef(onNavRoamingChange);
  const onMapBearingRef = useRef(onMapBearingChange);
  const onSelectRouteRef = useRef(onSelectRouteIndex);
  const onMapClickRef = useRef(onMapClick);

  pickModeRef.current = pickLocationMode;
  onPickRef.current = onPickLocation;
  isNavRef.current = isNavigating;
  navRoamingRef.current = navRoaming;
  onRoamingChangeRef.current = onNavRoamingChange;
  onMapBearingRef.current = onMapBearingChange;
  onSelectRouteRef.current = onSelectRouteIndex;
  onMapClickRef.current = onMapClick;

  // Initialise MapLibre GL JS once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: "https://tiles.openfreemap.org/styles/positron",
      center: [userLocation.lon, userLocation.lat],
      zoom: 11.8,
      dragRotate: true,
      touchZoomRotate: true,
      touchPitch: true,
      attributionControl: { compact: true },
    });
    map.touchZoomRotate.enableRotation();
    const markUserRoaming = (ev: any) => {
      if (isNavRef.current && ev?.originalEvent && !navRoamingRef.current) {
        navRoamingRef.current = true;
        onRoamingChangeRef.current?.(true);
      }
    };
    map.on("dragstart", markUserRoaming);
    map.on("rotatestart", markUserRoaming);
    map.on("pitchstart", markUserRoaming);
    map.on("wheel", markUserRoaming);
    map.on("rotate", () => {
      onMapBearingRef.current?.(map.getBearing());
    });
    map.on("zoomend", () => {
      setZoomBucket(Math.round(map.getZoom()));
    });
    let fallbackApplied = false;
    map.on("error", (ev) => {
      const msg = String((ev as any)?.error?.message || "");
      if (!fallbackApplied && (msg.includes("openfreemap") || msg.includes("Failed to fetch") || msg.includes("style"))) {
        fallbackApplied = true;
        map.setStyle({
          version: 8,
          sources: {
            "osm-fallback": {
              type: "raster",
              tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
              tileSize: 256,
              attribution: "© OpenStreetMap contributors",
            },
          },
          layers: [{ id: "osm-fallback-layer", type: "raster", source: "osm-fallback" }],
        } as any);
      }
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "top-right");

    map.on("click", (e) => {
      if (pickModeRef.current) {
        onPickRef.current(Number(e.lngLat.lat.toFixed(5)), Number(e.lngLat.lng.toFixed(5)));
      } else {
        onMapClickRef.current?.();
      }
    });

    map.on("load", () => {
      // 1. Live Copernicus EMS GloFAS WMS Flood Hazard (100-year return period + major river network)
      map.addSource("glofas-flood-wms", {
        type: "raster",
        tiles: [
          "https://ows.globalfloods.eu/glofas-ows/ows.py?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=FloodHazard100y,MajorRivers1&STYLES=&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&WIDTH=256&HEIGHT=256&BBOX={bbox-epsg-3857}",
        ],
        tileSize: 256,
        attribution: "Flood Hazard: Copernicus EMS GloFAS",
      });
      map.addLayer({
        id: "glofas-flood-layer",
        type: "raster",
        source: "glofas-flood-wms",
        paint: { "raster-opacity": 0.55 },
        layout: { visibility: "none" },
      });

      // 2. Disaster Risk Polygons & Points (soft organic overlays with interactive hover explanation popups)
      map.addSource("disasters-src", { type: "geojson", data: EMPTY_FC as any });
      map.addLayer({
        id: "disasters-fill",
        type: "fill",
        source: "disasters-src",
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
        paint: {
          "fill-color": [
            "match",
            ["get", "severity"],
            "extreme", "#dc2626",
            "severe", "#ea580c",
            "moderate", "#d97706",
            "#2563eb",
          ],
          "fill-opacity": 0.14,
        },
      });
      map.addLayer({
        id: "disasters-outline",
        type: "line",
        source: "disasters-src",
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": [
            "match",
            ["get", "severity"],
            "extreme", "#b91c1c",
            "severe", "#c2410c",
            "#b45309",
          ],
          "line-width": 1.8,
          "line-dasharray": [4, 2],
        },
      });
      map.on("mouseenter", "disasters-fill", (e) => {
        if (pickModeRef.current) return;
        const props = (e.features?.[0]?.properties || {}) as Record<string, any>;
        const title = String(props.title || "Active Hazard Zone").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const sev = String(props.severity || "moderate");
        const dtype = String(props.disaster_type || "hazard").replace(/_/g, " ");
        if (!hoverPopupRef.current) {
          hoverPopupRef.current = new maplibregl.Popup({
            closeButton: false,
            closeOnClick: false,
            offset: 12,
            className: "geo-hover-popup",
          });
        }
        hoverPopupRef.current
          .setLngLat(e.lngLat)
          .setHTML(
            `<div class="geo-pop-card"><div class="geo-pop-title" style="color:#b91c1c">${title}</div><div class="geo-pop-sub">${dtype} · ${sev} severity zone</div></div>`
          )
          .addTo(map);
      });
      map.on("mousemove", "disasters-fill", (e) => {
        if (hoverPopupRef.current) hoverPopupRef.current.setLngLat(e.lngLat);
      });
      map.on("mouseleave", "disasters-fill", () => {
        hoverPopupRef.current?.remove();
      });
      map.addLayer({
        id: "disasters-point",
        type: "circle",
        source: "disasters-src",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": 9,
          "circle-color": "#dc2626",
          "circle-opacity": 0.4,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#b91c1c",
        },
      });

      // 3. Road Closures (with hover popup card just like shelters & hospitals)
      map.addSource("roads-src", { type: "geojson", data: EMPTY_FC as any });
      map.addLayer({
        id: "roads-line",
        type: "line",
        source: "roads-src",
        paint: {
          "line-color": [
            "match",
            ["get", "accessibility_status"],
            "closed", "#b91c1c",
            "impassable", "#991b1b",
            "#d97706",
          ],
          "line-width": 4.5,
          "line-dasharray": [2, 1.5],
        },
      });
      map.addLayer({
        id: "roads-hit",
        type: "line",
        source: "roads-src",
        paint: {
          "line-color": "#b91c1c",
          "line-width": 16,
          "line-opacity": 0.01,
        },
      });
      map.on("mouseenter", "roads-hit", (e) => {
        if (pickModeRef.current) return;
        map.getCanvas().style.cursor = "pointer";
        const props = (e.features?.[0]?.properties || {}) as Record<string, any>;
        const rName = String(props.road_name || "Blocked Road").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const rStat = String(props.accessibility_status || "closed");
        const rHaz = String(props.hazard_type || "hazard");
        if (!hoverPopupRef.current) {
          hoverPopupRef.current = new maplibregl.Popup({
            closeButton: false,
            closeOnClick: false,
            offset: 12,
            className: "geo-hover-popup",
          });
        }
        hoverPopupRef.current
          .setLngLat(e.lngLat)
          .setHTML(
            `<div class="geo-pop-card"><div class="geo-pop-title" style="color:#b91c1c">⚠ ${rName}</div><div class="geo-pop-sub">${rStat} · ${rHaz}</div></div>`
          )
          .addTo(map);
      });
      map.on("mousemove", "roads-hit", (e) => {
        if (hoverPopupRef.current) hoverPopupRef.current.setLngLat(e.lngLat);
      });
      map.on("mouseleave", "roads-hit", () => {
        if (!pickModeRef.current) map.getCanvas().style.cursor = "";
        hoverPopupRef.current?.remove();
      });

      // 4. Evacuation / Calculated Routes (alternatives underneath, selected shortest on top)
      map.addSource("congestion-src", { type: "geojson", data: EMPTY_FC as any });
      map.addLayer({
        id: "congestion-lines",
        type: "line",
        source: "congestion-src",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": [
            "step",
            ["get", "congestion_level"],
            "#15803d",
            30, "#eab308",
            60, "#dc2626",
          ],
          "line-width": 5,
          "line-opacity": 0.78,
        },
      });

      map.addSource("routes-alt-src", { type: "geojson", data: EMPTY_FC as any });
      map.addLayer({
        id: "routes-alt-line",
        type: "line",
        source: "routes-alt-src",
        paint: {
          "line-color": "#64748b",
          "line-width": 4,
          "line-dasharray": [3, 2],
        },
      });
      // Wide invisible hit-target so clicking/tapping any alternate route on the map selects it smoothly
      map.addLayer({
        id: "routes-alt-hit",
        type: "line",
        source: "routes-alt-src",
        paint: {
          "line-color": "#64748b",
          "line-width": 18,
          "line-opacity": 0.01,
        },
      });
      map.on("mouseenter", "routes-alt-hit", () => {
        if (!pickModeRef.current) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "routes-alt-hit", () => {
        if (!pickModeRef.current) map.getCanvas().style.cursor = "";
      });
      map.on("click", "routes-alt-hit", (e) => {
        if (pickModeRef.current) return;
        const ridx = e.features?.[0]?.properties?.route_index;
        if (ridx != null && onSelectRouteRef.current) {
          onSelectRouteRef.current(Number(ridx));
        }
      });

      map.addSource("route-main-src", { type: "geojson", data: EMPTY_FC as any });
      map.addLayer({
        id: "route-main-casing",
        type: "line",
        source: "route-main-src",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": [
            "match",
            ["get", "route_status"],
            "blocked_by_hazard", "#7f1d1d",
            "caution_hazards_nearby", "#92400e",
            "#174ea6",
          ],
          "line-width": 9,
        },
      });
      map.addLayer({
        id: "route-main-line",
        type: "line",
        source: "route-main-src",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": [
            "match",
            ["get", "route_status"],
            "blocked_by_hazard", "#dc2626",
            "caution_hazards_nearby", "#f59e0b",
            "#4285f4",
          ],
          "line-width": 6,
        },
      });

      // 5. Dynamic Disaster Risk Heatmap (Exact Alert Polygons + Weighted Point Glow)
      map.addSource("heatmap-poly-src", { type: "geojson", data: EMPTY_FC as any });
      map.addLayer({
        id: "heatmap-poly-fill",
        type: "fill",
        source: "heatmap-poly-src",
        paint: {
          "fill-color": [
            "match",
            ["get", "severity"],
            "extreme", "#dc2626",
            "severe", "#f97316",
            "moderate", "#eab308",
            "#3b82f6",
          ],
          "fill-opacity": 0.34,
        },
        layout: { visibility: "none" },
      });
      map.addLayer({
        id: "heatmap-poly-outline",
        type: "line",
        source: "heatmap-poly-src",
        paint: {
          "line-color": [
            "match",
            ["get", "severity"],
            "extreme", "#991b1b",
            "severe", "#c2410c",
            "moderate", "#a16207",
            "#1d4ed8",
          ],
          "line-width": 2,
          "line-opacity": 0.85,
        },
        layout: { visibility: "none" },
      });

      map.addSource("disaster-heatmap-src", { type: "geojson", data: EMPTY_FC as any });
      map.addLayer({
        id: "disaster-heatmap-layer",
        type: "heatmap",
        source: "disaster-heatmap-src",
        paint: {
          "heatmap-weight": ["coalesce", ["get", "weight"], 0.5],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 3, 1.4, 12, 2.5],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 3, 34, 12, 64],
          "heatmap-opacity": 0.72,
          "heatmap-color": [
            "interpolate",
            ["linear"],
            ["heatmap-density"],
            0, "rgba(21, 128, 61, 0)",
            0.05, "rgba(21, 128, 61, 0.55)",
            0.3, "rgba(234, 179, 8, 0.78)",
            0.6, "rgba(249, 115, 22, 0.88)",
            1.0, "rgba(220, 38, 38, 0.94)",
          ],
        },
        layout: { visibility: "none" },
      });

      setMapReady(true);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Cursor hint when picking location on map — real Location Pin icon (not a '+' crosshair!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const pinCursor =
      `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 24 24' fill='%23dc2626' stroke='%23ffffff' stroke-width='1.8'%3E%3Cpath d='M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z'/%3E%3C/svg%3E") 14 26, pointer`;
    map.getCanvas().style.cursor = pickLocationMode ? pinCursor : "";
  }, [pickLocationMode]);

  // Shift map immediately when location changes (cancels any prior animation first)
  useEffect(() => {
    if (!flyToTarget || !mapRef.current || !mapReady) return;
    mapRef.current.stop();
    mapRef.current.flyTo({
      center: [flyToTarget.lon, flyToTarget.lat],
      zoom: flyToTarget.zoom ?? 12.6,
      duration: 450,
      essential: true,
    });
  }, [flyToTarget, mapReady]);

  // Update User GPS Marker (blue dot normally; Google Maps directional chevron arrow during live navigation)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (userMarkerRef.current) {
      userMarkerRef.current.remove();
      userMarkerRef.current = null;
    }
    const el = document.createElement("div");
    if (isNavigating) {
      el.style.width = "34px";
      el.style.height = "34px";
      el.style.borderRadius = "50%";
      el.style.background = "#ffffff";
      el.style.boxShadow = "0 2px 10px rgba(29, 78, 216, 0.45)";
      el.style.display = "flex";
      el.style.alignItems = "center";
      el.style.justifyContent = "center";
      el.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="#1a73e8"><path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>`;
    } else {
      el.style.width = "16px";
      el.style.height = "16px";
      el.style.borderRadius = "50%";
      el.style.background = "#1a73e8";
      el.style.border = "3px solid #ffffff";
      el.style.boxShadow = "0 0 0 5px rgba(26, 115, 232, 0.25)";
    }
    el.title = "Your Current Location";
    userMarkerRef.current = new maplibregl.Marker({ element: el })
      .setLngLat([userLocation.lon, userLocation.lat])
      .addTo(map);
  }, [userLocation.lat, userLocation.lon, isNavigating]);

  // Update Route Congestion Forecast Layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource("congestion-src") as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData((congestionGeoJSON || EMPTY_FC) as any);
    }
  }, [mapReady, congestionGeoJSON]);

  // T1.2: Render Pulsing Red SOS Emergency Markers on Map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    sosMarkersRef.current.forEach((m) => m.remove());
    sosMarkersRef.current = [];
    sosAlerts
      .filter((s) => s.status !== "resolved")
      .forEach((s) => {
        const el = document.createElement("div");
        el.className = "sos-map-pin";
        el.textContent = "SOS";
        el.setAttribute("role", "button");
        el.setAttribute(
          "aria-label",
          `Emergency SOS Alert #${s.id}, ${s.party_size} members, status ${s.status}`
        );
        el.title = `SOS #${s.id} (${s.status.toUpperCase()}) · ${s.party_size} member(s)${s.medical_needs ? ` · Medical: ${s.medical_needs}` : ""}`;
        const m = new maplibregl.Marker({ element: el })
          .setLngLat([s.longitude, s.latitude])
          .addTo(map);
        sosMarkersRef.current.push(m);
      });
  }, [sosAlerts]);

  // Google Maps 3D/North driving camera — respects free user roaming until Re-center is pressed
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (isNavigating && navRoaming) {
      // User is freely panning, zooming, or rotating — never fight their camera!
      return;
    }
    if (isNavigating && !navOverview) {
      const targetBearing = navHeadingMode === "north" ? 0 : navBearing;
      const targetPitch = navHeadingMode === "north" ? 0 : 54;
      map.easeTo({
        center: [userLocation.lon, userLocation.lat],
        zoom: navHeadingMode === "north" ? 15.8 : 16.5,
        pitch: targetPitch,
        bearing: targetBearing,
        duration: 550,
      });
    } else if (isNavigating && navOverview && route?.selected_route?.geometry?.coordinates?.length) {
      const bounds = new maplibregl.LngLatBounds();
      route.selected_route.geometry.coordinates.forEach((c) => bounds.extend(c));
      map.fitBounds(bounds, {
        padding: { top: 130, bottom: 130, left: 60, right: 80 },
        pitch: 0,
        bearing: 0,
        maxZoom: 14.5,
        duration: 500,
      });
    } else if (!isNavigating) {
      map.easeTo({ pitch: 0, bearing: 0, duration: 450 });
    }
  }, [mapReady, isNavigating, navOverview, navRoaming, navHeadingMode, userLocation.lat, userLocation.lon, navBearing, navRecenterSeq]);

  // Explicit one-tap rotation increment during navigation mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !navRotateDelta || !isNavigating) return;
    map.rotateTo(map.getBearing() + navRotateDelta.delta, { duration: 280 });
  }, [navRotateDelta, mapReady, isNavigating]);

  // Enrich any unnamed route steps directly from rendered OpenFreeMap vector street labels on screen
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !isNavigating || !onResolveStepRoads) return;
    const steps = route?.selected_route?.steps || [];
    if (!steps.length) return;

    const resolveFromTiles = () => {
      const updates: Record<number, string> = {};
      steps.forEach((st, idx) => {
        const cur = (st.road_name || "").trim();
        if (cur && !/^unnamed\b/i.test(cur) && cur.toLowerCase() !== "road") return;
        if (!st.location || st.location.length !== 2) return;
        try {
          const pt = map.project([st.location[0], st.location[1]]);
          const feats = map.queryRenderedFeatures([
            [pt.x - 36, pt.y - 36],
            [pt.x + 36, pt.y + 36],
          ]);
          for (const f of feats) {
            const lid = (f.layer?.id || "").toLowerCase();
            if (!/(road|street|highway|transport|label|motorway|trunk|primary|secondary|minor)/i.test(lid)) {
              continue;
            }
            const props = (f.properties || {}) as Record<string, any>;
            const candidate = String(
              props["name:en"] || props.name_en || props.name || props.ref || ""
            ).trim();
            if (candidate && candidate.length >= 2 && !/^unnamed\b/i.test(candidate)) {
              updates[idx] = candidate;
              break;
            }
          }
        } catch {
          // ignore off-screen projection errors
        }
      });
      if (Object.keys(updates).length > 0) {
        onResolveStepRoads(updates);
      }
    };

    const timer = window.setTimeout(resolveFromTiles, 750);
    map.on("idle", resolveFromTiles);
    return () => {
      window.clearTimeout(timer);
      map.off("idle", resolveFromTiles);
    };
  }, [mapReady, isNavigating, route?.shelter_id, route?.calculated_at, onResolveStepRoads]);

  // Update Shelter Markers (with zoom-aware clustering to prevent visual crowding)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    shelterMarkersRef.current.forEach((m) => m.remove());
    shelterMarkersRef.current = [];
    if (!layers.shelters) return;

    const pinned: ShelterSummary[] = [];
    const clusterable: ShelterSummary[] = [];
    shelters.forEach((sh) => {
      if (sh.is_recommended || sh.shelter_id === selectedShelterId) pinned.push(sh);
      else clusterable.push(sh);
    });

    const cellDeg = zoomBucket >= 14 ? 0 : 0.11 / Math.pow(2, Math.max(zoomBucket - 9, 0));
    const groups = new Map<string, ShelterSummary[]>();
    if (cellDeg > 0) {
      clusterable.forEach((sh) => {
        const key = `${Math.floor(sh.latitude / cellDeg)}:${Math.floor(sh.longitude / cellDeg)}`;
        const arr = groups.get(key);
        if (arr) arr.push(sh);
        else groups.set(key, [sh]);
      });
    } else {
      clusterable.forEach((sh) => pinned.push(sh));
    }

    const singles: ShelterSummary[] = [...pinned];
    const clusters: ShelterSummary[][] = [];
    groups.forEach((arr) => {
      if (arr.length === 1) singles.push(arr[0]);
      else clusters.push(arr);
    });

    clusters.forEach((group) => {
      const avgLat = group.reduce((sum, s) => sum + s.latitude, 0) / group.length;
      const avgLon = group.reduce((sum, s) => sum + s.longitude, 0) / group.length;
      const el = document.createElement("button");
      el.type = "button";
      el.className = "map-marker-wrap";
      el.setAttribute("aria-label", `${group.length} shelters in this area — click to zoom in`);
      el.style.background = "transparent";
      el.style.border = "none";
      el.style.padding = "0";
      el.style.cursor = "pointer";

      const dot = document.createElement("span");
      dot.className = "map-marker-dot map-cluster-badge";
      dot.textContent = `${group.length}`;
      el.appendChild(dot);

      el.addEventListener("mouseenter", () => {
        if (!hoverPopupRef.current) {
          hoverPopupRef.current = new maplibregl.Popup({
            closeButton: false,
            closeOnClick: false,
            offset: 16,
            className: "geo-hover-popup",
          });
        }
        hoverPopupRef.current
          .setLngLat([avgLon, avgLat])
          .setHTML(
            `<div class="geo-pop-card"><div class="geo-pop-title">${group.length} Shelters Clustered</div><div class="geo-pop-sub">Click to zoom in and view individual shelters</div></div>`
          )
          .addTo(map);
      });
      el.addEventListener("mouseleave", () => hoverPopupRef.current?.remove());
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        hoverPopupRef.current?.remove();
        map.easeTo({ center: [avgLon, avgLat], zoom: Math.min(15, map.getZoom() + 2), duration: 400 });
      });

      const marker = new maplibregl.Marker({ element: el }).setLngLat([avgLon, avgLat]).addTo(map);
      shelterMarkersRef.current.push(marker);
    });

    singles.forEach((sh) => {
      const colorKey = sh.score?.marker_color ?? "grey";
      const bg = sh.is_recommended ? "#1d4ed8" : MARKER_COLORS[colorKey] || "#6b7280";
      const isSel = sh.shelter_id === selectedShelterId;

      const el = document.createElement("button");
      el.type = "button";
      el.className = "map-marker-wrap";
      const scoreVal = sh.score ? `Safety score ${sh.score.suitability_score.toFixed(0)} of 100` : "Unscored";
      const labelText = `${sh.is_recommended ? "Recommended shelter: " : "Shelter: "}${sh.name}, ${sh.operational_status}, ${scoreVal}`;
      el.setAttribute("aria-label", labelText);
      el.setAttribute("aria-pressed", String(isSel));
      el.style.background = "transparent";
      el.style.border = "none";
      el.style.padding = "0";
      el.style.cursor = "pointer";

      const dot = document.createElement("span");
      dot.className = "map-marker-dot";
      dot.style.width = sh.is_recommended ? "26px" : isSel ? "22px" : "18px";
      dot.style.height = sh.is_recommended ? "26px" : isSel ? "22px" : "18px";
      dot.style.borderRadius = sh.is_recommended ? "4px" : "50%";
      dot.style.background = bg;
      dot.style.color = "#ffffff";
      dot.style.fontWeight = "700";
      dot.style.fontSize = "11px";
      dot.style.display = "flex";
      dot.style.alignItems = "center";
      dot.style.justifyContent = "center";
      dot.style.border = isSel ? "3px solid #111827" : "2px solid #ffffff";
      dot.style.boxShadow = "0 1px 4px rgba(0,0,0,0.35)";
      dot.textContent = sh.is_recommended ? "★" : "";
      el.appendChild(dot);

      const distStr = sh.distance_m != null ? `${(sh.distance_m / 1000).toFixed(1)} km` : "";
      const scStr = sh.score ? `Score ${sh.score.suitability_score.toFixed(0)}/100` : "Unverified";
      el.addEventListener("mouseenter", () => {
        if (!hoverPopupRef.current) {
          hoverPopupRef.current = new maplibregl.Popup({
            closeButton: false,
            closeOnClick: false,
            offset: 16,
            className: "geo-hover-popup",
          });
        }
        const safeName = sh.name.replace(/</g, "&lt;").replace(/>/g, "&gt;");
        hoverPopupRef.current
          .setLngLat([sh.longitude, sh.latitude])
          .setHTML(
            `<div class="geo-pop-card"><div class="geo-pop-title">${safeName}</div><div class="geo-pop-sub">${distStr ? distStr + " · " : ""}${sh.operational_status} · ${scStr}</div></div>`
          )
          .addTo(map);
      });
      el.addEventListener("mouseleave", () => {
        hoverPopupRef.current?.remove();
      });

      el.addEventListener("click", (e) => {
        e.stopPropagation();
        hoverPopupRef.current?.remove();
        onSelectShelter(sh);
      });

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([sh.longitude, sh.latitude])
        .addTo(map);
      shelterMarkersRef.current.push(marker);
    });
  }, [shelters, selectedShelterId, layers.shelters, onSelectShelter, zoomBucket]);

  // Update Hospital Markers (with zoom-aware clustering to keep the map calm and readable)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    hospitalMarkersRef.current.forEach((m) => m.remove());
    hospitalMarkersRef.current = [];
    if (!layers.hospitals) return;

    const cellDeg = zoomBucket >= 14 ? 0 : 0.14 / Math.pow(2, Math.max(zoomBucket - 9, 0));
    const hGroups = new Map<string, HospitalFacility[]>();
    const hSingles: HospitalFacility[] = [];
    if (cellDeg > 0) {
      hospitals.forEach((h) => {
        const key = `${Math.floor(h.latitude / cellDeg)}:${Math.floor(h.longitude / cellDeg)}`;
        const arr = hGroups.get(key);
        if (arr) arr.push(h);
        else hGroups.set(key, [h]);
      });
      hGroups.forEach((arr) => {
        if (arr.length === 1) hSingles.push(arr[0]);
      });
    } else {
      hospitals.forEach((h) => hSingles.push(h));
    }

    hGroups.forEach((group) => {
      if (group.length <= 1) return;
      const avgLat = group.reduce((sum, h) => sum + h.latitude, 0) / group.length;
      const avgLon = group.reduce((sum, h) => sum + h.longitude, 0) / group.length;
      const el = document.createElement("button");
      el.type = "button";
      el.className = "map-marker-wrap map-marker-hospital-wrap";
      el.setAttribute("aria-label", `${group.length} hospitals in this area — click to zoom in`);
      el.style.background = "transparent";
      el.style.border = "none";
      el.style.padding = "0";
      el.style.cursor = "pointer";

      const dot = document.createElement("span");
      dot.className = "map-marker-dot map-cluster-hospital";
      dot.textContent = `H·${group.length}`;
      el.appendChild(dot);

      el.addEventListener("mouseenter", () => {
        if (!hoverPopupRef.current) {
          hoverPopupRef.current = new maplibregl.Popup({
            closeButton: false,
            closeOnClick: false,
            offset: 14,
            className: "geo-hover-popup",
          });
        }
        hoverPopupRef.current
          .setLngLat([avgLon, avgLat])
          .setHTML(
            `<div class="geo-pop-card"><div class="geo-pop-title" style="color:#b91c1c">${group.length} Hospitals Nearby</div><div class="geo-pop-sub">Click to zoom in for directions</div></div>`
          )
          .addTo(map);
      });
      el.addEventListener("mouseleave", () => hoverPopupRef.current?.remove());
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        hoverPopupRef.current?.remove();
        map.easeTo({ center: [avgLon, avgLat], zoom: Math.min(15, map.getZoom() + 2), duration: 400 });
      });

      const marker = new maplibregl.Marker({ element: el }).setLngLat([avgLon, avgLat]).addTo(map);
      hospitalMarkersRef.current.push(marker);
    });

    hSingles.forEach((h) => {
      const el = document.createElement("div");
      el.className = "map-marker-wrap map-marker-hospital-wrap";
      el.style.cursor = "pointer";
      el.setAttribute("role", "button");
      el.tabIndex = 0;
      el.setAttribute("aria-label", `${h.name} Hospital — click for directions`);

      const dot = document.createElement("span");
      dot.className = "map-marker-dot map-marker-hospital";
      dot.style.width = "20px";
      dot.style.height = "20px";
      dot.style.borderRadius = "3px";
      dot.style.background = "#ffffff";
      dot.style.color = "#b91c1c";
      dot.style.border = "1.5px solid #b91c1c";
      dot.style.fontWeight = "800";
      dot.style.fontSize = "11px";
      dot.style.display = "flex";
      dot.style.alignItems = "center";
      dot.style.justifyContent = "center";
      dot.textContent = "H";
      el.appendChild(dot);
      const hDist = h.distance_m != null ? `${(h.distance_m / 1000).toFixed(1)} km` : "";
      el.addEventListener("mouseenter", () => {
        if (!hoverPopupRef.current) {
          hoverPopupRef.current = new maplibregl.Popup({
            closeButton: false,
            closeOnClick: false,
            offset: 14,
            className: "geo-hover-popup",
          });
        }
        const safeName = h.name.replace(/</g, "&lt;").replace(/>/g, "&gt;");
        hoverPopupRef.current
          .setLngLat([h.longitude, h.latitude])
          .setHTML(
            `<div class="geo-pop-card"><div class="geo-pop-title" style="color:#b91c1c">H · ${safeName}</div><div class="geo-pop-sub">${hDist ? hDist + " · " : ""}Click for directions</div></div>`
          )
          .addTo(map);
      });
      el.addEventListener("mouseleave", () => {
        hoverPopupRef.current?.remove();
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onSelectHospital?.(h);
        }
      });
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        hoverPopupRef.current?.remove();
        onSelectHospital?.(h);
      });
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([h.longitude, h.latitude])
        .addTo(map);
      hospitalMarkersRef.current.push(marker);
    });
  }, [hospitals, layers.hospitals, onSelectHospital, zoomBucket]);

  // Update GeoJSON & WMS layers reactively once mapReady === true
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (map.getLayer("glofas-flood-layer")) {
      map.setLayoutProperty("glofas-flood-layer", "visibility", layers.floodExposure ? "visible" : "none");
    }

    const dSrc = map.getSource("disasters-src") as maplibregl.GeoJSONSource | undefined;
    if (dSrc) {
      dSrc.setData({
        type: "FeatureCollection",
        features: layers.disasterRisk
          ? disasters
              .filter((d) => d.geometry)
              .map((d) => ({
                type: "Feature",
                geometry: d.geometry,
                properties: { severity: d.severity, title: d.title, disaster_type: d.disaster_type },
              }))
          : [],
      } as any);
    }

    const rSrc = map.getSource("roads-src") as maplibregl.GeoJSONSource | undefined;
    if (rSrc) {
      rSrc.setData({
        type: "FeatureCollection",
        features: layers.roadClosures
          ? roads
              .filter((r) => r.geometry)
              .map((r) => ({
                type: "Feature",
                geometry: r.geometry,
                properties: {
                  accessibility_status: r.accessibility_status,
                  road_name: r.road_name,
                  hazard_type: r.hazard_type,
                },
              }))
          : [],
      } as any);
    }

    const hmSrc = map.getSource("disaster-heatmap-src") as maplibregl.GeoJSONSource | undefined;
    const hmPolySrc = map.getSource("heatmap-poly-src") as maplibregl.GeoJSONSource | undefined;
    if (hmSrc && map.getLayer("disaster-heatmap-layer")) {
      if (heatmapMode !== "off" && heatmapGeoJSON) {
        const polys = heatmapGeoJSON.polygon_features || [];
        if (hmPolySrc && map.getLayer("heatmap-poly-fill") && map.getLayer("heatmap-poly-outline")) {
          hmPolySrc.setData({ type: "FeatureCollection", features: polys } as any);
          map.setLayoutProperty("heatmap-poly-fill", "visibility", polys.length > 0 ? "visible" : "none");
          map.setLayoutProperty("heatmap-poly-outline", "visibility", polys.length > 0 ? "visible" : "none");
        }
        hmSrc.setData(heatmapGeoJSON);
        map.setLayoutProperty("disaster-heatmap-layer", "visibility", "visible");
      } else {
        if (hmPolySrc && map.getLayer("heatmap-poly-fill") && map.getLayer("heatmap-poly-outline")) {
          hmPolySrc.setData(EMPTY_FC as any);
          map.setLayoutProperty("heatmap-poly-fill", "visibility", "none");
          map.setLayoutProperty("heatmap-poly-outline", "visibility", "none");
        }
        hmSrc.setData(EMPTY_FC as any);
        map.setLayoutProperty("disaster-heatmap-layer", "visibility", "none");
      }
    }

    const mainRouteSrc = map.getSource("route-main-src") as maplibregl.GeoJSONSource | undefined;
    const altRouteSrc = map.getSource("routes-alt-src") as maplibregl.GeoJSONSource | undefined;
    if (mainRouteSrc && altRouteSrc) {
      if (layers.evacuationRoutes && route?.selected_route) {
        const allCandidates = [route.selected_route, ...route.alternatives];
        const chosen =
          selectedRouteIndex != null
            ? allCandidates.find((c) => c.route_index === selectedRouteIndex) || route.selected_route
            : route.selected_route;
        const others = allCandidates.filter((c) => c.route_index !== chosen.route_index);

        mainRouteSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: chosen.geometry,
              properties: { route_status: chosen.route_status },
            },
          ],
        } as any);
        altRouteSrc.setData({
          type: "FeatureCollection",
          features: others.map((a) => ({
            type: "Feature",
            geometry: a.geometry,
            properties: { route_status: a.route_status, route_index: a.route_index },
          })),
        } as any);

        // Fit map bounds to display the entire chosen route (only when NOT in 3D driving navigation)
        const coords = chosen.geometry?.coordinates;
        if (!isNavigating && coords && coords.length >= 2) {
          const bounds = new maplibregl.LngLatBounds();
          coords.forEach((c) => bounds.extend(c));
          map.fitBounds(bounds, { padding: { top: 60, bottom: 130, left: 60, right: 60 }, maxZoom: 14.5, duration: 500 });
        }
      } else {
        mainRouteSrc.setData(EMPTY_FC as any);
        altRouteSrc.setData(EMPTY_FC as any);
      }
    }
  }, [mapReady, layers, disasters, roads, route, selectedRouteIndex, heatmapMode, heatmapGeoJSON]);

  return <div ref={containerRef} className="map-container" />;
}
