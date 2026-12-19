import { HelpCircle, MapPin, PhoneCall, Radio, X } from "lucide-react";

interface Props {
  open: boolean;
  alwaysShow: boolean;
  onToggleAlwaysShow: (next: boolean) => void;
  onClose: () => void;
}

export function OfflineAppGuideModal({ open, alwaysShow, onToggleAlwaysShow, onClose }: Props) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="What If Internet or Cell Towers Go Down">
      <div className="modal-card" style={{ maxWidth: 440 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: "#1d4ed8", display: "flex", alignItems: "center", gap: 6 }}>
            <HelpCircle size={17} /> If Internet or Cell Towers Go Down
          </div>
          <button className="btn btn-sm" onClick={onClose} aria-label="Close guide">
            <X size={14} />
          </button>
        </div>

        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 0, marginBottom: 12, lineHeight: 1.45 }}>
          This installed app is built to keep working during a blackout or network outage. Here are the <strong>3 things you can still do with zero internet</strong>:
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 9, marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 10, padding: 10, background: "var(--bg-subtle)", border: "1px solid var(--border-light)", borderRadius: 4 }}>
            <MapPin size={18} color="#10b981" style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ fontSize: 12.5, lineHeight: 1.4 }}>
              <strong>1. See Your Saved Shelters Offline</strong>
              <div style={{ color: "var(--text-muted)", fontSize: 12, marginTop: 2 }}>
                Every time you open the app with signal, nearby shelters, safety scores, and your Gate Pass are saved on your phone. If mobile data stops, open the app — your shelters are still right here.
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 10, padding: 10, background: "var(--bg-subtle)", border: "1px solid var(--border-light)", borderRadius: 4 }}>
            <Radio size={18} color="#1d4ed8" style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ fontSize: 12.5, lineHeight: 1.4 }}>
              <strong>2. Share Blocked Roads & SOS With Nearby Phones</strong>
              <div style={{ color: "var(--text-muted)", fontSize: 12, marginTop: 2 }}>
                Tap <strong>Nearby</strong> at the top to post a flooded road or SOS without internet. It saves on your phone, shares with nearby devices, and sends to rescue teams automatically once signal returns.
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 10, padding: 10, background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 4 }}>
            <PhoneCall size={18} color="#dc2626" style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ fontSize: 12.5, lineHeight: 1.4 }}>
              <strong>3. Call Emergency Services (Works Without Data)</strong>
              <div style={{ color: "#7f1d1d", fontSize: 12, marginTop: 2 }}>
                Emergency calls can connect through any working tower even with no SIM data:
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                <a className="btn btn-danger btn-sm" href="tel:112" style={{ textDecoration: "none" }}>
                  Call 112 (Emergency)
                </a>
                <a className="btn btn-sm" href="tel:1078" style={{ textDecoration: "none" }}>
                  1078 (NDMA)
                </a>
                <a className="btn btn-sm" href="tel:108" style={{ textDecoration: "none" }}>
                  108 (Ambulance)
                </a>
              </div>
            </div>
          </div>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, marginBottom: 12, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={alwaysShow}
            onChange={(e) => onToggleAlwaysShow(e.target.checked)}
          />
          <span>Show this guide every time I open the app</span>
        </label>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 11.5, color: "var(--text-subtle)" }}>
            You can re-read this anytime using the <strong>Guide</strong> button at the top.
          </span>
          <button className="btn btn-primary btn-sm" onClick={onClose}>
            Understood
          </button>
        </div>
      </div>
    </div>
  );
}
