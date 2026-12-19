import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MapPin, Search, X } from "lucide-react";
import { api } from "../api";

interface Props {
  open: boolean;
  title: string;
  initialLat?: number;
  initialLon?: number;
  onPicked: (result: { lat: number; lon: number; label: string }) => void;
  onClose: () => void;
}

export function MapLocationPickerModal({
  open,
  title,
  initialLat = 20.2706,
  initialLon = 85.8294,
  onPicked,
  onClose,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [searchQ, setSearchQ] = useState("");
  const [results, setResults] = useState<{ name: string; display_name: string; latitude: number; longitude: number }[]>([]);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (!open || !containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: "https://tiles.openfreemap.org/styles/positron",
      center: [initialLon, initialLat],
      zoom: 13.2,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const pinCursor =
      `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 24 24' fill='%23dc2626' stroke='%23ffffff' stroke-width='1.8'%3E%3Cpath d='M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z'/%3E%3C/svg%3E") 14 26, pointer`;
    map.getCanvas().style.cursor = pinCursor;

    map.on("click", async (e) => {
      const lat = Number(e.lngLat.lat.toFixed(5));
      const lon = Number(e.lngLat.lng.toFixed(5));
      setResolving(true);
      let label = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
      try {
        const resp = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&limit=1`);
        if (resp.ok) {
          const data = await resp.json();
          const props = data?.features?.[0]?.properties || {};
          const parts = [props.name || props.street, props.district || props.locality, props.city].filter(Boolean);
          if (parts.length > 0) label = parts.join(", ");
        }
      } catch {
        // fallback to coordinates label
      } finally {
        setResolving(false);
        onPicked({ lat, lon, label });
      }
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [open, initialLat, initialLon]);

  useEffect(() => {
    const q = searchQ.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .geocode(q)
        .then((res) => setResults(res.slice(0, 5)))
        .catch(() => setResults([]));
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchQ]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title} style={{ zIndex: 200 }}>
      <div
        className="modal-card"
        style={{ maxWidth: 780, width: "95vw", height: "78vh", display: "flex", flexDirection: "column", padding: 12 }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
            <MapPin size={16} color="#dc2626" /> {title}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close map picker">
            <X size={14} />
          </button>
        </div>

        <div style={{ position: "relative", marginBottom: 8 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <div style={{ position: "relative", flex: 1 }}>
              <Search size={14} style={{ position: "absolute", left: 9, top: 9, color: "var(--text-subtle)" }} />
              <input
                className="text-input"
                style={{ paddingLeft: 30 }}
                placeholder="Search street, area, or city to jump there, then click map to pin..."
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
              />
            </div>
          </div>
          {results.length > 0 && (
            <div
              style={{
                position: "absolute",
                top: "100%",
                left: 0,
                right: 0,
                zIndex: 20,
                background: "#ffffff",
                border: "1px solid var(--border)",
                borderRadius: 4,
                boxShadow: "0 6px 18px rgba(0,0,0,0.14)",
                marginTop: 2,
              }}
            >
              {results.map((r, idx) => (
                <button
                  key={idx}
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
                    mapRef.current?.flyTo({ center: [r.longitude, r.latitude], zoom: 14.5, duration: 450 });
                    setSearchQ(r.name);
                    setResults([]);
                  }}
                >
                  <strong>{r.name}</strong>{" "}
                  <span style={{ color: "var(--text-subtle)" }}>{r.display_name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 6 }}>
          {resolving
            ? "Detecting street & locality name…"
            : "Click anywhere on the map to pin the exact location — it will return and fill the form automatically."}
        </div>

        <div
          ref={containerRef}
          style={{ flex: 1, minHeight: 280, borderRadius: 6, overflow: "hidden", border: "1px solid var(--border)" }}
        />
      </div>
    </div>
  );
}
