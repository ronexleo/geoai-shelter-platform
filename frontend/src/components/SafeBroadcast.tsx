import { useEffect, useState } from "react";
import { CheckCircle2, Clock, ShieldCheck, UserPlus, X } from "lucide-react";
import { api } from "../api";
import { enqueueOfflineAction } from "../services/offlineQueue";
import type { EmergencyContact, SafetyBroadcast } from "../types";
import { FeatureInfoTip } from "./FeatureInfoTip";

function getSafeUserId(): string {
  const key = "geoai_safe_user_v1";
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const randomPart = typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const created = `device-${randomPart}`;
    localStorage.setItem(key, created);
    return created;
  } catch {
    return "temporary-device";
  }
}

interface Props {
  userLocation: { lat: number; lon: number };
  currentShelterId?: number | null;
  label?: string;
  isOffline?: boolean;
  queuedCount?: number;
  onBroadcastSent?: (b: SafetyBroadcast) => void;
  onBroadcastQueued?: () => void;
}

export function SafeBroadcast({
  userLocation,
  currentShelterId,
  label = "I'm Safe",
  isOffline = false,
  queuedCount = 0,
  onBroadcastSent,
  onBroadcastQueued,
}: Props) {
  const [open, setOpen] = useState(false);
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [history, setHistory] = useState<SafetyBroadcast[]>([]);
  const [statusMessage, setStatusMessage] = useState("I am safe and heading to an emergency shelter.");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newRel, setNewRel] = useState("Family");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [safeUserId] = useState(getSafeUserId);
  const [liveGps, setLiveGps] = useState<{ lat: number; lon: number; isLive: boolean }>({
    lat: userLocation.lat,
    lon: userLocation.lon,
    isLive: false,
  });
  const [locatingGps, setLocatingGps] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLiveGps({ lat: userLocation.lat, lon: userLocation.lon, isLive: false });
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      setLocatingGps(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLiveGps({
            lat: Number(pos.coords.latitude.toFixed(5)),
            lon: Number(pos.coords.longitude.toFixed(5)),
            isLive: true,
          });
          setLocatingGps(false);
        },
        () => {
          setLocatingGps(false);
        },
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 5000 }
      );
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    if (!isOffline) {
      api.safetyContacts(safeUserId).then(setContacts).catch(() => {});
      api.safetyBroadcasts(safeUserId).then(setHistory).catch(() => {});
    }
    return () => window.removeEventListener("keydown", onKey);
  }, [open, safeUserId, isOffline, userLocation.lat, userLocation.lon]);

  async function handleAddContact(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newPhone.trim()) return;
    setBusy(true);
    try {
      const c = await api.safetyContactCreate({
        user_id: safeUserId,
        contact_name: newName.trim(),
        contact_phone: newPhone.trim(),
        relationship: newRel.trim() || "Family",
      });
      setContacts((prev) => [c, ...prev]);
      setNewName("");
      setNewPhone("");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendSafe(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      user_id: safeUserId,
      latitude: liveGps.lat,
      longitude: liveGps.lon,
      status_message: statusMessage.trim() || "I am safe.",
      shelter_id: currentShelterId || undefined,
    };
    if (isOffline || (typeof navigator !== "undefined" && !navigator.onLine)) {
      enqueueOfflineAction("safe_broadcast", "I'm Safe status", payload);
      setFeedback("Waiting to send — saved locally and will send automatically once you reconnect.");
      onBroadcastQueued?.();
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.safetyBroadcast(payload);
      setHistory((prev) => [res, ...prev]);
      setFeedback(
        res.sent_via === "simulated_sms"
          ? `Demo/Simulated Mode — Logged for ${res.recipients_count} contact(s) (NOT a real SMS). In a real emergency, call or text contacts directly.`
          : `Safety broadcast delivered (${res.sent_via}) to ${res.recipients_count} contact(s).`
      );
      onBroadcastSent?.(res);
    } catch {
      enqueueOfflineAction("safe_broadcast", "I'm Safe status", payload);
      setFeedback("Network unreachable — saved as 'Waiting to send' until reconnected.");
      onBroadcastQueued?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="safe-fab"
        onClick={() => setOpen(true)}
        aria-label="I'm Safe Broadcast"
      >
        <ShieldCheck size={15} /> {queuedCount > 0 ? `${label} (Waiting)` : label}
      </button>

      {open && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="I'm Safe Broadcast">
          <div className="modal-card" style={{ maxWidth: 460 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ fontWeight: 700, fontSize: 14, color: "#15803d", display: "flex", alignItems: "center", gap: 6 }}>
                <ShieldCheck size={17} /> "I'm Safe" One-Tap Broadcast
                <FeatureInfoTip
                  title="I'm Safe Broadcast"
                  body="Sends your live GPS location and safety note to all saved emergency contacts in one tap. Automatically queues if you are offline."
                />
              </div>
              <button className="btn btn-sm" onClick={() => setOpen(false)} aria-label="Close Safe Broadcast">
                <X size={14} />
              </button>
            </div>

            {feedback && (
              <div className="notice-box" style={{ background: "#f0fdf4", borderColor: "#86efac", color: "#14532d", fontSize: 11.5, marginBottom: 8 }}>
                <CheckCircle2 size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                {feedback}
              </div>
            )}

            <form onSubmit={handleSendSafe} style={{ display: "flex", flexDirection: "column", gap: 7, marginBottom: 12 }}>
              <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                {locatingGps ? "Detecting your live GPS…" : liveGps.isLive ? "Your Live GPS:" : "Current Map GPS:"}{" "}
                <strong className="mono">{liveGps.lat.toFixed(4)}, {liveGps.lon.toFixed(4)}</strong> · Contacts saved:{" "}
                <strong>{contacts.length}</strong>
              </div>
              <input
                className="text-input"
                value={statusMessage}
                onChange={(e) => setStatusMessage(e.target.value)}
                placeholder="Status message"
              />
              {isOffline && (
                <div className="notice-box notice-orange" style={{ fontSize: 11.5 }}>
                  <Clock size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                  Offline mode: Status updates will queue as <strong>Waiting to send</strong> until connection returns.
                </div>
              )}
              <button className="btn btn-primary" style={{ background: "#15803d", borderColor: "#14532d" }} type="submit" disabled={busy}>
                <ShieldCheck size={14} />{" "}
                {busy ? "Sending…" : isOffline ? "Queue 'I'm Safe' (Waiting to send)" : "Broadcast 'I'm Safe' Now"}
              </button>
            </form>

            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 5 }}>Emergency Contacts ({contacts.length})</div>
            <form onSubmit={handleAddContact} style={{ display: "flex", gap: 5, marginBottom: 8 }}>
              <input className="text-input" placeholder={isOffline ? "Unavailable offline" : "Name"} value={newName} onChange={(e) => setNewName(e.target.value)} disabled={isOffline} required />
              <input className="text-input" placeholder="Phone" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} disabled={isOffline} required />
              <input className="text-input" style={{ width: 78 }} placeholder="Rel." value={newRel} onChange={(e) => setNewRel(e.target.value)} disabled={isOffline} />
              <button className="btn btn-sm" type="submit" disabled={busy || isOffline} title={isOffline ? "Unavailable offline" : "Add contact"}>
                <UserPlus size={12} />
              </button>
            </form>

            {history.length > 0 && (
              <div style={{ maxHeight: 110, overflowY: "auto", borderTop: "1px solid var(--border-light)", paddingTop: 6 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: "var(--text-muted)", marginBottom: 3 }}>Recent Broadcasts</div>
                {history.slice(0, 5).map((h) => (
                  <div key={h.id} style={{ fontSize: 11, padding: "2px 0" }}>
                    <span className="mono">{new Date(h.created_at).toLocaleTimeString()}</span> — {h.status_message} ({h.recipients_count} sent)
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
