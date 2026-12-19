import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// Auto-recover if a new deployment invalidated a cached Vite chunk on refresh
window.addEventListener("vite:preloadError", () => {
  const key = "geoai_chunk_reload_ts";
  const last = Number(sessionStorage.getItem(key) || "0");
  if (Date.now() - last > 8000) {
    sessionStorage.setItem(key, String(Date.now()));
    window.location.reload();
  }
});

// Cleanly refresh once when a newly deployed Service Worker takes control, and check for updates on app open/focus
if ("serviceWorker" in navigator) {
  let swRefreshing = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (swRefreshing) return;
    const key = "geoai_sw_reload_ts";
    const last = Number(sessionStorage.getItem(key) || "0");
    if (Date.now() - last > 10000) {
      swRefreshing = true;
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  });
  const checkSwUpdate = () => {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      regs.forEach((r) => r.update().catch(() => {}));
    }).catch(() => {});
  };
  window.addEventListener("load", checkSwUpdate);
  window.addEventListener("focus", checkSwUpdate);
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || "Unexpected rendering error" };
  }

  componentDidCatch(error: Error) {
    console.error("AppErrorBoundary caught:", error);
  }

  async handleHardReload() {
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // ignore
    }
    window.location.reload();
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: "100dvh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            background: "#f8fafc",
            color: "#0f172a",
            padding: 24,
            textAlign: "center",
            gap: 12,
          }}
        >
          <div style={{ fontSize: 18, fontWeight: 700 }}>GeoAI Shelter</div>
          <div style={{ fontSize: 13, color: "#475569", maxWidth: 320 }}>
            The app updated or encountered a temporary display issue. Tap below to reload cleanly.
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => this.handleHardReload()}
          >
            Reload App
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>
);
