import { useEffect, useRef, useState } from "react";
import { AlertOctagon, CheckCircle2, Clock, PhoneCall, X } from "lucide-react";
import { api } from "../api";
import { enqueueOfflineAction } from "../services/offlineQueue";
import type { FamilyGroup, SOSAlert } from "../types";
import { FeatureInfoTip } from "./FeatureInfoTip";

interface Props {
  userLocation: { lat: number; lon: number };
  members: FamilyGroup;
  activeSos: SOSAlert | null;
  isOffline?: boolean;
  queuedCount?: number;
  onSosCreated: (sos: SOSAlert) => void;
  onSosQueued?: () => void;
  onSosCancelled: () => void;
}

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.14;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
  } catch {
    // ignore audio restrictions
  }
}

export function SOSButton({
  userLocation,
  members,
  activeSos,
  isOffline = false,
  queuedCount = 0,
  onSosCreated,
  onSosQueued,
  onSosCancelled,
}: Props) {
  const [open, setOpen] = useState(false);
  const totalMembers = Math.max(1, members.adults + members.children + members.elderly + members.disabilities);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [partySize, setPartySize] = useState(String(totalMembers));
  const [medical, setMedical] = useState(members.needs_medical ? "Urgent medical assistance needed" : "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [liveGps, setLiveGps] = useState<{ lat: number; lon: number; isLive: boolean }>({
    lat: userLocation.lat,
    lon: userLocation.lon,
    isLive: false,
  });
  const [locatingGps, setLocatingGps] = useState(false);
  const heartbeatRef = useRef<number | null>(null);

  // Always fetch the user's ACTUAL device GPS location when opening SOS (never shelter/searched coordinates)
  useEffect(() => {
    if (!open) return;
    setLiveGps({ lat: userLocation.lat, lon: userLocation.lon, isLive: false });
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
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
  }, [open, userLocation.lat, userLocation.lon]);

  useEffect(() => {
    setPartySize(String(totalMembers));
  }, [totalMembers]);

  // 30-second SOS heartbeat status poll while pending (re-alerts Admin if needed)
  useEffect(() => {
    if (!activeSos || activeSos.status !== "pending") {
      if (heartbeatRef.current) window.clearInterval(heartbeatRef.current);
      return;
    }
    heartbeatRef.current = window.setInterval(() => {
      api.sosListPublicActive().catch(() => {});
    }, 30000);
    return () => {
      if (heartbeatRef.current) window.clearInterval(heartbeatRef.current);
    };
  }, [activeSos]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function handleSendSos(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm("Confirm Emergency SOS Broadcast? This will transmit your GPS location and alert emergency operators.")) {
      return;
    }
    const payload = {
      user_name: name.trim() || undefined,
      contact_id: contact.trim() || undefined,
      latitude: liveGps.lat,
      longitude: liveGps.lon,
      party_size: Math.max(1, Math.min(50, Number(partySize) || 1)),
      medical_needs: medical.trim() || undefined,
      message: message.trim() || "Emergency SOS triggered from map.",
    };
    if (isOffline || (typeof navigator !== "undefined" && !navigator.onLine)) {
      enqueueOfflineAction("sos", `SOS (${payload.party_size} member${payload.party_size > 1 ? "s" : ""})`, payload);
      playBeep();
      onSosQueued?.();
      setOpen(false);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const created = await api.sosCreate(payload);
      playBeep();
      onSosCreated(created);
      setOpen(false);
    } catch {
      enqueueOfflineAction("sos", `SOS (${payload.party_size} member${payload.party_size > 1 ? "s" : ""})`, payload);
      onSosQueued?.();
      setErr("Network unreachable — SOS saved as 'Waiting to send' until reconnected. Call 112 immediately.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelSos() {
    if (!activeSos) return;
    setBusy(true);
    try {
      await api.sosCancel(activeSos.id, activeSos.contact_id, activeSos.cancellation_token);
      onSosCancelled();
    } catch (e: any) {
      setErr(e?.message || "We couldn't close this alert. Emergency staff can close it for you.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="sos-fab"
        aria-label="Emergency SOS Broadcast"
        onClick={() => setOpen(true)}
      >
        <AlertOctagon size={16} />
        {activeSos
          ? activeSos.status === "acknowledged"
            ? "SOS ACK"
            : "SOS SENT"
          : queuedCount > 0
            ? "SOS WAITING"
            : "SOS"}
      </button>

      {open && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Emergency SOS">
          <div className="modal-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, color: "#dc2626", fontSize: 15 }}>
                <AlertOctagon size={18} /> Emergency SOS Broadcast
                <FeatureInfoTip
                  title="Emergency SOS"
                  body="Sends your live GPS, group size, and medical needs straight to emergency operators and drops a pulsing red SOS marker on the map."
                />
              </div>
              <button className="btn btn-sm" onClick={() => setOpen(false)} aria-label="Close SOS dialog">
                <X size={14} />
              </button>
            </div>

            {activeSos ? (
              <div>
                <div
                  className={`notice-box ${activeSos.status === "acknowledged" ? "notice-blue" : "notice-red"}`}
                  style={{ marginBottom: 12 }}
                >
                  <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 5 }}>
                    <CheckCircle2 size={14} />
                    {activeSos.status === "acknowledged"
                      ? "SOS Acknowledged — Help is Being Dispatched"
                      : "SOS Active — Broadcasting to Emergency Control"}
                  </div>
                  <div style={{ fontSize: 12, marginTop: 4 }}>
                    Alert #{activeSos.id} · GPS: {activeSos.latitude.toFixed(4)}, {activeSos.longitude.toFixed(4)} ·{" "}
                    {activeSos.party_size} member(s)
                  </div>
                  {activeSos.acknowledged_by && (
                    <div style={{ fontSize: 11.5, marginTop: 3 }}>
                      Acknowledged by: {activeSos.acknowledged_by}
                    </div>
                  )}
                </div>
                {err && <div className="notice-box notice-red" style={{ marginBottom: 8 }}>{err}</div>}
                <div style={{ display: "flex", gap: 8 }}>
                  <a className="btn btn-primary" href="tel:112" style={{ flex: 1, textDecoration: "none", justifyContent: "center" }}>
                    <PhoneCall size={14} /> Call 112 Now
                  </a>
                  <button className="btn btn-danger" disabled={busy} onClick={handleCancelSos}>
                    Cancel SOS
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSendSos} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  {locatingGps ? "Detecting your live GPS location…" : liveGps.isLive ? "Broadcasts your live GPS" : "Broadcasts your current GPS"} (<strong>{liveGps.lat.toFixed(4)}, {liveGps.lon.toFixed(4)}</strong>) and member needs directly to the Admin Console & map. Name & phone are optional.
                </div>
                {isOffline && (
                  <div className="notice-box notice-orange" style={{ fontSize: 11.5 }}>
                    <Clock size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                    Offline mode: SOS will be queued as <strong>Waiting to send</strong> until reconnected. For immediate help, dial <strong>112</strong>.
                  </div>
                )}
                {err && <div className="notice-box notice-red">{err}</div>}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  <input
                    className="text-input"
                    placeholder="Your name (optional)"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <input
                    className="text-input"
                    placeholder="Phone (optional)"
                    value={contact}
                    onChange={(e) => setContact(e.target.value)}
                  />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: 6 }}>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    max={50}
                    value={partySize}
                    onChange={(e) => setPartySize(e.target.value)}
                    aria-label="Number of people"
                    placeholder="People"
                  />
                  <input
                    className="text-input"
                    placeholder="Medical needs (e.g., insulin, injury, elderly)"
                    value={medical}
                    onChange={(e) => setMedical(e.target.value)}
                  />
                </div>
                <textarea
                  className="text-input"
                  rows={2}
                  placeholder="Describe situation (e.g., water rising on ground floor, road blocked)…"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
                <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                  <button className="btn btn-danger" type="submit" disabled={busy} style={{ flex: 1 }}>
                    <AlertOctagon size={14} />{" "}
                    {busy ? "Sending…" : isOffline ? "Queue SOS (Waiting to send)" : "Send Emergency SOS"}
                  </button>
                  <a className="btn" href="tel:112" style={{ textDecoration: "none" }}>
                    <PhoneCall size={14} /> 112
                  </a>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
