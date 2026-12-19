import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function PWAInstallPrompt({ onInstalled }: { onInstalled?: () => void }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return (
        localStorage.getItem("geoai_app_installed_v1") === "1" ||
        window.matchMedia?.("(display-mode: standalone)").matches ||
        (navigator as any).standalone === true
      );
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setDismissed(true);
      setDeferredPrompt(null);
      try {
        localStorage.setItem("geoai_app_installed_v1", "1");
      } catch {
        // ignore
      }
      onInstalled?.();
    };
    window.addEventListener("beforeinstallprompt", handler);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, [onInstalled]);

  if (!deferredPrompt || dismissed) return null;

  async function handleInstall() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice?.outcome === "accepted") {
      setDismissed(true);
      try {
        localStorage.setItem("geoai_app_installed_v1", "1");
      } catch {
        // ignore
      }
      onInstalled?.();
    }
    setDeferredPrompt(null);
  }

  return (
    <div
      className="pwa-install-banner"
      style={{
        padding: "6px 12px",
        background: "#f0fdf4",
        borderBottom: "1px solid #86efac",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 6,
        fontSize: 11.5,
        color: "#14532d",
      }}
    >
      <span>Install offline emergency app</span>
      <div style={{ display: "flex", gap: 4 }}>
        <button className="btn btn-primary btn-sm" style={{ height: 22, fontSize: 11 }} onClick={handleInstall}>
          <Download size={11} /> Install
        </button>
        <button className="btn btn-sm" style={{ height: 22, padding: "0 4px" }} onClick={() => setDismissed(true)} aria-label="Dismiss install prompt">
          <X size={11} />
        </button>
      </div>
    </div>
  );
}
