import { Activity } from "lucide-react";
import type { CongestionFeature } from "../types";
import { FeatureInfoTip } from "./FeatureInfoTip";

interface Props {
  enabled: boolean;
  onToggle: () => void;
  features: CongestionFeature[];
}

export function CongestionLayer({ enabled, onToggle, features }: Props) {
  const highCount = features.filter((f) => f.properties.congestion_level >= 60).length;

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
      <button
        type="button"
        className={`hm-pill ${enabled ? "active" : ""}`}
        onClick={onToggle}
        title="Show estimated traffic pressure on evacuation routes"
      >
        <Activity size={11} style={{ marginRight: 3, verticalAlign: "middle" }} />
        Congestion{enabled && highCount > 0 ? ` (${highCount} high)` : ""}
      </button>
      <FeatureInfoTip
        align="left"
        title="Route Congestion Forecast"
        body="Estimates evacuation road pressure from active navigation sessions and colors approach corridors green (clear), yellow (moderate), or red (heavy)."
      />
    </span>
  );
}
