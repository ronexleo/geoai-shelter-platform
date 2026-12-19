import { useEffect, useRef } from "react";
import { AlertOctagon, CheckCircle2, ExternalLink } from "lucide-react";
import type { SOSAlert } from "../types";

interface Props {
  alerts: SOSAlert[];
  busy: boolean;
  onAcknowledge: (sosId: number) => void;
}

function playAdminAlertTone() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [0, 0.25].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = 960;
      gain.gain.value = 0.14;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.18);
    });
  } catch {
    // ignore audio restrictions
  }
}

export function SOSAlertsPanel({ alerts, busy, onAcknowledge }: Props) {
  const prevPendingRef = useRef<number>(0);
  const pendingCount = alerts.filter((a) => a.status === "pending").length;

  useEffect(() => {
    if (pendingCount > prevPendingRef.current) {
      playAdminAlertTone();
    }
    prevPendingRef.current = pendingCount;
  }, [pendingCount]);

  return (
    <div className="admin-panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div>
          <div style={{ fontWeight: 700, color: pendingCount > 0 ? "#dc2626" : "var(--text)", display: "flex", alignItems: "center", gap: 6 }}>
            <AlertOctagon size={15} /> Active Citizen SOS Broadcasts
          </div>
          <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
            Real-time emergency distress calls with GPS coordinates. Acknowledging notifies the citizen immediately.
          </div>
        </div>
        <span className={`badge ${pendingCount > 0 ? "badge-red" : "badge-green"}`}>
          {pendingCount} Pending
        </span>
      </div>

      {alerts.length === 0 ? (
        <div style={{ color: "var(--text-muted)", fontSize: 12.5, padding: 10 }}>
          No active SOS broadcasts in the last 24 hours.
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Time</th>
                <th>Caller / Group</th>
                <th>GPS Location</th>
                <th>Medical / Message</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((a) => (
                <tr key={a.id} style={a.status === "pending" ? { background: "#fef2f2" } : undefined}>
                  <td className="mono">#{a.id}</td>
                  <td className="mono" style={{ fontSize: 11 }}>{new Date(a.created_at).toLocaleTimeString()}</td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{a.user_name || "Anonymous SOS"}</div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {a.party_size} member(s) · {a.contact_id || "No phone"}
                    </div>
                  </td>
                  <td className="mono" style={{ fontSize: 11 }}>
                    <a
                      href={`https://maps.google.com/?q=${a.latitude},${a.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "var(--accent)", display: "inline-flex", alignItems: "center", gap: 3 }}
                    >
                      {a.latitude.toFixed(4)}, {a.longitude.toFixed(4)} <ExternalLink size={10} />
                    </a>
                  </td>
                  <td style={{ fontSize: 11.5, maxWidth: 260 }}>
                    {a.medical_needs && <div style={{ color: "#b91c1c", fontWeight: 600 }}>Medical: {a.medical_needs}</div>}
                    <div>{a.message}</div>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        a.status === "pending"
                          ? "badge-red"
                          : a.status === "acknowledged"
                            ? "badge-blue"
                            : "badge-grey"
                      }`}
                    >
                      {a.status}
                    </span>
                  </td>
                  <td>
                    {a.status === "pending" ? (
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={busy}
                        onClick={() => onAcknowledge(a.id)}
                      >
                        <CheckCircle2 size={12} /> Acknowledge
                      </button>
                    ) : (
                      <span style={{ fontSize: 11, color: "var(--text-subtle)" }}>
                        {a.acknowledged_by ? `By ${a.acknowledged_by}` : "Resolved"}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
