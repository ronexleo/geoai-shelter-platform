import { useEffect, useState } from "react";
import { Radio, RefreshCw, Send, WifiOff, X } from "lucide-react";
import { api } from "../api";
import type { MeshMessage } from "../types";
import { FeatureInfoTip } from "./FeatureInfoTip";

const MESH_QUEUE_KEY = "geoai_mesh_local_queue_v1";
const DEVICE_ID_KEY = "geoai_device_id_v1";

function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = `DEV-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return "DEV-LOCAL";
  }
}

interface LocalMeshItem {
  local_id: string;
  payload_type: "shelter_rec" | "sos_alert" | "road_report" | "safe_broadcast" | "reunification_match";
  payload: any;
  sender_device_id: string;
  sender_lat: number;
  sender_lon: number;
  created_at: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  userLocation: { lat: number; lon: number };
  isOffline: boolean;
  onMeshSynced?: (count: number) => void;
}

export function MeshSharePanel({ open, onClose, userLocation, isOffline, onMeshSynced }: Props) {
  const [meshMode, setMeshMode] = useState(isOffline);
  const [localQueue, setLocalQueue] = useState<LocalMeshItem[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(MESH_QUEUE_KEY) || "[]");
    } catch {
      return [];
    }
  });
  const [peerMessages, setPeerMessages] = useState<MeshMessage[]>([]);
  const [note, setNote] = useState("");
  const [payloadType, setPayloadType] = useState<LocalMeshItem["payload_type"]>("road_report");
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const deviceId = getDeviceId();

  useEffect(() => {
    if (isOffline) setMeshMode(true);
  }, [isOffline]);

  // Same-browser tab-to-tab mesh relay via BroadcastChannel API
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel("geoai_mesh_relay");
    ch.onmessage = (evt) => {
      if (evt.data?.type === "mesh_packet" && evt.data.packet) {
        setLocalQueue((prev) => {
          if (prev.some((p) => p.local_id === evt.data.packet.local_id)) return prev;
          const next = [evt.data.packet, ...prev].slice(0, 30);
          try {
            localStorage.setItem(MESH_QUEUE_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    };
    return () => ch.close();
  }, []);

  // Auto-flush queued mesh packets when connectivity returns
  useEffect(() => {
    if (!isOffline && localQueue.length > 0) {
      handleFlushToServer();
    }
  }, [isOffline]);

  function saveQueue(next: LocalMeshItem[]) {
    setLocalQueue(next);
    try {
      localStorage.setItem(MESH_QUEUE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  async function handleBroadcastPacket(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    const packet: LocalMeshItem = {
      local_id: `M-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      payload_type: payloadType,
      payload: { note: note.trim(), coords: [userLocation.lat, userLocation.lon] },
      sender_device_id: deviceId,
      sender_lat: userLocation.lat,
      sender_lon: userLocation.lon,
      created_at: new Date().toISOString(),
    };

    // Broadcast to nearby tabs immediately via BroadcastChannel
    try {
      if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel("geoai_mesh_relay");
        ch.postMessage({ type: "mesh_packet", packet });
        ch.close();
      }
    } catch {
      // ignore
    }

    if (meshMode || isOffline) {
      saveQueue([packet, ...localQueue]);
      setStatus(`Queued locally for mesh relay (${localQueue.length + 1} pending sync).`);
      setNote("");
      return;
    }

    try {
      await api.meshShare({
        payload_type: packet.payload_type,
        payload: packet.payload,
        sender_device_id: deviceId,
        sender_lat: userLocation.lat,
        sender_lon: userLocation.lon,
        is_simulated: false,
      });
      setStatus("Mesh packet relayed and synced to server.");
      setNote("");
      loadBackfill();
    } catch {
      saveQueue([packet, ...localQueue]);
      setStatus("Network unreachable — packet queued locally for mesh sync.");
      setNote("");
    }
  }

  async function handleFlushToServer() {
    if (localQueue.length === 0 || syncing) return;
    setSyncing(true);
    let flushed = 0;
    const remaining: LocalMeshItem[] = [];
    for (const item of localQueue) {
      try {
        await api.meshShare({
          payload_type: item.payload_type,
          payload: item.payload,
          sender_device_id: item.sender_device_id,
          sender_lat: item.sender_lat,
          sender_lon: item.sender_lon,
        });
        flushed += 1;
      } catch {
        remaining.push(item);
      }
    }
    saveQueue(remaining);
    setSyncing(false);
    if (flushed > 0) {
      setStatus(`Synced ${flushed} queued mesh message(s) to server.`);
      onMeshSynced?.(flushed);
      loadBackfill();
    }
  }

  async function loadBackfill() {
    try {
      const items = await api.meshQueue(userLocation.lat, userLocation.lon, 25);
      setPeerMessages(items);
    } catch {
      // offline
    }
  }

  useEffect(() => {
    if (open && !isOffline) loadBackfill();
  }, [open, isOffline]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Nearby Offline Sharing">
      <div className="modal-card" style={{ maxWidth: 480 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
            <Radio size={16} color="#1d4ed8" /> Nearby Device Share (No Internet Needed)
            <FeatureInfoTip
              title="Nearby Device Share"
              body="Saves hazard or shelter updates on your device when mobile data is down, lets you share them to nearby phones, and auto-syncs once any phone reconnects."
            />
          </div>
          <button className="btn btn-sm" onClick={onClose} aria-label="Close Nearby Share">
            <X size={14} />
          </button>
        </div>

        <p style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 0, marginBottom: 10, lineHeight: 1.45 }}>
          When mobile internet goes down during a disaster, alerts you post here are saved on your phone and shared with nearby devices. As soon as any phone gets signal again, everything uploads automatically.
        </p>

        <div className="notice-box notice-blue" style={{ fontSize: 11.5, marginBottom: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>
              Your Device: <strong className="mono">{deviceId}</strong> ·{" "}
              {meshMode || isOffline ? "Offline Queue Active" : "Ready"}
            </span>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input type="checkbox" checked={meshMode} onChange={(e) => setMeshMode(e.target.checked)} />
              <span>Test Offline Mode</span>
            </label>
          </div>
        </div>

        {status && <div className="notice-box notice-green" style={{ fontSize: 11.5, marginBottom: 8 }}>{status}</div>}

        <form onSubmit={handleBroadcastPacket} style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
          <select className="text-input" value={payloadType} onChange={(e) => setPayloadType(e.target.value as any)}>
            <option value="road_report">Road Blockage / Hazard Relay</option>
            <option value="shelter_rec">Shelter Availability Update</option>
            <option value="sos_alert">Offline SOS Relay Packet</option>
            <option value="safe_broadcast">Offline "I'm Safe" Relay</option>
          </select>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="text-input"
              placeholder="Message to relay to nearby devices / sync on reconnect…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              required
            />
            <button className="btn btn-primary" type="submit">
              <Send size={13} /> Relay
            </button>
          </div>
        </form>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <strong style={{ fontSize: 12 }}>
            <WifiOff size={12} /> Local Pending Queue ({localQueue.length})
          </strong>
          <button className="btn btn-sm" disabled={syncing || localQueue.length === 0} onClick={handleFlushToServer}>
            <RefreshCw size={11} /> {syncing ? "Syncing…" : "Flush Now"}
          </button>
        </div>

        {localQueue.length > 0 && (
          <div style={{ maxHeight: 110, overflowY: "auto", marginBottom: 10, border: "1px solid var(--border-light)", borderRadius: 3, padding: 6 }}>
            {localQueue.map((q) => (
              <div key={q.local_id} style={{ fontSize: 11, padding: "3px 0", borderBottom: "1px solid var(--border-light)" }}>
                <span className="badge badge-orange" style={{ marginRight: 5 }}>{q.payload_type}</span>
                {q.payload?.note}
              </div>
            ))}
          </div>
        )}

        <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Nearby Synced Mesh Packets ({peerMessages.length})</div>
        <div style={{ maxHeight: 130, overflowY: "auto", border: "1px solid var(--border-light)", borderRadius: 3, padding: 6 }}>
          {peerMessages.length === 0 ? (
            <div style={{ fontSize: 11, color: "var(--text-subtle)" }}>No nearby mesh messages yet.</div>
          ) : (
            peerMessages.slice(0, 10).map((m) => (
              <div key={m.message_id} style={{ fontSize: 11, padding: "4px 0", borderBottom: "1px solid var(--border-light)" }}>
                <span className="badge badge-blue" style={{ marginRight: 5 }}>{m.payload_type}</span>
                <strong>{m.sender_device_id || "Peer"}:</strong> {m.payload?.note || JSON.stringify(m.payload)}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
