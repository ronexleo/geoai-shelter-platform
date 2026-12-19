import { Play, RotateCcw } from "lucide-react";

interface Props {
  busy: boolean;
  onLoadDemoScenario: () => void;
  onClearDemoScenario: () => void;
}

export function DemoScenarioBanner({ busy, onLoadDemoScenario, onClearDemoScenario }: Props) {
  return (
    <div
      style={{
        padding: 12,
        marginBottom: 14,
        background: "#eff6ff",
        border: "1px solid #93c5fd",
        borderRadius: 3,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
      }}
    >
      <div>
        <div style={{ fontWeight: 700, fontSize: 13, color: "#1e3a8a" }}>
          Pre-Seeded Hackathon Demo Scenario (Bhubaneswar Cyclone & Flood)
        </div>
        <div style={{ fontSize: 11.5, color: "#1e40af", marginTop: 2 }}>
          One-click loads 18 realistic shelters, 4 active hazard polygons, 5 road closures, supply inventories, and 3 pre-registrations — works offline with zero external API keys.
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button className="btn btn-primary" disabled={busy} onClick={onLoadDemoScenario}>
          <Play size={13} /> Load Demo Disaster Scenario
        </button>
        <button className="btn" disabled={busy} onClick={onClearDemoScenario}>
          <RotateCcw size={13} /> Clear Demo Scenario
        </button>
      </div>
    </div>
  );
}
